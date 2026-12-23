import {localMealTime} from './living-settings.mjs'
export const MEAL_NAMES={breakfast:'早饭',lunch:'中饭',dinner:'晚饭'}
export const MEAL_SKIP_SPEC={name:'body_meal_skip',description:'明确决定这顿不吃时记录：只停止指定日期该餐饭点的追问，不伪造进食、不重置计时，超过没吃饭时限仍提醒。不是取消活动分餐；下一餐照常。day默认当前当地日期，跨午夜处理上一餐时明确填写原日期。',parameters:{type:'object',additionalProperties:false,required:['mealKind'],properties:{mealKind:{type:'string',enum:Object.keys(MEAL_NAMES)},day:{type:'string',description:'YYYY-MM-DD；默认当前生活时区日期。'}}}}
export function validateDecisions(rows,ownerId){
 if(!Array.isArray(rows))throw Error('invalid_meal_decisions')
 const seen=new Set()
 for(const r of rows){if(!r||r.ownerId!==ownerId||!Object.hasOwn(MEAL_NAMES,r.mealKind)||!validDay(r.day)||r.id!==`${ownerId}:${r.day}:${r.mealKind}`||r.decision!=='skip'||typeof r.recordedAt!=='string'||!Number.isFinite(Date.parse(r.recordedAt))||seen.has(r.id))throw Error('invalid_meal_decision');seen.add(r.id)}
 return rows
}
function validDay(day){if(typeof day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(day))return false;const ms=Date.parse(day+'T00:00:00Z');return Number.isFinite(ms)&&new Date(ms).toISOString().slice(0,10)===day}
export function makeMealSkip({ownerId,settings,at,mealKind,day}){
 if(!Object.hasOwn(MEAL_NAMES,mealKind))throw Error('invalid_meal_kind')
 const today=localMealTime(at,settings.zone).day
 day=day??today
 if(!validDay(day)||day>today)throw Error('invalid_meal_day')
 return{id:`${ownerId}:${day}:${mealKind}`,ownerId,mealKind,day,decision:'skip',recordedAt:at}
}
export function skippedMealQuestion(item,decisions=[]){
 // Overdue and water notices are deliberately never suppressed by a meal decision.
 if(item.mode!==undefined&&item.mode!=='meal')return false
 const kind=item.mealKind??item.mealKinds?.[0]
 const ids=[item.id,item.reminderId,item.rootId,...(item.relatedIds??[])].filter(x=>typeof x==='string').flatMap(x=>x.split('|'))
 return decisions.some(d=>d.mealKind===kind&&ids.includes(d.id))
}
export function skipReceipt(decision){return{ok:true,operation:'meal_skip',decision:structuredClone(decision),message:`已记下：${decision.day}这顿${MEAL_NAMES[decision.mealKind]}不吃，不再追问这顿。计时不重置；超过没吃饭时限仍会提醒。`}}
