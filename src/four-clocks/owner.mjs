import {elapsedText} from './clock-view.mjs'
import {reminderClockRow} from './reminder-clock.mjs'
const keys=['breakfast','lunch','dinner','overdue','water-overdue']
const kinds=['meal','water']
export const defaults={revision:0,locked:[],texts:{},delay:{meal:20,water:20},until:{}}
const valid=(obj,list)=>obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).every(k=>list.includes(k))
const duration=m=>Number.isSafeInteger(m)&&m>0&&m<=525600
export function validatePolicy(p,names){
 if(!valid(p,[...Object.keys(defaults),'enhanced'])||(p.enhanced!==undefined&&typeof p.enhanced!=='boolean')||!Number.isSafeInteger(p.revision)||p.revision<0||
 !Array.isArray(p.locked)||!p.locked.every(n=>names.includes(n))||
 !valid(p.texts,keys)||Object.values(p.texts).some(s=>typeof s!=='string'||s.length>200||/[\p{Cc}\p{Cf}]/u.test(s))||
 !valid(p.delay,kinds)||!kinds.every(k=>duration(p.delay[k]))||
 !valid(p.until,kinds)||Object.values(p.until).some(v=>typeof v!=='string'||!Number.isFinite(Date.parse(v))))throw Error('invalid_owner_preferences')
 return p
}
export function changePolicy(p,a,names,now){
 if(a.revision!==p.revision)throw Error('settings_revision_conflict')
 const next=structuredClone(p)
 next.revision++
 if(a.kind!==undefined){
  if(!kinds.includes(a.kind)||(a.minutes!==0&&!duration(a.minutes)))throw Error('invalid_pause')
  if(a.minutes===0)delete next.until[a.kind]
  else next.until[a.kind]=new Date(Date.parse(now)+60000*a.minutes).toISOString()
 }else Object.assign(next,{locked:a.locked,texts:a.texts,delay:a.delay})
 if(a.kind===undefined && a.enhanced!==undefined){
  if(a.enhanced===false)delete next.enhanced
  else next.enhanced=a.enhanced
 }
 return validatePolicy(next,names)
}
export const muted=(p,k,at)=>Date.parse(p.until[k])>Date.parse(at)
export function customize(batch,p,s,at){
 if(!batch)return null
 const notices=[]
 for(const n of batch.notices){
  const kind=n.mode==='water-overdue'?'water':'meal'
  if(muted(p,kind,at))continue
  const key=n.mode==='meal'?n.mealKinds?.[0]??n.mealKind:n.mode
  let text=p.texts[key]?.trim()
  if(text&&n.mode!=='meal'){
   const row=reminderClockRow(s,kind),elapsedMs=Date.parse(at)-Date.parse(row.lastAt)
   text=text.replaceAll('{时长}',elapsedMs<60000?'不到1分钟':elapsedText({...row,elapsedMs}))
   if(kind==='meal'&&row.completionStatus!=='whole-meal')text+='上次记录为零星进食或未确认吃完一顿。'
  }
  notices.push({...n,text:text||n.text})
 }
 if(!notices.length)return null
 return {...batch,policyRevision:p.revision,id:notices.map(n=>n.id).join('|'),notices,text:notices.map(n=>n.text).join('\n'),relatedIds:[...new Set(notices.flatMap(n=>[n.id,...n.relatedIds??[]]))]}
}
