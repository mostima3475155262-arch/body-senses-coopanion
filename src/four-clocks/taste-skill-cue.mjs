// A cue to read an agent skill, not a taste model or a food lookup service.
export const TASTE_SKILL_NAME='taste-after-first-bite'
export const TASTE_QUICK_GUIDE='这一口已记下。可以留意入口的温度和味道、咬下时的声音、咀嚼中口感的变化，或咽下后的余味和嘴里留下的感觉。喝东西也可以只留意一口滑过喉咙的感觉。按当下情形体会，不必逐项说。好吃可以只是好吃，不必改变或记录心情。不了解时再按需查找，常识不证明这一份的细节，不编造。后续几口无需重读。'
export const TASTE_GUIDE_SPEC={name:'body_taste_guide',description:'成功进食后按eventId读取味觉技能。默认返回简短指导；第一口回执已附同一简版，无需另调。仅需要完整规则时传full=true，不必每口重读。',parameters:{type:'object',additionalProperties:false,required:['eventId'],properties:{eventId:{type:'string',minLength:1},full:{type:'boolean',description:'明确需要完整技能文本时才设置true。'}}}}
export function tasteSkillCue({result,before,standaloneCompletion=false}){
  const event=result?.event
  if(!event||result.duplicate||!before)return null
  if(before.events.some(e=>e.id===event.id))return null
  if(event.mealId){
    const meal=before.meals.find(m=>m.id===event.mealId)
    if(!meal&&!standaloneCompletion||meal&&meal.intakeIds.length!==0)return null
  }
  return {type:'first-bite-skill-cue',skill:TASTE_SKILL_NAME,eventId:event.id,mealId:event.mealId??null,
    next:{tool:TASTE_GUIDE_SPEC.name,arguments:{eventId:event.id}},
    guidance:TASTE_QUICK_GUIDE,guideReadRequired:false,
    message:'第一口已附味觉技能简版，可直接体会，无需再调工具。后续几口延续体验；需要完整技能时才主动读取。',
    automaticLookup:false}
}
