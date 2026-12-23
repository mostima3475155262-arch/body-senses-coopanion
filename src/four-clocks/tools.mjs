import { FourClocks } from './four-clocks.mjs'
import {SETTINGS_SPECS} from './settings-specs.mjs'
import {TASTE_GUIDE_SPEC,tasteSkillCue} from './taste-skill-cue.mjs'
import {createHash} from 'node:crypto'
import {REMINDER_SNOOZE_SPEC} from './reminder-snooze.mjs'
import {MEAL_SKIP_SPEC} from './meal-decisions.mjs'
import {projectClockStatus} from './status-view.mjs'

export function resolveMealId(args,ownerId,invocationId){
  return args.mealId??'meal-'+createHash('sha256').update(ownerId+'\0'+invocationId).digest('hex').slice(0,32)
}
export function mealStartReceipt(meal,{replay=false}={}){
  const result={mealId:meal.id,mealState:meal.state,nextBiteIndex:meal.intakeIds.length+1,
    message:replay?'已处理过这次分餐请求，以下为当前进度。':'分餐已准备；实际吃下后才记录，后续使用这个mealId。'}
  if(!replay&&meal.state==='prepared'&&meal.intakeIds.length===0){
    const smell=meal.sensory?.smell
    result.aromaCue={
      guidance:'食物在面前时，可以先闻闻。香气是随热气飘过来的，还是凑近才闻得到？也可能没什么气味。只按眼前的线索体会，不确定就留白，别提前判断味道和口感。',
      // Project only the known smell. Never disclose the remaining planned sensory fields here.
      knownSmell:smell?smell.trim().slice(0,240):null,
      source:smell?meal.sensory.source.trim().slice(0,120):null,
      intakeConfirmed:false,
    }
  }
  return result
}
export function mealProgressReceipt(meal){return {mealId:meal.id,recordedIntakes:meal.intakeIds.length,nextBiteIndex:meal.intakeIds.length+1}}

const amount={type:'object',additionalProperties:false,required:['value','unit'],properties:{value:{type:'number',exclusiveMinimum:0},unit:{type:'string',enum:['g','ml','bite','portion','sip']}}}
const sensory={type:'object',description:'已知的当次感官描述，不知道就留空，不从营养或百科推算。',additionalProperties:false,required:['source'],properties:Object.fromEntries(['temperature','texture','taste','smell','cooking','source'].map(key=>[key,{type:'string',minLength:1}]))}
const intake={name:{type:'string',minLength:1},amount,sensory}
const schema=(properties,required=[])=>({type:'object',additionalProperties:false,properties,required})
const CORE_TOOL_SPECS=Object.freeze([
  {name:'body_status',description:'需要核对实际吃喝或分餐进度时查看四条计时和今日记录。已有本轮摘要时无需重复查询。默认摘要：最近3条及今日每类最多5种食物，省略明细会注明；需要原始记录、感官信息及今日完整明细时传detail:true。完整模式recent仍为最近20条，今天汇总按全部当日记录。',parameters:schema({detail:{type:'boolean',description:'明确需要明细时设为true；默认false。'}})},
  {name:'body_eat',description:'确认已经吃下且尚未记录时使用。购买、闻香和计划不算摄入。零星进食不重置完整一餐计时；仅明确这次已吃完一顿才传mealCompleted:true。已有分餐应使用bite/complete，不推断吃完。零食仍独立计时。',parameters:schema({...intake,category:{type:'string',enum:['breakfast','lunch','dinner','extra_meal','snack']},mealCompleted:{type:'boolean'}},['category','name','amount'])},
  {name:'body_drink',description:'记录实际喝下的水或饮料，两条计时分开。温水、白开水、纯净水属于water；茶、奶、果汁等属于beverage。',parameters:schema({...intake,category:{type:'string',enum:['water','beverage']}},['category','name','amount'])},
  {name:'body_meal_start',description:'准备分餐，不更新计时。食物在面前时可以先闻，已知气味可填 sensory.smell 和来源，不先填入口体验。mealId可不填，系统会生成并返回；同名食物的不同分餐也有独立ID。温水/白开水用water。',parameters:schema({mealId:{type:'string',minLength:1},category:{type:'string',enum:['breakfast','lunch','dinner','extra_meal','snack','water','beverage']},name:{type:'string',minLength:1},sensory},['category','name'])},
  {name:'body_meal_bite',description:'记录实际吃喝，biteIndex使用上次回执的nextBiteIndex（第几次记录，不是累计口数），必须顺序递增。amount可用value:5,unit:bite一次记已吃的五口。第一口附简短味觉指导；后续延续体验，不必重读。',parameters:schema({...intake,mealId:{type:'string',minLength:1},biteIndex:{type:'integer',minimum:1,description:'使用上次回执nextBiteIndex；兼容旧调用可省略。每次记录可包含一口或多口。'}},['mealId','name','amount'])},
  {name:'body_meal_complete',description:'明确这顿已吃完。可用intake一次记录实际已吃下且尚未记过的数量，并原子结束分餐，避免先bite再complete。已记过的量不能再填；不确定数量就不填，不猜剩余。不填时沿用既有已吃记录。饭类完成才重置完整餐主条，第一口体验保留。',parameters:schema({mealId:{type:'string',minLength:1},intake:schema(intake,['name','amount'])},['mealId'])},
  {name:'body_meal_cancel',description:'明确放弃剩余分餐，保留已吃的记录，不更新任何计时。',parameters:schema({mealId:{type:'string',minLength:1}},['mealId'])},
])

export const TOOL_SPECS=Object.freeze([...CORE_TOOL_SPECS,...SETTINGS_SPECS,TASTE_GUIDE_SPEC,MEAL_SKIP_SPEC,REMINDER_SNOOZE_SPEC])

export function mealCancelReceipt(meal) {
  if(!meal||meal.state!=='cancelled')throw Error('cancelled_meal_receipt_unavailable')
  return {operation:'meal_cancel',mealId:meal.id,mealState:'cancelled',recordedBites:meal.intakeIds.length,
    message:'已放弃这份分餐；已经吃下的记录保留，吃喝计时未重置。'}
}

/** Host-neutral candidate API. Real DSH/Coopanion authorization and atomic storage must be injected by adapters. */
export function createClockTools({ownerId,timeGate,state,authorize,now,persist}) {
  let body=new FourClocks({ownerId,timeGate,state}), tail=Promise.resolve(), uncertain=false
  const current=()=>{if(uncertain)throw Error('write_result_unknown_reconcile_required');return body.snapshot()}
  function trusted() {
    if(typeof timeGate?.assertTrusted!=='function')throw Error('time_unconfirmed')
    const result=timeGate.assertTrusted('persist_clock_record')
    if(result===false||result?.then)throw Error('time_unconfirmed')
  }
  // Cancellation itself is time-neutral. Its response still reads the current
  // status through the normal gate, without writing a timestamp into the meal.
  function responseStatus(at) {
    let observedAt=at
    if(observedAt===null) {
      try { observedAt=typeof now==='function'?now():null } catch { observedAt=null }
    }
    return body.status(observedAt)
  }
  async function run(name,args,context) {
    if(typeof authorize!=='function'||await authorize(context,name)!==true)throw Error('not_authorized')
    const spec=CORE_TOOL_SPECS.find(s=>s.name===name)
    if(!spec)throw Error('unsupported_tool')
    if(!args||typeof args!=='object'||Array.isArray(args))throw Error('invalid_args')
    for(const k of Object.keys(args))if(!Object.hasOwn(spec.parameters.properties,k))throw Error(`unsupported_field:${k}`)
    for(const k of spec.parameters.required)if(args[k]===undefined)throw Error(`required:${k}`)
    if(name!=='body_meal_cancel'&&typeof now!=='function')throw Error('host_clock_required')
    if(name==='body_status') {
      if(args.detail!==undefined&&typeof args.detail!=='boolean')throw Error('invalid_detail_flag')
      const result=body.status(now())
      return projectClockStatus(uncertain?{...result,recordStatus:'reconcile-required',clocks:result.clocks.map(row=>({...row,status:'record-unconfirmed',elapsedMs:null}))}:result,args.detail??false)
    }
    if(uncertain)throw Error('write_result_unknown_reconcile_required')
    if(typeof persist!=='function')throw Error('persistence_required')
    if(!context||typeof context.invocationId!=='string'||!context.invocationId.trim())throw Error('invocation_id_required')
    const before=current()
    const draft=new FourClocks({ownerId,timeGate,state:before})
    const at=name==='body_meal_cancel'?null:now()
    const recordedAt=draft.snapshot().events.find(e=>e.id===context.invocationId)?.at??at
    let result
    if(name==='body_eat'||name==='body_drink') {
      const accepted=name==='body_eat'?['breakfast','lunch','dinner','extra_meal','snack']:['water','beverage']
      if(!accepted.includes(args.category))throw Error('invalid_category')
      const {mealCompleted,...input}=args
      if(mealCompleted!==undefined&&(name!=='body_eat'||typeof mealCompleted!=='boolean'||args.category==='snack'))throw Error('invalid_meal_completion_flag')
      if(mealCompleted===true){
        const id=resolveMealId({},ownerId,context.invocationId)
        if(!before.events.some(e=>e.id===context.invocationId))draft.startMeal({id,at,category:args.category,name:args.name})
        result=draft.record({...input,id:context.invocationId,at:recordedAt,mealId:id})
        if(!result.duplicate)draft.finishMeal({id,at,wholeMeal:true})
        result={...result,mealId:id,mealState:'completed'}
      }else result=draft.record({...input,id:context.invocationId,at:recordedAt})
    } else if(name==='body_meal_start') {
      const id=resolveMealId(args,ownerId,context.invocationId)
      draft.startMeal({id,at,category:args.category,name:args.name,...(args.sensory?{sensory:args.sensory}:{})})
      result=mealStartReceipt(draft.snapshot().meals.find(m=>m.id===id))
    } else if(name==='body_meal_bite') {
      const meal=draft.snapshot().meals.find(m=>m.id===args.mealId)
      if(!meal)throw Error('active_meal_required')
      const {biteIndex,...input}=args
      if(biteIndex!==undefined&&(!Number.isSafeInteger(biteIndex)||biteIndex<1))throw Error('invalid_bite_index')
      const alreadyRecorded=before.events.some(e=>e.id===context.invocationId&&e.mealId===meal.id)
      if(biteIndex!==undefined&&!alreadyRecorded&&biteIndex!==meal.intakeIds.length+1)throw Error('bite_index_conflict')
      result=draft.record({...input,id:context.invocationId,at:recordedAt,category:meal.category})
      result={...result,...mealProgressReceipt(draft.snapshot().meals.find(m=>m.id===args.mealId))}
    } else if(name==='body_meal_complete'){
      const meal=draft.snapshot().meals.find(m=>m.id===args.mealId)
      if(!meal||!['prepared','eating'].includes(meal.state))throw Error('active_meal_required')
      if(args.intake!==undefined){
        const input=args.intake
        if(!input||typeof input!=='object'||Array.isArray(input))throw Error('invalid_completion_intake')
        for(const key of Object.keys(input))if(!Object.hasOwn(intake,key))throw Error('unsupported_completion_intake_field:'+key)
        if(input.name===undefined||input.amount===undefined)throw Error('completion_intake_name_and_amount_required')
        result=draft.record({...input,id:context.invocationId,at:recordedAt,mealId:meal.id,category:meal.category})
      }
      draft.finishMeal({id:args.mealId,at,wholeMeal:['breakfast','lunch','dinner','extra_meal'].includes(meal.category)})
      result={...result,operation:'meal_complete',mealId:meal.id,mealState:'completed',recordedIntakes:draft.snapshot().meals.find(m=>m.id===meal.id).intakeIds.length,message:'这份分餐已完成；只记录明确提供且尚未记过的实际吃喝，已有记录保留。'}
    }
    else if(name==='body_meal_cancel'){draft.cancelMeal(args.mealId);result=mealCancelReceipt(draft.snapshot().meals.find(m=>m.id===args.mealId))}
    if(await authorize(context,name)!==true)throw Error('authorization_revoked')
    if(result?.duplicate)return {ok:true,...result,status:responseStatus(at)}
    if(name!=='body_meal_cancel')trusted()
    try { await persist(draft.snapshot()) } catch(error) {
      uncertain=true // A failed receipt is not proof that persistence did not happen.
      throw Error('write_result_unknown_reconcile_required',{cause:error})
    }
    body=draft
    const cue=tasteSkillCue({result,before,standaloneCompletion:name==='body_eat'&&args.mealCompleted===true})
    return {ok:true,...result,...(cue?{experienceCue:cue}:{}),status:responseStatus(at)}
  }
  return {specs:CORE_TOOL_SPECS,snapshot:current,run(name,args={},context){
    const task=tail.then(()=>run(name,args,context))
    tail=task.catch(()=>{})
    return task
  }}
}
