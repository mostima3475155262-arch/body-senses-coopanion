import {validateDecisions,skippedMealQuestion} from './meal-decisions.mjs'
import {reminderClockRow} from './reminder-clock.mjs'
import {validateLivingSettings} from './living-settings.mjs'
import {eatingReminderText} from './eating-reminder.mjs'
import {waterReminderText,planBodyReminders} from './water-reminder.mjs'
const kindOf=n=>n.mode==='water-overdue'?'water':'meal'
const stamp=value=>{const n=Date.parse(value);if(typeof value!=='string'||!Number.isFinite(n))throw Error('invalid_receipt_time');return n}

/** Only the real host's confirmed delivery callback may supply these receipts. No sending happens here. */
export function receiptsForConfirmedDelivery({batch,clockStatus,deliveredAt}) {
  if(!batch||batch.ownerId!==clockStatus?.ownerId)throw Error('owner_mismatch')
  stamp(deliveredAt)
  return batch.notices.map(notice=>{
    const kind=kindOf(notice),row=reminderClockRow(clockStatus,kind)
    if(!row)throw Error('clock_required')
    if(!notice.clockAnchor)throw Error('planned_clock_anchor_required')
    if(row.lastEventId!==notice.clockAnchor.eventId||row.lastAt!==notice.clockAnchor.at)return null
    return {ownerId:batch.ownerId,status:'confirmed',kind,reminderId:notice.id,
      relatedIds:notice.relatedIds??[],anchorId:notice.clockAnchor.eventId,anchorAt:notice.clockAnchor.at,
      deliveredAt,mealKind:notice.mealKinds?.[0]??notice.mealKind??null,
      rootId:notice.rootId??notice.id,sequence:notice.sequence??0}
  }).filter(Boolean)
}

export function planRepeatingBodyReminders(input) {
  const {settings,clockStatus,at,timeGate,receipts=[],pendingKinds=[],unknownDeliveryKinds=[]}=input
  validateLivingSettings(settings,settings.ownerId)
  const mealDecisions=validateDecisions(input.mealDecisions??[],settings.ownerId)
  if(clockStatus?.ownerId!==settings.ownerId)throw Error('owner_mismatch')
  if(typeof timeGate?.assertTrusted!=='function')throw Error('time_unconfirmed')
  const check=timeGate.assertTrusted('repeat_reminder_time')
  if(check===false||check?.then)throw Error('time_unconfirmed')
  const now=stamp(at)
  if(now!==Date.parse(clockStatus.observedAt))throw Error('clock_snapshot_time_mismatch')
  if(clockStatus.timeStatus!=='trusted'||clockStatus.recordStatus==='reconcile-required')return null
  const latest=new Map()
  for(const r of receipts) {
    if(r.ownerId!==settings.ownerId||r.status!=='confirmed'||!['meal','water'].includes(r.kind)||
      typeof r.reminderId!=='string'||!r.reminderId||typeof r.rootId!=='string'||!r.rootId||
      !Number.isSafeInteger(r.sequence)||r.sequence<0||!Array.isArray(r.relatedIds)||!r.relatedIds.every(id=>typeof id==='string')||
      !(r.anchorId===null||typeof r.anchorId==='string')||!(r.anchorAt===null||typeof r.anchorAt==='string')||
      !(r.mealKind===null||['breakfast','lunch','dinner'].includes(r.mealKind)))throw Error('invalid_delivery_receipt')
    if(r.anchorAt!==null)stamp(r.anchorAt)
    const delivered=stamp(r.deliveredAt)
    if(delivered>now)throw Error('future_delivery_receipt')
    const prior=latest.get(r.kind)
    if(!prior||stamp(prior.deliveredAt)<=delivered)latest.set(r.kind,r)
  }
  const acknowledged=[...(input.acknowledged??[]),...mealDecisions.map(d=>d.id),...receipts.flatMap(r=>[r.reminderId,...r.relatedIds??[]])]
  const initial=planBodyReminders({...input,acknowledged})
  const blocked=new Set([...pendingKinds,...unknownDeliveryKinds,...(clockStatus.mealProgress?.active?.state==='eating'?['meal']:[])])
  const notices=(initial?.notices??[]).filter(n=>!blocked.has(kindOf(n)))
  for(const [kind,r]of latest) {
    if(blocked.has(kind)||notices.some(n=>kindOf(n)===kind))continue
    const row=reminderClockRow(clockStatus,kind)
    // Any new real intake in this clock closes the old reminder chain, even at the same millisecond.
    if(!row||row.lastEventId!==r.anchorId||row.lastAt!==r.anchorAt)continue
    if(now-stamp(r.deliveredAt)<settings.repeatAfterMinutes*60000)continue
    const display=kind==='water'?waterReminderText({settings,clockStatus}):eatingReminderText({settings,clockStatus,mealKind:r.mealKind})
    if(!display)continue
    if(kind==='meal'&&display.mode==='meal'&&skippedMealQuestion({...r,mode:'meal'},mealDecisions))continue
    notices.push({id:`${r.rootId}:repeat:${r.sequence+1}`,rootId:r.rootId,sequence:r.sequence+1,
      ownerId:settings.ownerId,settingsRevision:settings.revision,source:'schedule',...display,mealKind:r.mealKind})
  }
  if(!notices.length)return null
  const planned=notices.map(n=>{
    const row=reminderClockRow(clockStatus,kindOf(n))
    return {...n,clockAnchor:{eventId:row.lastEventId,at:row.lastAt}}
  })
  return {id:planned.map(n=>n.id).join('|'),ownerId:settings.ownerId,source:'schedule',
    text:planned.map(n=>n.text).join('\n'),relatedIds:planned.flatMap(n=>[n.id,...n.relatedIds??[]]),notices:planned}
}
