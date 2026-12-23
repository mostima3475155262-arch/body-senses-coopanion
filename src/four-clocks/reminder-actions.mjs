import {randomBytes,createHash,createHmac,timingSafeEqual} from 'node:crypto'
import {reminderClockRow} from './reminder-clock.mjs'
import {localMealTime} from './living-settings.mjs'
import {eatingReminderText} from './eating-reminder.mjs'
import {waterReminderText} from './water-reminder.mjs'
import {skippedMealQuestion} from './meal-decisions.mjs'
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex')
const kindOf=n=>n.mode==='water-overdue'?'water':'meal'
const same=(a,row)=>a?.eventId===row?.lastEventId&&a?.at===row?.lastAt
export const ACTION_TOKEN_TTL_MS=90000 // Protocol-v1 ceiling; changes need recovery compatibility review.
/** Per-process token authority; rendering creates no business records or reminder plans. */
export function createReminderActionAuthority(){
 const secret=randomBytes(32),sign=body=>createHmac('sha256',secret).update(body).digest('base64url')
 function derive({ownerId,settings,clockStatus,pending,receipts,mealDecisions,reminderSnoozes,uncertain,at}){
  const processing=clockStatus.mealProgress?.active??null,options=[]
  const unavailable=uncertain||clockStatus.timeStatus!=='trusted'||!Number.isFinite(Date.parse(at))
  if(!unavailable)for(const kind of ['meal','water']){
   if(kind==='meal'&&processing?.state==='eating')continue
   const row=reminderClockRow(clockStatus,kind)
   if(!row)continue
   const queued=pending&&Date.parse(at)<Date.parse(pending.expiresAt)?pending.batch.notices.find(n=>kindOf(n)===kind&&n.settingsRevision===settings.revision&&same(n.clockAnchor,row)):null
   const receipt=[...receipts].reverse().find(r=>r.kind===kind&&r.status==='confirmed'&&r.anchorId===row.lastEventId&&r.anchorAt===row.lastAt)
   const source=queued??receipt;if(!source)continue
   const mealKind=source.mealKind??source.mealKinds?.[0]??null
   const display=kind==='water'?waterReminderText({settings,clockStatus}):eatingReminderText({settings,clockStatus,mealKind})
   if(!display||skippedMealQuestion({...source,mode:display.mode},mealDecisions))continue
   const notice={...source,...display,id:source.rootId??source.id??source.reminderId,mealKind,relatedIds:source.relatedIds??[],clockAnchor:{eventId:row.lastEventId,at:row.lastAt}}
   options.push({id:kind+':snooze',type:'snooze',kind,label:kind==='meal'?'饭：稍后提醒':'水：稍后提醒',notice})
   if(kind==='meal'&&mealKind){
    const day=localMealTime(at,settings.zone).day,id=`${ownerId}:${day}:${mealKind}`
    const ids=[source.id,source.reminderId,source.rootId,...source.relatedIds??[]].filter(x=>typeof x==='string').flatMap(x=>x.split('|'))
    if(ids.includes(id)&&!mealDecisions.some(d=>d.id===id))options.push({id:'meal:skip',type:'skip',kind,mealKind,day,label:`这顿${{breakfast:'早饭',lunch:'中饭',dinner:'晚饭'}[mealKind]}不吃`})
   }
  }
  const fingerprint=hash({ownerId,settingsRevision:settings.revision,pending,receipts,anchors:['meal','water'].map(k=>{const r=reminderClockRow(clockStatus,k);return r?{kind:k,id:r.lastEventId,at:r.lastAt}:null}),mealDecisions,reminderSnoozes,processing,options})
  return {options,fingerprint,processing,unavailable}
 }
 function issue(context){
  const d=derive(context)
  if(!d.options.length)return {token:null,expiresAt:null,options:[],processing:d.processing,unavailable:d.unavailable}
  const expiresAt=new Date(Date.parse(context.at)+ACTION_TOKEN_TTL_MS).toISOString()
  const body=Buffer.from(JSON.stringify({fingerprint:d.fingerprint,expiresAt})).toString('base64url')
  return {token:body+'.'+sign(body),expiresAt,options:d.options.map(({notice,day,mealKind,...o})=>o),processing:d.processing,unavailable:false}
 }
 function verify(token,action,context){
  if(typeof token!=='string'||token.length>2000)throw Error('invalid_reminder_action_token')
  const [body,signature,...extra]=token.split('.'),expected=sign(body??'')
  if(extra.length||!signature||signature.length!==expected.length||!timingSafeEqual(Buffer.from(signature),Buffer.from(expected)))throw Error('invalid_reminder_action_token')
  let decoded;try{decoded=JSON.parse(Buffer.from(body,'base64url').toString())}catch{throw Error('invalid_reminder_action_token')}
  const d=derive(context)
  if(d.unavailable||!Number.isFinite(Date.parse(decoded.expiresAt))||Date.parse(context.at)>=Date.parse(decoded.expiresAt)||decoded.fingerprint!==d.fingerprint)throw Error('reminder_action_stale_refresh')
  const option=d.options.find(o=>o.id===action);if(!option)throw Error('reminder_action_not_available')
  return option
 }
 function mayStillCommit(token,at){
  if(!Number.isFinite(Date.parse(at)))return null
  if(typeof token!=='string'||token.length>2000)return null
  const [body,signature,...extra]=token.split('.'),expected=sign(body??'')
  if(extra.length||!signature||Buffer.byteLength(signature)!==Buffer.byteLength(expected)||!timingSafeEqual(Buffer.from(signature),Buffer.from(expected)))return null
  try{const decoded=JSON.parse(Buffer.from(body,'base64url').toString());return Number.isFinite(Date.parse(decoded.expiresAt))?Date.parse(at)<Date.parse(decoded.expiresAt):null}catch{return null}
 }
 return {issue,verify,mayStillCommit}
}
