// Read-only model response projections. They never mutate stored facts or UI data.
export function projectClockStatus(status,detail=false){
 if(typeof detail!=='boolean')throw Error('invalid_detail_flag')
 const value=structuredClone(status);if(detail)return value
 const brief=e=>e?Object.fromEntries(['id','at','category','name','amount','mealId'].filter(k=>e[k]!==undefined).map(k=>[k,e[k]])):e
 const recent=value.recent??[];value.recent=recent.slice(0,3).map(brief)
 if(value.mealProgress)value.mealProgress.lastIntake=brief(value.mealProgress.lastIntake)
 value.responseDetail={mode:'summary',recentWindowRecords:recent.length,recentReturned:value.recent.length,recentOmitted:Math.max(0,recent.length-value.recent.length),more:{tool:'body_status',arguments:{detail:true}},note:'摘要省略明细，不删除记录；完整模式的recent仍为最近20条窗口。'}
 return value
}
export function projectTodaySummary(summary,detail=false){
 const value=structuredClone(summary);if(detail)return value
 value.groups=value.groups.map(({items,foods,...group})=>({...group,foods:(foods??[]).slice(0,5),foodsOmitted:Math.max(0,(foods??[]).length-5)}))
 return value
}
