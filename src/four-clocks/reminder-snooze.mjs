import {createHash} from 'node:crypto'
import {reminderClockRow} from './reminder-clock.mjs'
import {eatingReminderText} from './eating-reminder.mjs'
import {waterReminderText} from './water-reminder.mjs'
import {skippedMealQuestion} from './meal-decisions.mjs'
export const REMINDER_SNOOZE_SPEC={name:'body_reminder_snooze',description:'明确表示稍后再叫时，延后当前饭或水提醒。默认按主人设置，可自行指定；不记成吃喝或跳过一餐，不改平时提醒间隔。到期仍有该需求才再叫，已吃喝则关闭旧提醒。',parameters:{type:'object',additionalProperties:false,required:['kind'],properties:{kind:{type:'string',enum:['meal','water']},minutes:{type:'number',exclusiveMinimum:0,description:'延后分钟数，默认按主人设置。'}}}}
const kindOf=n=>n.mode==='water-overdue'?'water':'meal'
const validTime=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))
const same=(a,row)=>a?.eventId===row?.lastEventId&&a?.at===row?.lastAt
export function validateSnoozes(rows,ownerId){
 if(!Array.isArray(rows))throw Error('invalid_reminder_snoozes')
 const seen=new Set()
 for(const r of rows){if(!r||r.ownerId!==ownerId||!['meal','water'].includes(r.kind)||seen.has(r.kind)||typeof r.id!=='string'||!r.id||!validTime(r.requestedAt)||!validTime(r.until)||Date.parse(r.until)<=Date.parse(r.requestedAt)||!r.anchor||!r.sourceNotice||!Array.isArray(r.sourceNotice.relatedIds))throw Error('invalid_reminder_snooze');seen.add(r.kind)}
 return rows
}
export function makeReminderSnooze({ownerId,kind,minutes=20,clockStatus,at,pending,receipts,invocationId}){
 if(!['meal','water'].includes(kind)||!Number.isFinite(minutes)||minutes<=0||!Number.isSafeInteger(Math.round(minutes*60000)))throw Error('invalid_snooze_request')
 const now=Date.parse(at),until=now+Math.round(minutes*60000)
 if(!validTime(at)||!Number.isFinite(until)||until<=now||Math.abs(until)>8640000000000000)throw Error('invalid_snooze_time')
 const row=reminderClockRow(clockStatus,kind);if(!row)throw Error('reminder_clock_missing')
 const queued=pending?.batch?.notices.find(n=>kindOf(n)===kind&&same(n.clockAnchor,row))
 const delivered=[...receipts].reverse().find(r=>r.kind===kind&&r.status==='confirmed'&&r.anchorId===row.lastEventId&&r.anchorAt===row.lastAt)
 if(!queued&&!delivered)throw Error('no_current_reminder')
 const source=queued??delivered
 const id='body-snooze:'+createHash('sha256').update(ownerId+'\0'+invocationId).digest('hex')
 return {id,ownerId,kind,requestedAt:at,until:new Date(until).toISOString(),anchor:{eventId:row.lastEventId,at:row.lastAt},sourceNotice:{id:source.rootId??source.id??source.reminderId,rootId:source.rootId??source.id??source.reminderId,mealKind:source.mealKind??source.mealKinds?.[0]??null,relatedIds:[...(source.relatedIds??[])]}}
}
export function snoozeBlocks({snoozes,kind,clockStatus,at}){
 const r=snoozes.find(s=>s.kind===kind)
 return Boolean(r&&same(r.anchor,reminderClockRow(clockStatus,kind))&&Date.parse(at)<Date.parse(r.until))
}
export function applyReminderSnoozes({batch,snoozes,ownerId,settings,clockStatus,at,receipts,mealDecisions=[]}){
 const notices=[...(batch?.notices??[])].filter(n=>!snoozeBlocks({snoozes,kind:kindOf(n),clockStatus,at}))
 for(const r of snoozes){
  if(!same(r.anchor,reminderClockRow(clockStatus,r.kind))||Date.parse(at)<Date.parse(r.until)||receipts.some(x=>x.reminderId===r.id||x.rootId===r.id))continue
  if(r.kind==='meal'&&clockStatus.mealProgress?.active?.state==='eating')continue
  const display=r.kind==='water'?waterReminderText({settings,clockStatus}):eatingReminderText({settings,clockStatus,mealKind:r.sourceNotice.mealKind})
  if(!display||skippedMealQuestion({...r.sourceNotice,mode:display.mode},mealDecisions))continue
  const filtered=notices.filter(n=>kindOf(n)!==r.kind);notices.splice(0,notices.length,...filtered)
  notices.push({id:r.id,rootId:r.id,sequence:0,ownerId,settingsRevision:settings.revision,source:'schedule',...display,mealKind:r.sourceNotice.mealKind,relatedIds:[r.sourceNotice.id,...r.sourceNotice.relatedIds],clockAnchor:structuredClone(r.anchor)})
 }
 if(!notices.length)return null
 return {id:notices.map(n=>n.id).join('|'),ownerId,source:'schedule',text:notices.map(n=>n.text).join('\n'),relatedIds:[...new Set(notices.flatMap(n=>[n.id,...n.relatedIds??[]]))],notices}
}
