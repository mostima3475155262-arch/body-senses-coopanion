import { describeTools, type WorldDefinition } from 'cortico/world.ts'
import { BodyWorld, bodyToolSpecs, type BodyConfig } from './world.ts'
export const BODY: WorldDefinition<BodyConfig> = {
  id: 'body', label: '身体',
  defaults: () => ({ enabled: false, ownerId: '', zone: 'Asia/Shanghai', biteVol: 25, wake: { enabled: false, pollIntervalMs: 15_000 } }),
  create: ctx => new BodyWorld({ ownerId: ctx.cfg.ownerId, zone: ctx.cfg.zone, biteVol: ctx.cfg.biteVol,
    wakeEnabled: ctx.cfg.wake?.enabled === true, wakePollIntervalMs: ctx.cfg.wake?.pollIntervalMs }),
  describe: { tools: describeTools(bodyToolSpecs(), {}), events: [
    { type:'body.awareness', trigger:'piggyback', description:'临近饭点、喝水时间或有待核对的小票，随下一次交流送达。' },
    { type:'body.clock-reminder', trigger:'debounce', description:'饭点合并提醒，超时及时送达。主人可开启首次超时复提醒抢占。' },
  ] },
}
