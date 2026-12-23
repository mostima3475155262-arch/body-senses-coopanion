// Four independent factual clocks. No hunger, hydration, calorie or appetite model.
import { isDeepStrictEqual } from 'node:util'
export const CLOCKS = Object.freeze({
  meal: '距上次吃完一顿饭', snack: '多久没吃零食', beverage: '多久没喝饮料', water: '多久没喝水',
})
export const CATEGORIES = Object.freeze({
  breakfast: 'meal', lunch: 'meal', dinner: 'meal', extra_meal: 'meal',
  snack: 'snack', beverage: 'beverage', water: 'water',
})
const clone = v => structuredClone(v)
const text = v => typeof v === 'string' && v.trim().length > 0
const keys = (v, allowed) => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw Error('object_required')
  for (const k of Object.keys(v)) if (!allowed.includes(k)) throw Error(`unsupported_field:${k}`)
}
const ms = at => {
  if (!text(at) || !Number.isFinite(Date.parse(at))) throw Error('invalid_time')
  return Date.parse(at)
}
function validateSensory(value) {
  keys(value,['temperature','texture','taste','smell','cooking','source'])
  if(!text(value.source)||!Object.values(value).every(text))throw Error('sensory_source_required')
}
function normalizeEvent(v) {
  keys(v, ['id', 'at', 'category', 'name', 'amount', 'mealId', 'sensory'])
  if (!text(v.id) || !Object.hasOwn(CATEGORIES, v.category) || !text(v.name)) throw Error('invalid_intake')
  ms(v.at)
  keys(v.amount, ['value', 'unit'])
  if (!Number.isFinite(v.amount.value) || v.amount.value <= 0 || !['g','ml','bite','portion','sip'].includes(v.amount.unit)) throw Error('invalid_amount')
  if (v.mealId !== undefined && !text(v.mealId)) throw Error('invalid_meal_id')
  if(v.sensory!==undefined)validateSensory(v.sensory)
  return clone(v)
}
export class FourClocks {
  #s
  #gate
  #checkedAt = null
  constructor({ ownerId, timeGate, state }) {
    if (!/^[a-z][a-z0-9_-]{1,63}$/.test(ownerId)) throw Error('invalid_owner')
    this.#gate = timeGate
    this.#s = clone(state ?? { version: 3, ownerId, events: [], meals: [] })
    keys(this.#s, ['version', 'ownerId', 'events', 'meals'])
    if (this.#s.version !== 3 || this.#s.ownerId !== ownerId || !Array.isArray(this.#s.events) || !Array.isArray(this.#s.meals)) throw Error('invalid_state')
    const ids = new Set()
    let previous = -Infinity
    for (const e of this.#s.events) {
      normalizeEvent(e)
      if (ids.has(e.id) || ms(e.at) < previous) throw Error('invalid_event_order_or_id')
      ids.add(e.id); previous = ms(e.at)
    }
    const mids = new Set()
    for (const m of this.#s.meals) {
      keys(m, ['id','category','name','startedAt','state','intakeIds','completedAt','sensory','completionKind'])
      if(m.completionKind!==undefined&&(m.completionKind!=='whole-meal'||m.state!=='completed'||CATEGORIES[m.category]!=='meal'))throw Error('invalid_whole_meal_completion')
      if(m.sensory!==undefined)validateSensory(m.sensory)
      if (!text(m.id) || mids.has(m.id) || !text(m.name) || !Object.hasOwn(CATEGORIES,m.category) || !['prepared','eating','completed','cancelled'].includes(m.state) || !Array.isArray(m.intakeIds)) throw Error('invalid_meal')
      mids.add(m.id); ms(m.startedAt)
      if (new Set(m.intakeIds).size !== m.intakeIds.length) throw Error('duplicate_bite')
      for (const id of m.intakeIds) {
        const e = this.#s.events.find(x=>x.id===id && x.mealId===m.id && x.category===m.category)
        if (!e || ms(e.at)<ms(m.startedAt)) throw Error('invalid_meal_reference')
      }
      if (m.state==='prepared' && m.intakeIds.length) throw Error('invalid_prepared_meal')
      if (['eating','completed'].includes(m.state) && !m.intakeIds.length) throw Error('empty_meal')
      if (m.state==='completed') {
        ms(m.completedAt)
        if (m.intakeIds.some(id=>ms(this.#s.events.find(e=>e.id===id).at)>ms(m.completedAt))) throw Error('invalid_completion_time')
      } else if (m.completedAt !== undefined) throw Error('unexpected_completion_time')
    }
    if (this.#s.meals.filter(m=>['prepared','eating'].includes(m.state)).length>1) throw Error('multiple_active_meals')
    for (const e of this.#s.events) if (e.mealId && !this.#s.meals.some(m=>m.id===e.mealId && m.intakeIds.includes(e.id))) throw Error('orphan_bite')
  }
  snapshot() { return clone(this.#s) }
  #trusted(at, operation) {
    if (typeof this.#gate?.assertTrusted !== 'function') throw Error('time_unconfirmed')
    const result = this.#gate.assertTrusted(operation)
    if (result === false || result?.then) throw Error('time_unconfirmed')
    const now = ms(at)
    const timestamps = [this.#checkedAt, ...this.#s.events.map(e=>e.at), ...this.#s.meals.flatMap(m=>[m.startedAt,m.completedAt])].filter(Boolean)
    if (timestamps.some(t=>ms(t)>now)) throw Error('time_went_backwards')
    this.#checkedAt = at
    return now
  }
  record(input) {
    const event = normalizeEvent(input)
    const planned=event.mealId?this.#s.meals.find(m=>m.id===event.mealId&&m.category===event.category):null
    if(event.sensory===undefined&&planned?.sensory)event.sensory=clone(planned.sensory)
    const prior = this.#s.events.find(e=>e.id===event.id)
    if (prior) {
      if (!isDeepStrictEqual(prior,event)) throw Error('event_id_conflict')
      return { duplicate:true, event:clone(prior) }
    }
    this.#trusted(event.at, 'record_intake')
    let meal
    if (event.mealId) {
      meal = this.#s.meals.find(m=>m.id===event.mealId && m.category===event.category && ['prepared','eating'].includes(m.state))
      if (!meal) throw Error('active_meal_required')
    }
    this.#s.events.push(event)
    if (meal) { meal.state='eating'; meal.intakeIds.push(event.id) }
    return { duplicate:false, event:clone(event) }
  }
  startMeal(input) {
    keys(input,['id','at','category','name','sensory'])
    if(input.sensory!==undefined)validateSensory(input.sensory)
    if (!text(input.id) || !text(input.name) || !Object.hasOwn(CATEGORIES,input.category)) throw Error('invalid_meal')
    this.#trusted(input.at,'meal_start')
    if (this.#s.meals.some(m=>m.id===input.id || ['prepared','eating'].includes(m.state))) throw Error('meal_already_exists_or_active')
    this.#s.meals.push({id:input.id, category:input.category, name:input.name, startedAt:input.at, state:'prepared',intakeIds:[],...(input.sensory?{sensory:clone(input.sensory)}:{})})
  }
  finishMeal(input) {
    keys(input,['id','at','wholeMeal']); this.#trusted(input.at,'meal_complete')
    if(input.wholeMeal!==undefined&&typeof input.wholeMeal!=='boolean')throw Error('invalid_whole_meal_flag')
    const m=this.#s.meals.find(m=>m.id===input.id && m.state==='eating')
    if (!m || !m.intakeIds.length) throw Error('successful_intake_required')
    if(input.wholeMeal===true&&CATEGORIES[m.category]!=='meal')throw Error('not_a_main_meal')
    m.state='completed';m.completedAt=input.at
    if(input.wholeMeal===true)m.completionKind='whole-meal'
  }
  cancelMeal(id) {
    const m=this.#s.meals.find(m=>m.id===id && ['prepared','eating'].includes(m.state))
    if (!m) throw Error('active_meal_required')
    m.state='cancelled' // Explicit time-neutral cancellation; existing bites remain facts.
  }
  status(at) {
    let now=null, timeStatus='trusted'
    try { now=this.#trusted(at,'read_clocks') } catch { timeStatus='unconfirmed' }
    const completed=this.#s.meals.filter(m=>CATEGORIES[m.category]==='meal'&&m.state==='completed'&&m.completionKind==='whole-meal').sort((a,b)=>ms(a.completedAt)-ms(b.completedAt)).at(-1)??null
    const lastIntake=this.#s.events.findLast(e=>CATEGORIES[e.category]==='meal')??null
    const active=this.#s.meals.find(m=>CATEGORIES[m.category]==='meal'&&['prepared','eating'].includes(m.state))??null
    return {
      ownerId:this.#s.ownerId, timeStatus, observedAt:timeStatus==='trusted'?at:null,
      mealReminderClock:{kind:'meal',label:'距上次实际吃饭',lastAt:lastIntake?.at??null,lastName:lastIntake?.name??null,lastEventId:lastIntake?.id??null,
        elapsedMs:timeStatus==='trusted'&&lastIntake?now-ms(lastIntake.at):null,
        status:timeStatus!=='trusted'?'time-unconfirmed':lastIntake?'recorded':'no-record',
        completionStatus:lastIntake&&this.#s.meals.some(m=>m.state==='completed'&&m.completionKind==='whole-meal'&&m.intakeIds.includes(lastIntake.id))?'whole-meal':'partial-or-unconfirmed'},
      clocks:Object.entries(CLOCKS).map(([kind,label])=>{
        const event=kind==='meal'?(completed?this.#s.events.find(e=>e.id===completed.intakeIds.at(-1)):null):this.#s.events.findLast(e=>CATEGORIES[e.category]===kind)??null
        const anchor=kind==='meal'?completed?.completedAt??null:event?.at??null
        return {kind,label,lastAt:anchor,lastName:kind==='meal'?completed?.name??null:event?.name??null,lastEventId:event?.id??null,
          elapsedMs:timeStatus==='trusted'&&anchor?now-ms(anchor):null,
          status:timeStatus!=='trusted'?'time-unconfirmed':anchor?'recorded':'no-record'}
      }),
      mealProgress:{lastIntake:clone(lastIntake),lastIntakeState:lastIntake?.mealId?this.#s.meals.find(m=>m.id===lastIntake.mealId)?.state??'unconfirmed':'unconfirmed',active:active?{mealId:active.id,name:active.name,state:active.state,recordedIntakes:active.intakeIds.length}:null,lastCompletedMeal:completed?{mealId:completed.id,name:completed.name,completedAt:completed.completedAt}:null},
      recent:this.#s.events.slice(-20).reverse().map(clone),
    }
  }
}

export function elapsedText(row) {
  if(row.status==='time-unconfirmed')return '时间无法确认'
  if(row.status==='no-record')return '尚无记录'
  if(!Number.isFinite(row.elapsedMs)||row.elapsedMs<0)throw Error('invalid_elapsed')
  const minutes=Math.floor(row.elapsedMs/60000)
  if(minutes===0)return '刚刚'
  const days=Math.floor(minutes/1440),hours=Math.floor(minutes%1440/60),mins=minutes%60
  return [days?`${days}天`:'',hours?`${hours}小时`:'',mins?`${mins}分钟`:''].filter(Boolean).join('')
}
