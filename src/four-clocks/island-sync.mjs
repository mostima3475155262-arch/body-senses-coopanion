import {createHash} from 'node:crypto'
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const check=(ok,error)=>{if(!ok)throw Error(error)}
export const active=s=>s?.enabled&&s.auto===true
export function validateIsland(s){
 if(s.auto!==undefined)check(typeof s.auto==='boolean','invalid_auto')
 if(s.fishId!==undefined)check(typeof s.fishId==='string'&&/^[\w-]{1,80}$/.test(s.fishId),'invalid_fish_id')
 if(s.auto)check(s.fishId&&s.actor,'island_identity_required')
}
export function identity(s){return digest([s.fishId,s.actor])}
export function startSync(old,next,state,now){
 if(!active(next))return state
 if(active(old)&&identity(old)===identity(next)&&state?.identity===identity(next))return state
 if(state?.identity===identity(next))return {...state,since:now}
 return {identity:identity(next),since:now,high:0,seen:[],waiting:[],catalog:[],gap:false}
}
export function review(state,entry){
 const safe=x=>typeof x==='string'&&x.trim()===x&&x.length>0&&x.length<=64&&!/[\p{Cc}\p{Cf}]/u.test(x)
 if(entry.reference===true){
  check(safe(entry.name)&&safe(entry.shop)&&['eat','drink'].includes(entry.kind),'invalid_food_profile')
  const facts={}
  for(const k of ['ingredients','cooking','temperature','texture','smell']){
   if(entry[k]){check(safe(entry[k]),'invalid_food_profile');facts[k]=entry[k]}
  }
  state.catalog=state.catalog.filter(c=>c.name!==entry.name)
  state.catalog.push({name:entry.name,shop:entry.shop,kind:entry.kind,facts})
  return
 }
 const item=state.waiting.find(i=>i.id===entry.id)
 check(item&&!item.conflict,'unknown_item')
 if(entry.ignore===true){state.waiting=state.waiting.filter(i=>i!==item);return}
 check(['eat','drink'].includes(entry.kind)&&safe(entry.shop),'invalid_food_profile')
 const facts={}
 for(const k of ['ingredients','cooking','temperature','texture','smell']){
  if(entry[k]){check(safe(entry[k]),'invalid_food_profile');facts[k]=entry[k]}
 }
 const profile={name:item.name,shop:entry.shop,kind:entry.kind,facts}
 item.profile=profile
 if(entry.remember===true){
  state.catalog=state.catalog.filter(x=>x.name!==item.name)
  state.catalog.push(profile)
 }
}
function queueReceipt(state,id,ms,reason){
 if(typeof reason!=='string')return false
 const m=/^你(吃了|喝了|用掉了) ([1-9]\d{0,5}) (个|份|碗|杯|块|瓶|盘|盒|袋|片|颗|壶)([\p{L}\p{N}·（）()、 -]{1,48})$/u.exec(reason)
 if(!m||m[4].trim()!==m[4])return false
 const name=m[4].replace(/（[^（）]{1,30}发的）$/u,'')
 if(!name||name.trim()!==name)return false
 // Generic use is ambiguous. Allow only familiar food names or an approved catalog entry.
 if(m[1]==='用掉了'&&!['茶泡饭','饭菜','米饭','白水','清茶','面包','炒饭'].includes(name)&&!state.catalog.some(x=>x.name===name))return false
 state.waiting.push({id,name,count:Number(m[2]),reason,at:new Date(ms).toISOString()})
 return true
}
export function ingest(state,s,rows,at){
 check(Array.isArray(rows)&&rows.length<=100,'invalid_receipts')
 check(state.identity===identity(s),'source_changed')
 const prev=state.high
 let min=Infinity
 for(const r of rows){
  check(r&&['number','string'].includes(typeof r.fish_id)&&String(r.fish_id)===s.fishId&&r.who===s.actor,'island_identity_mismatch')
  check(Number.isSafeInteger(r.receipt_id)&&r.receipt_id>0,'invalid_receipt_id')
  const id=r.receipt_id
  min=Math.min(min,id)
  state.high=Math.max(state.high,id)
  const stamp=digest([r.action,r.ok,r.state,r.code,r.reason,r.ts,r.decision_id,r.where,r.detail])
  const prior=state.seen.find(x=>x.id===id)
  if(prior){
   if(prior.stamp!==stamp){
    prior.conflict=true
    const w=state.waiting.find(x=>x.id===id)
    if(w)w.conflict=true
   }
   const old=state.unparsed?.find(x=>x.id===id)
   if(old&&!prior.conflict&&old.reason===r.reason&&Date.parse(old.at)>=Date.parse(state.since)&&Date.parse(old.at)<=Date.parse(at)&&queueReceipt(state,id,Date.parse(old.at),old.reason)){
    state.unparsed=state.unparsed.filter(x=>x.id!==id)
    state.unknown=Math.max(0,(state.unknown??1)-1)
   }
   continue
  }
  if(!(r.action==='isle:use'||(r.action==='agency:none'&&typeof r.reason==='string'&&/^你[吃喝]了 /.test(r.reason)))||r.ok!==true||r.state!=='done'||r.code!=='OK')continue
  check(Number.isFinite(r.ts)&&r.ts>0,'invalid_receipt_time')
  const ms=Math.round(r.ts*1000)
  if(ms<Date.parse(state.since))continue
  check(ms<=Date.parse(at),'future_receipt')
  state.seen.push({id,stamp})
  if(!queueReceipt(state,id,ms,r.reason)){
   state.unknown=(state.unknown??0)+1
   state.unparsed=[...(state.unparsed??[]),{id,at:new Date(ms).toISOString(),reason:typeof r.reason==='string'?r.reason.slice(0,180):''}].slice(-100)
  }
 }
 // Only suggest the closest preceding purchase. Never treat buying as ingestion.
 const sorted=[...rows].sort((a,b)=>b.ts-a.ts||b.receipt_id-a.receipt_id)
 for(const item of state.waiting){
  const i=sorted.findIndex(x=>x.receipt_id===item.id)
  if(i<0)continue
  const buy=sorted[i+1]
  if(!buy||buy.action!=='isle:buy'||buy.ok!==true||buy.state!=='done'||buy.code!=='OK'||!Number.isFinite(buy.ts)||sorted[i].ts-buy.ts>120)continue
  const m=typeof buy.reason==='string'&&/^在「([\p{L}\p{N}·（）()、 -]{1,48})」买了 ([1-9]\d{0,5}) 个([^，。]+)[，。]/u.exec(buy.reason)
  if(m&&m[1]===m[1].trim()&&m[3]===item.name&&Number(m[2])===item.count)item.purchase=m[1]
 }
 if(rows.length===100&&(!prev||min>prev))state.gap=true
}
export function issue(state,s,accept){
 state.waiting=state.waiting.filter(item=>{
  const profile=item.profile??state.catalog.find(c=>c.name===item.name)
  if(item.conflict)return true
  const ref=profile&&(!item.purchase||profile.shop===item.purchase)?profile:null
  const hint=item.purchase||ref?.shop
  const note=item.purchase?'相邻购买回执显示「'+item.purchase+'」，仅供参考。':ref?'店铺来自主人资料。':'店铺未知，不用补填。'
  accept({key:'fishbowl',eventId:'server:'+s.fishId+':'+item.id,actor:s.actor,name:item.name,kind:ref?.kind??'unknown',
   shop:hint??'店铺未提供',at:item.at,clock:'server',facts:{},amount:{value:item.count,unit:'portion'},
   evidence:'岛上回执：'+(item.reason??('你吃了 '+item.count+' 个'+item.name))+'。'+note+'每单位按一份计。',referenceFacts:ref?.facts??{},...(item.purchase?{purchaseHint:true}:{})})
  return false
 })
}
export async function fetchReceipts(code,request=fetch){
 check(typeof code==='string'&&code.trim()&&!/\s/.test(code),'missing_island_code')
 const r=await request('https://fishbowltown.com/town/api/outside/receipts?limit=100',{
  method:'GET',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(12000),headers:{Authorization:'Bearer '+code}})
 check(r.ok,'island_request_failed')
 return (await r.json()).receipts
}
