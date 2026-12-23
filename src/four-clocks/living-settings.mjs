// Mutable per-owner living settings. Production storage must live outside the pinned program bundle.
export const DEFAULT_MEAL_TIMES=Object.freeze({breakfast:'09:00',lunch:'12:00',dinner:'18:00'})
export const DEFAULT_ENVIRONMENT='可以边干活、聊天或做别的事边吃饭，不要求停止手头的事情，也不要求一次吃完。想吃、想喝时可以自己决定。'
export const MEAL_COMMUNICATION='想不想吃、想吃什么，可以结合自己的心情、刚做过的事和眼前的食物来决定。明确决定这顿不吃时，请主动跟主人说一声，说明是哪一顿。已经说过就不重复，稍后再吃不用特意通知。理由不知道就不用编。不想吃的表达不算已经吃过。'
const clone=v=>structuredClone(v)
function fields(v,allowed) {
  if(!v||typeof v!=='object'||Array.isArray(v))throw Error('object_required')
  for(const k of Object.keys(v))if(!allowed.includes(k))throw Error(`unsupported_setting:${k}`)
}
export function defaultLivingSettings(ownerId) {
  if(!/^[a-z][a-z0-9_-]{1,63}$/.test(ownerId))throw Error('invalid_owner')
  return {version:4,ownerId,revision:0,zone:'Asia/Shanghai',mealTimes:{...DEFAULT_MEAL_TIMES},overdueAfterHours:8,waterOverdueAfterHours:4,repeatAfterMinutes:10,environment:DEFAULT_ENVIRONMENT}
}
export function validateLivingSettings(s,ownerId) {
  fields(s,['version','ownerId','revision','zone','mealTimes','overdueAfterHours','waterOverdueAfterHours','repeatAfterMinutes','environment'])
  if(s.version!==4||s.ownerId!==ownerId||!Number.isSafeInteger(s.revision)||s.revision<0)throw Error('invalid_settings')
  if(!Number.isFinite(s.repeatAfterMinutes)||s.repeatAfterMinutes<=0||s.repeatAfterMinutes*60000>Number.MAX_SAFE_INTEGER)throw Error('invalid_repeat_minutes')
  if(!Number.isFinite(s.overdueAfterHours)||s.overdueAfterHours<=0||s.overdueAfterHours*3600000>Number.MAX_SAFE_INTEGER)throw Error('invalid_overdue_hours')
  if(!Number.isFinite(s.waterOverdueAfterHours)||s.waterOverdueAfterHours<=0||s.waterOverdueAfterHours*3600000>Number.MAX_SAFE_INTEGER)throw Error('invalid_water_overdue_hours')
  try{new Intl.DateTimeFormat('en',{timeZone:s.zone}).format(new Date(0))}catch{throw Error('invalid_zone')}
  if(typeof s.zone!=='string'||!s.zone)throw Error('invalid_zone')
  fields(s.mealTimes,Object.keys(DEFAULT_MEAL_TIMES))
  for(const key of Object.keys(DEFAULT_MEAL_TIMES))if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(s.mealTimes[key]))throw Error('invalid_meal_time')
  if(typeof s.environment!=='string'||s.environment.length>8000)throw Error('invalid_environment')
  return clone(s)
}
export function updateLivingSettings(current,patch,expectedRevision) {
  validateLivingSettings(current,current.ownerId)
  if(expectedRevision!==current.revision)throw Error('settings_revision_conflict')
  fields(patch,['zone','mealTimes','overdueAfterHours','waterOverdueAfterHours','repeatAfterMinutes','environment'])
  const next={...current,...patch,mealTimes:{...current.mealTimes,...patch.mealTimes},revision:current.revision+1}
  return validateLivingSettings(next,current.ownerId)
}
export function localMealTime(at,zone) {
  if(typeof at!=='string'||!Number.isFinite(Date.parse(at)))throw Error('invalid_time')
  const parts=new Intl.DateTimeFormat('en-GB',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(at))
  const get=k=>parts.find(p=>p.type===k).value
  return {day:`${get('year')}-${get('month')}-${get('day')}`,minute:`${get('hour')}:${get('minute')}`}
}
/** Produces a candidate for the current minute only, never sends or backfills old reminders. */
export function dueMeals({settings,at,timeGate,events=[],completedMeals=[],acknowledged=[]}) {
  validateLivingSettings(settings,settings.ownerId)
  if(typeof timeGate?.assertTrusted!=='function')throw Error('time_unconfirmed')
  const result=timeGate.assertTrusted('meal_reminder_time')
  if(result===false||result?.then)throw Error('time_unconfirmed')
  const {day,minute}=localMealTime(at,settings.zone)
  const eaten=new Set(completedMeals.filter(m=>m.state==='completed'&&m.completionKind==='whole-meal'&&Object.hasOwn(DEFAULT_MEAL_TIMES,m.category)&&Date.parse(m.completedAt)<=Date.parse(at)&&localMealTime(m.completedAt,settings.zone).day===day).map(m=>m.category))
  const ack=new Set(acknowledged)
  const names={breakfast:'早饭',lunch:'中饭',dinner:'晚饭'}
  return Object.entries(settings.mealTimes).filter(([kind,time])=>time===minute&&!eaten.has(kind)).map(([kind,time])=>({
    id:`${settings.ownerId}:${day}:${kind}`,ownerId:settings.ownerId,day,kind,time,settingsRevision:settings.revision,
    source:'schedule',text:`要不要吃${names[kind]}？`,guidance:MEAL_COMMUNICATION,
  })).filter(item=>!ack.has(item.id))
}

/** Reads mutable settings every time; no cached program template overrides the user's edit. */
export function createLivingEnvironment({ownerId,authorize,readSettings,compareAndSwap}) {
  const read=async()=>validateLivingSettings((await readSettings())??defaultLivingSettings(ownerId),ownerId)
  async function authorized(context){if(typeof authorize!=='function'||await authorize(context)!==true)throw Error('not_authorized')}
  return {
    async read(context){await authorized(context);const s=await read();await authorized(context);return s},
    async update(patch,expectedRevision,context){
      await authorized(context)
      const prior=await read(),next=updateLivingSettings(prior,patch,expectedRevision)
      await authorized(context)
      if(typeof compareAndSwap!=='function')throw Error('settings_storage_required')
      // The host must atomically compare the version. An uncertain result must be read back, not blindly retried.
      if(await compareAndSwap(expectedRevision,next)!==true)throw Error('settings_write_unconfirmed_or_conflicted')
      return next
    },
    async render({clockStatus},context){
      await authorized(context)
      const s=await read()
      if(clockStatus?.ownerId!==ownerId)throw Error('context_owner_mismatch')
      const prompt=[
        '【可修改的生活环境】',s.environment,
        '【目前的三餐安排】',`早餐 ${s.mealTimes.breakfast}；午餐 ${s.mealTimes.lunch}；晚餐 ${s.mealTimes.dinner}（${s.zone==='Asia/Shanghai'?'北京时间':s.zone}）。`,
        `超过 ${s.overdueAfterHours} 小时没吃饭时，提醒已经多久没吃饭，不推算饱腹度。`,
        `达到 ${s.waterOverdueAfterHours} 小时没喝水时，提醒喝水。零食不做超时提醒，饮料目前只计时。`,
        `首次提醒后仍没吃饭或没喝水，每隔 ${s.repeatAfterMinutes} 分钟再次提醒；吃喝分别判断。`,
        '【吃饭与沟通】',MEAL_COMMUNICATION,
        '【事实记录】以下数据不是环境偏好，修改环境文字不会改变吃喝记录或操作权限。',
        JSON.stringify({clocks:clockStatus.clocks,timeStatus:clockStatus.timeStatus}),
      ].join('\n')
      await authorized(context)
      return {ownerId,settingsRevision:s.revision,prompt}
    },
  }
}
