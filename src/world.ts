import {clockNotice,budgetNotice} from '../clock/local-clock.mjs'
import {PREVIEW_TYPE} from './four-clocks/preview.mjs'
import {capabilityNotes,hasDeliveryGuard,hasToolAuthority} from './four-clocks/awareness.mjs'
/** Four-clock Coopanion adapter. Historical physiology files are retained untouched. */
import type { EventEnvelope, ToolDef, ToolSpec, World, WorldHost, WorldWebUiDecl, ToolCallContext } from 'cortico/core/types.ts'
import { AsyncLocalStorage } from 'node:async_hooks'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createLocalClockProvider } from '../clock/local-clock.mjs'
import {assertProfile} from '../setup.mjs'
import { createBodyClockService } from './four-clocks/service.mjs'
import {fetchReceipts} from './four-clocks/island-sync.mjs'
import { externalSpec } from './four-clocks/external.mjs'
import { recallSpec,parseAgency } from './four-clocks/island-memories.mjs'
import { islandReceipt } from './four-clocks/bridge.mjs'
import { createHash } from 'node:crypto'
import { TOOL_SPECS } from './four-clocks/tools.mjs'
import { compactToolReceipt } from './four-clocks/receipt-view.mjs'
import { CLOCK_WAKE_EVENT_TYPE, createClockWakeAdapter } from './clock-wake-adapter.mjs'

export const OWNER_ID_RE = /^[a-z][a-z0-9_-]{1,63}$/
const ENV_PROMPT_FILE = fileURLToPath(new URL('./ENV_PROMPT.md', import.meta.url))
export interface BodyConfig { enabled?: boolean; ownerId?: string; zone?: string; biteVol?: number; wake?: { enabled?: boolean; pollIntervalMs?: number } }
export interface BodyOptions { ownerId?: string; zone?: string; biteVol?: number; home?: string; wakeEnabled?: boolean; wakePollIntervalMs?: number }
export function bodyToolSpecs(): ToolSpec[] { return [...TOOL_SPECS,externalSpec,recallSpec].map((s: any) => ({ ...s, tags: [s.name.endsWith('_read') || (s.name === 'body_status' || s.name === 'body_taste_guide') ? 'read' : 'act'] })) }
type Invocation = { authorization: { principal: { hostId: string; rootId: string; rootEpoch: number; callId: string }; assertCurrent(): void }; token: Readonly<{ invocationId: string }> }

export class BodyWorld implements World {
  readonly id = 'body'
  readonly label = '身体'
  readonly #toolCalls = new AsyncLocalStorage<Invocation>()
  readonly #ownerCalls = new WeakSet<object>()
  readonly #receiver = Object.freeze({})
  // One physical body segment per world. Recheck runtime binding on every access.
  private segmentRevision() {
    this.assertBodyBinding()
    return Number.parseInt(createHash('sha256').update(JSON.stringify([this.ownerId,this.root])).digest('hex').slice(0,12),16)
  }
  readonly #panelCapability = Object.freeze({})
  private ownerId = ''
  private ownerError: string | null = null
  private root = ''
  private readonly home: string
  private host: WorldHost | null = null
  private readonly wakeEnabled: boolean
  private readonly wakePollIntervalMs: number
  private clock: ReturnType<typeof createLocalClockProvider> | null = null
  private service: ReturnType<typeof createBodyClockService> | null = null
  private wake: ReturnType<typeof createClockWakeAdapter> | null = null
  private timer: ReturnType<typeof setInterval> | null = null
  constructor(opts: BodyOptions = {}) {
    this.home = opts.home || homedir()
    this.wakeEnabled = opts.wakeEnabled === true
    this.wakePollIntervalMs = Math.max(15_000, Math.min(300_000, Number(opts.wakePollIntervalMs) || 15_000))
    const ownerId = opts.ownerId ?? ''
    if (!OWNER_ID_RE.test(ownerId)) { this.ownerError='请先配置 ownerId'; return }
    this.ownerId = ownerId
    try {
      this.root=assertProfile(ownerId,this.home)
      this.clock=createLocalClockProvider({ownerId,controlDir:join(this.root,'clock'),
        packageDir:fileURLToPath(new URL('../',import.meta.url))})
    } catch {this.ownerError='请先在安装目录运行 setup.mjs 初始化独立档案'}
  }
  private assertBodyBinding(): void {
    if (this.ownerError || !this.clock || !this.host) throw Error(this.ownerError??'host_unavailable')
    if(assertProfile(this.ownerId,this.home)!==this.root)throw Error('profile_changed')
  }
  private assertTimeTrusted(operation:string):string {
    this.assertBodyBinding()
    this.clock!.assertTrusted(operation)
    return this.clock!.now()
  }
  private authorize(context: unknown): boolean {
    this.assertBodyBinding()
    if (!this.host) throw new Error('宿主尚未连接')
    // Only the authenticated host web RPC mints this private identity; callers
    // cannot impersonate it through kind/ownerId/role fields.
    if (context === this.#panelCapability || this.#ownerCalls.has(context as object)) return true
    const invocation = this.#toolCalls.getStore()
    if (!invocation || context !== invocation.token) throw new Error('当前调用未获主运行授权')
    invocation.authorization.assertCurrent()
    return true
  }
  private clockService() {
    if (this.ownerError) throw new Error(this.ownerError)
    if (!this.service) {
      const world = this
      this.service = createBodyClockService({
        ownerId: this.ownerId, dataDir: join(this.root, 'data'),
        externalHost: {panel:this.#panelCapability,receiver:this.#receiver,
          revision:()=>this.segmentRevision(),isOwner:(ctx:object)=>this.#ownerCalls.has(ctx),
          canWrite:()=>this.authorize(this.#toolCalls.getStore()?.token)},
        timeGate: {
          get status() { try { world.assertTimeTrusted('clock-status'); return { state: 'trusted' } } catch { return { state: 'unconfirmed' } } },
          assertTrusted(operation: string) { return world.assertTimeTrusted(operation) },
        }, authorize: (context: unknown) => this.authorize(context),
        // Wall timestamp is a value, not authority. The service/core timeGate
        // independently blocks elapsed values and writes when trust is absent.
        now: () => this.clock!.now(),
      })
    }
    return this.service
  }
  tools(): ToolDef[] {
    return bodyToolSpecs().map(spec => ({ ...spec, requiresCallerAuthorization: true, interruptible: true,
      handler: (args: Record<string, unknown>, context: ToolCallContext) => this.authorizedRun(spec.name, args, context) }))
  }
  private async authorizedRun(name: string, args: Record<string, unknown>, context: ToolCallContext) {
    try {
      if (this.host?.toolCallAuthVersion !== 1 || !this.host.authorizeToolCall) throw new Error('宿主未提供调用身份校验')
      const authorization = this.host.authorizeToolCall(context, name, args)
      if (!authorization) throw new Error('当前调用不是有效的主运行调用')
      const p = authorization.principal
      const token = Object.freeze({ bindingRevision:this.segmentRevision(), invocationId: p.callId ? `coopanion:${p.hostId}:${p.rootId}:${p.rootEpoch}:${p.callId}` : '' })
      return await this.#toolCalls.run({ authorization, token }, async () => {
        this.authorize(token)
        const result = await this.clockService().run(name, args, token)
        this.authorize(token)
        // Cleanup is separate from successful intake; its failure must not make
        // a committed bite appear failed and induce a second write.
        if (this.wake) void this.wake.check().catch(error => this.host?.log?.warn?.(`body reminder cleanup: ${String(error)}`))
        return JSON.stringify(compactToolReceipt(name, result))
      })
    } catch (error: any) { return { text: `身体调用被拒绝：${error?.message ?? error}`, failed: true as const } }
  }
  private syncTimer?: ReturnType<typeof setInterval>
  private syncStatus='尚未查询'
  private polling=false
  private async pollIsland(){
    if(this.polling||!this.host)return
    this.polling=true
    try{
      const inbox=this.clockService().inbox
      if(!inbox.syncView())return
      const rev=this.segmentRevision(),version=inbox.sourceRevision(),host=this.host
      this.assertTimeTrusted('island_read')
      const rows=await fetchReceipts(process.env['BODY_TOWN_CODE_'+this.ownerId.toUpperCase()])
      if(!this.host||this.host!==host)return
      await inbox.sync(this.#receiver,rev,version,rows)
      this.syncStatus='最近同步成功 '+new Date().toLocaleString('zh-CN')
    }catch(e:any){
      this.syncStatus=({missing_island_code:'未配置当前档案专用接入码',island_identity_mismatch:'回执身份不符，已拒绝整批',future_receipt:'回执时间超前，等待核对'} as Record<string,string>)[e.message]??'同步未完成，请检查网络、时间及回执格式'
    }finally{this.polling=false}
  }
  async start(host: WorldHost): Promise<void> {
    this.host = host
    if (this.ownerError) { host.log?.warn?.(`body: ${this.ownerError}`); return }
    this.assertBodyBinding()
    const service = this.clockService()
    void this.pollIsland()
    this.syncTimer=setInterval(()=>void this.pollIsland(),60000)
    this.syncTimer.unref?.()
    const notes=capabilityNotes(host,this.wakeEnabled)
    if(notes.length) host.log?.warn?.(notes.join(' '))
    if (this.wakeEnabled && hasDeliveryGuard(host)) {
      this.wake = createClockWakeAdapter({ service, host, worldId: this.id,
        assertBinding: () => this.assertBodyBinding(), now: () => Date.parse(this.assertTimeTrusted('four-clocks-delivery')) })
      void this.checkWake()
      this.timer = setInterval(() => void this.checkWake(), this.wakePollIntervalMs)
      this.timer.unref?.()
    }
  }
  async stop(): Promise<void> {
    if(this.syncTimer)clearInterval(this.syncTimer)
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    this.wake?.stop()
    this.wake = null
    this.host = null
  }
  private async checkWake() { try { await this.wake?.check() } catch (error) { this.host?.log?.warn?.(`body reminder: ${String(error)}`) } }
  readonly guardedEventTypes = Object.freeze([PREVIEW_TYPE, CLOCK_WAKE_EVENT_TYPE])
  allowEventDelivery(event: Readonly<EventEnvelope>): boolean {
    if (event.type !== PREVIEW_TYPE && event.type !== CLOCK_WAKE_EVENT_TYPE) return event.meta?.deliveryGuardRequired !== true
    try { this.assertTimeTrusted('four-clocks-before-delivery'); return this.wake?.canDeliver(event) === true } catch { return false }
  }
  onEventsSettled(events: readonly EventEnvelope[], outcome: 'delivered' | 'discarded'): void {
    void this.wake?.settled(events, outcome).catch(error => this.host?.log?.warn?.(`body delivery settlement: ${String(error)}`))
  }
  onTurnEnded(): void { void this.checkWake() }
  envPromptVars(): Record<string, string> {
    try { this.assertBodyBinding(); const service=this.clockService(),data=service.inbox.view()
      const prompt=(data.tickets.some((t:any)=>t.state==='pending')?'有待核对的小票。用 body_external 查看；只认领本人实际吃喝且尚未记录的内容，拿不准可暂缓。':'')+
        (data.memories.some((m:any)=>m.state==='pending')?'有岛上行程线索，可用 body_island_recall 查看，不改计时。':'')
      const notes=capabilityNotes(this.host,this.wakeEnabled)
      return { 'body.now': [service.environmentPrompt({toolsAvailable:hasToolAuthority(this.host),remindersAvailable:!!this.wake}),...notes,
        !hasToolAuthority(this.host)?'当前不能使用身体工具，不要声称操作成功。':prompt].filter(Boolean).join('\n') } }
    catch (error: any) { return { 'body.now': `身体记录暂不可用：${error?.message ?? error}。不要把未知时间当作已经吃喝，也不要编造身体记录。` } }
  }
  webUi(): WorldWebUiDecl {
    return { label: '身体', panels: [{ id: 'bowl', title: '身体' }], invoke: (panel, method, args) => {
        if(!Array.isArray(args)||args.length>1)throw Error('面板参数格式错误')
        const payload=args.length?args[0]:{}
        if(!payload||typeof payload!=='object'||Array.isArray(payload))throw Error('面板参数格式错误')
        return this.webInvoke(panel,method,payload as Record<string,unknown>)
      },
      promptDocs: [{ key: 'worlds.body.envPrompt', title: '身体环境模板', description: '四条计时与可修改的生活环境；每轮读取最新设置。', path: ENV_PROMPT_FILE, role: 'envPrompt',
        vars: [{ name: 'body.now', description: '吃饭、零食、饮料、喝水的计时和当前生活环境。' }] }] }
  }
  private async webInvoke(panel: string, method: string, args: Record<string, unknown> = {}) {
    if (panel !== 'bowl') throw new Error('未知身体面板')
    this.assertBodyBinding()
    if (!this.host) throw new Error('宿主尚未连接')
    const service = this.clockService()
    if (method === 'status' || method === 'read') return {...service.readPanel(),capabilities:{budgetWarning:budgetNotice(this.clock?.describe()),timeReason:clockNotice(this.clock?.describe().reason)},hostNotes:capabilityNotes(this.host,this.wakeEnabled),owner:service.ownerView(),external:{...service.inbox.view(),sync:service.inbox.syncView(),syncStatus:this.syncStatus}}
    if(method==='island.review')return service.inbox.sync(this.#panelCapability,this.segmentRevision(),args.version,args)
    if(method==='sources'){
      const result=await service.inbox.configure(args,this.#panelCapability)
      this.syncStatus='等待同步'
      void this.pollIsland()
      return result
    }
    if(method==='owner'){
      if(args.policy){
        const result=await service.configureOwner(args.policy,this.#panelCapability)
        void this.checkWake()
        return result
      }
      if(typeof args.id!=='string'||!/^[a-zA-Z0-9-]{12,80}$/.test(args.id))throw Error('主人操作编号无效')
      const token=Object.freeze({bindingRevision:this.segmentRevision(),invocationId:'owner:'+args.id})
      this.#ownerCalls.add(token)
      const result=await service.run(args.name,args.args,token)
      void this.checkWake()
      return {ok:true,result}
    }
    if(method==='island.import'){
      const inbox=service.inbox, actor=inbox.islandActor(), rev=this.segmentRevision(), source=inbox.sourceRevision()
      if(!actor||!inbox.enabled('fishbowl'))throw Error('请先启用鱼缸岛并保存岛上名字')
      if(typeof args.text!=='string'||args.text.length>65536)throw Error('回执过长')
      const text=args.text.trim().replaceAll('\r\n','\n')
      const id=createHash('sha256').update(text).digest('hex')
      if(args.mode==='memory'){
        const parsed=parseAgency({type:'user/message',data:{role:'user',source:{kind:'fishbowl-town'},id,content:text}},actor)
        if(!parsed||!inbox.recallActor())throw Error('请开启行程线索并粘贴本人完整的拿主意消息')
        await inbox.observe(parsed,rev,source,this.#receiver,()=>this.segmentRevision()===rev)
        return {ok:true,memory:true}
      }
      if(inbox.syncView())throw Error('自动同步已开启，请勿重复导入')
      if(args.mode!=='receipt'||typeof args.what!=='string')throw Error('请填写实际动作')
      const r=islandReceipt({do:'act',spot:'owner-import',what:args.what.trim()},text,'owner:'+id,new Date().toISOString(),actor)
      if(!r)throw Error('无法匹配本人成功吃喝的回执及动作')
      r.evidence='主人手动导入 · '+r.evidence
      return inbox.accept(r,rev,this.#receiver,source)
    }
    if (method === 'reminder.action.query') return service.queryPanelAction(args, this.#panelCapability)
    if (method === 'reminder.action') {
      const result = await service.panelAction(args, this.#panelCapability)
      void this.checkWake()
      return result
    }
    if (method === 'save' || method === 'settings.update') {
      const result = await service.updateSettings(args.patch, args.expectedRevision, this.#panelCapability)
      void this.checkWake()
      return result
    }
    throw new Error('未知身体面板操作')
  }
}
