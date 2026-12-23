const INTAKE_TOOLS=new Set(['body_eat','body_drink','body_meal_start','body_meal_bite','body_meal_complete','body_meal_cancel'])
/** Model-facing projection only; no write, new facts, action replay, or error hiding. */
export function compactToolReceipt(name,result){
 if(!INTAKE_TOOLS.has(name)||result?.ok!==true||!result.status||typeof result.status!=='object'||Array.isArray(result.status))return result
 let value;try{value=structuredClone(result)}catch{return result} // Never turn an accepted write into a presentation error.
 const status=value.status,recent=status.recent
 const last=status.mealProgress?.lastIntake
 delete status.recent
 if(status.mealProgress)delete status.mealProgress.lastIntake
 status.responseDetail={mode:'operation-summary',recentOmitted:Array.isArray(recent)?recent.length:0,lastIntakeOmitted:last!=null,more:{tool:'body_status',arguments:{detail:true}},note:'只省略回执内的重复近期明细；本次事件、体验、计时与异常标记保留，历史记录未删除。'}
 return value
}
