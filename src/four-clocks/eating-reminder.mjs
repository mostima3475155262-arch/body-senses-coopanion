import {validateLivingSettings,dueMeals,MEAL_COMMUNICATION} from './living-settings.mjs'
import {elapsedText} from './clock-view.mjs'
import {reminderClockRow} from './reminder-clock.mjs'
const names={breakfast:'早饭',lunch:'中饭',dinner:'晚饭'}

/** Format from the eating clock, not the snack/water/drink clocks or an invented fullness score. */
export function eatingReminderText({settings,clockStatus,mealKind=null}) {
  validateLivingSettings(settings,settings.ownerId)
  if(clockStatus?.ownerId!==settings.ownerId)throw Error('owner_mismatch')
  if(clockStatus.timeStatus!=='trusted'||clockStatus.recordStatus==='reconcile-required')return null
  if(mealKind!==null&&!Object.hasOwn(names,mealKind))throw Error('invalid_meal_kind')
  const row=reminderClockRow(clockStatus,'meal')
  if(!row)throw Error('meal_clock_required')
  if(row.status==='no-record')return mealKind?{mode:'meal',text:`要不要吃${names[mealKind]}？`,guidance:MEAL_COMMUNICATION}:null
  if(row.status!=='recorded')return null
  const then=Date.parse(row.lastAt),now=Date.parse(clockStatus.observedAt)
  if(!Number.isFinite(then)||!Number.isFinite(now)||now<then)throw Error('invalid_eating_time')
  const elapsedMs=now-then
  const duration=elapsedMs<60000?'不到1分钟':elapsedText({...row,elapsedMs})
  const partial=row.completionStatus!=='whole-meal'?'上次记录为零星进食或未确认吃完一顿。':''
  if(elapsedMs>settings.overdueAfterHours*3600000)return {mode:'overdue',text:`已经${duration}没再吃饭了，去吃饭吧。${partial}`,guidance:MEAL_COMMUNICATION}
  return mealKind?{mode:'meal',text:`要不要吃${names[mealKind]}？`,guidance:MEAL_COMMUNICATION}:null
}

/** A candidate only. Repeat cadence is deliberately not guessed or sent by this module. */
export function planEatingReminder({settings,clockStatus,at,timeGate,events=[],completedMeals=[],acknowledged=[]}) {
  if(Date.parse(clockStatus?.observedAt)!==Date.parse(at))throw Error('clock_snapshot_time_mismatch')
  const meals=dueMeals({settings,at,timeGate,events,completedMeals,acknowledged})
  const display=eatingReminderText({settings,clockStatus,mealKind:meals[0]?.kind??null})
  if(!display)return null
  const mealClock=reminderClockRow(clockStatus,'meal')
  const overdueId=`${settings.ownerId}:meal-overdue:${mealClock.lastAt}:${settings.overdueAfterHours}`
  const relatedIds=[...meals.map(m=>m.id),...(display.mode==='overdue'?[overdueId]:[])]
  const id=meals.length?meals.map(m=>m.id).join('|'):overdueId
  if(acknowledged.includes(id))return null
  return {id,ownerId:settings.ownerId,settingsRevision:settings.revision,source:'schedule',
    ...display,mealKinds:meals.map(m=>m.kind),relatedIds}
}
