import {localMealTime} from './living-settings.mjs'
import {MEAL_NAMES} from './meal-decisions.mjs'
import {elapsedText} from './clock-view.mjs'
import {muted} from './owner.mjs'
import {snoozeBlocks} from './reminder-snooze.mjs'

const PREVIEW_MINUTES = 10
const MINUTE = 60000
const kindName = {meal:'吃饭',water:'白水'}
const clockLabel = {meal:'整顿正餐',snack:'零食',beverage:'饮料',water:'白水'}
const usable = s => s.timeStatus === 'trusted' && s.recordStatus !== 'reconcile-required'
const kindOf = n => n.mode === 'water-overdue' ? 'water' : 'meal'

// Escalate at most once per overdue chain, after an actual confirmed delivery.
export function triggerFor(notices, enhanced = false) {
  const overdue = notices.filter(n => ['overdue','water-overdue'].includes(n.mode))
  if (!overdue.length) return 'debounce'
  return enhanced && overdue.some(n => n.sequence === 1) ? 'preempt' : 'flush'
}

export function compactFacts(s, decisions, zone) {
  if (!usable(s)) return '时间或记录待核对。仅可查历史，不推算间隔，不补记。'
  const day = localMealTime(s.observedAt,zone).day
  const elapsed = s.clocks.map(r => clockLabel[r.kind]+' '+elapsedText(r))
  const lines = ['距上次记录：'+elapsed.join(' · ')]
  if (s.mealReminderClock?.status === 'recorded' && s.mealReminderClock.completionStatus !== 'whole-meal')
    lines.push('最近实际进食：'+elapsedText(s.mealReminderClock)+'，尚未确认吃完一顿。')
  const meal = s.mealProgress?.active
  if (meal) lines.push('当前分餐 '+JSON.stringify(meal))
  const skipped = decisions.filter(d=>d.day===day).map(d=>MEAL_NAMES[d.mealKind])
  if (skipped.length) lines.push('今天已跳过：'+skipped.join('、'))
  return lines.join('\n')
}

// Read-only projection. No reminders, delivery receipts or intake records are created here.
export function awareness(store, s, policy, tickets = []) {
  const signals=[], reasons=[], holds=[]
  const result={signals,reasons,holds}
  if (!usable(s)) { reasons.push('时间或记录待核对，暂停实时判断。'); return result }
  const at=s.observedAt, now=Date.parse(at), settings=store.settings
  const snoozes=store.reminderSnoozes??[]
  function available(kind) {
    const blocked=snoozeBlocks({snoozes,kind,clockStatus:s,at})
    if (muted(policy,kind,at)) holds.push({kind,type:'pause',label:kindName[kind]+'暂停至',until:policy.until[kind]})
    if (blocked) holds.push({kind,type:'snooze',label:kindName[kind]+'延后至',until:snoozes.find(r=>r.kind===kind).until})
    return !blocked && !muted(policy,kind,at)
  }
  const eating=s.mealProgress?.active?.state==='eating'
  const mealAvailable=available('meal') && !eating
  if (eating) reasons.push('分餐进行中，暂不催饭。')
  const {day,minute}=localMealTime(at,settings.zone)
  const minutes=v=>Number(v.slice(0,2))*60+Number(v.slice(3,5))
  if (mealAvailable) {
    for (const [kind,time] of Object.entries(settings.mealTimes)) {
      const gap=minutes(time)-minutes(minute)
      if (gap<0 || gap>PREVIEW_MINUTES) continue
      if (store.mealDecisions?.some(d=>d.day===day&&d.mealKind===kind)) continue
      if (store.body.meals.some(m=>m.category===kind&&m.state==='completed'&&m.completionKind==='whole-meal'&&localMealTime(m.completedAt,settings.zone).day===day)) continue
      if (gap===0) reasons.push('已到'+MEAL_NAMES[kind]+'时间。')
      else if (s.mealReminderClock?.status!=='recorded' || s.mealReminderClock.elapsedMs>PREVIEW_MINUTES*MINUTE)
        signals.push({key:day+'-'+kind+'-'+time,kind:'meal',text:time+' 是'+MEAL_NAMES[kind]+'时间'})
    }
    const row=s.mealReminderClock
    if (row?.status==='recorded' && row.elapsedMs>settings.overdueAfterHours*3600000)
      reasons.push('距上次实际吃饭已过'+elapsedText(row)+'，超过设定的 '+settings.overdueAfterHours+' 小时。')
  }
  const water=s.clocks.find(r=>r.kind==='water')
  if (available('water') && water?.status==='recorded') {
    const left=settings.waterOverdueAfterHours*3600000-water.elapsedMs
    if (left<=0) reasons.push('距上次喝白水已过'+elapsedText(water)+'，已达到 '+settings.waterOverdueAfterHours+' 小时。')
    else if (left<=PREVIEW_MINUTES*MINUTE && water.elapsedMs>=MINUTE)
      signals.push({key:'water-'+water.lastEventId+'-'+settings.waterOverdueAfterHours,kind:'water',text:'快到喝白水的提醒时间了'})
  }
  const pending=tickets.filter(t=>t.state==='pending')
  if (pending.length) signals.push({key:'tickets-'+pending.map(t=>t.id??t.ticket).sort().join('|'),kind:'ticket',text:'有待核对的岛上小票，核对前不记入吃喝'})
  const queued=store.pending?.batch.notices??[]
  result.signals=signals.filter(signal=>!queued.some(n=>kindOf(n)===signal.kind))
  return result
}

export function hasToolAuthority(host) {
  return host?.toolCallAuthVersion===1 && typeof host.authorizeToolCall==='function'
}
export function hasDeliveryGuard(host) {
  return host?.eventDeliveryGuardVersion===1 && typeof host.eventDeliveryStatus==='function' &&
    typeof host.pushEvent==='function' && typeof host.store?.range==='function'
}
export function capabilityNotes(host,wakeEnabled) {
  const notes=[]
  if (!hasToolAuthority(host))
    notes.push('宿主缺少主会话身份校验，伙伴工具不可用。主人仍可使用面板。')
  if (!wakeEnabled) notes.push('主动提醒未开启。')
  else if (!hasDeliveryGuard(host))
    notes.push('宿主缺少投递校验或送达回执，主动提醒已暂停。')
  return notes
}
