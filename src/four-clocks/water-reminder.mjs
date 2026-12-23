import {validateLivingSettings} from './living-settings.mjs'
import {elapsedText} from './clock-view.mjs'
import {planEatingReminder} from './eating-reminder.mjs'

export function waterReminderText({settings,clockStatus}) {
  validateLivingSettings(settings,settings.ownerId)
  if(clockStatus?.ownerId!==settings.ownerId)throw Error('owner_mismatch')
  if(clockStatus.timeStatus!=='trusted'||clockStatus.recordStatus==='reconcile-required')return null
  const row=clockStatus.clocks?.find(c=>c.kind==='water')
  if(!row)throw Error('water_clock_required')
  if(row.status!=='recorded')return null
  const before=Date.parse(row.lastAt),now=Date.parse(clockStatus.observedAt)
  if(!Number.isFinite(before)||!Number.isFinite(now)||now<before)throw Error('invalid_water_time')
  const elapsedMs=now-before
  if(elapsedMs<settings.waterOverdueAfterHours*3600000)return null
  const duration=elapsedMs<60000?'不到1分钟':elapsedText({...row,elapsedMs})
  return {mode:'water-overdue',text:`已经${duration}没喝水了，喝点水吧。`}
}
export function planWaterReminder({settings,clockStatus,at,timeGate,acknowledged=[]}) {
  if(Date.parse(clockStatus?.observedAt)!==Date.parse(at))throw Error('clock_snapshot_time_mismatch')
  if(typeof timeGate?.assertTrusted!=='function')throw Error('time_unconfirmed')
  const trusted=timeGate.assertTrusted('water_reminder_time')
  if(trusted===false||trusted?.then)throw Error('time_unconfirmed')
  const display=waterReminderText({settings,clockStatus})
  if(!display)return null
  const lastAt=clockStatus.clocks.find(c=>c.kind==='water').lastAt
  const id=`${settings.ownerId}:water-overdue:${lastAt}:${settings.waterOverdueAfterHours}`
  if(acknowledged.includes(id))return null
  return {id,ownerId:settings.ownerId,settingsRevision:settings.revision,source:'schedule',...display}
}
/** One candidate wake for both needs; there is deliberately no snack or beverage planner. */
export function planBodyReminders(input) {
  const notices=[planEatingReminder(input),planWaterReminder(input)].filter(Boolean)
  if(!notices.length)return null
  return {id:notices.map(n=>n.id).join('|'),ownerId:input.settings.ownerId,source:'schedule',
    relatedIds:[...new Set(notices.flatMap(n=>[n.id,...n.relatedIds??[]]))],
    text:notices.map(n=>n.text).join('\n'),notices}
}
