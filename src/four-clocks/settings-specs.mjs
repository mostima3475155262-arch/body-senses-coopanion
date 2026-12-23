const schema=(properties,required=[])=>({type:'object',additionalProperties:false,properties,required})
export const SETTINGS_SPECS=[
  {name:'body_settings_read',description:'读取四条计时的提醒设置与生活环境。',parameters:schema({})},
  {name:'body_environment_read',description:'读取目前可以调整的生活环境。',parameters:schema({})},
  {name:'body_settings_update',description:'修改提醒设置；expectedRevision 必须来自最近一次读取。不会改变吃喝事实或权限。',parameters:schema({expectedRevision:{type:'integer',minimum:0},patch:schema({zone:{type:'string'},mealTimes:schema({breakfast:{type:'string'},lunch:{type:'string'},dinner:{type:'string'}}),overdueAfterHours:{type:'number',exclusiveMinimum:0},waterOverdueAfterHours:{type:'number',exclusiveMinimum:0},repeatAfterMinutes:{type:'number',exclusiveMinimum:0},environment:{type:'string',maxLength:8000}})},['expectedRevision','patch'])},
  {name:'body_environment_update',description:'修改生活环境文字，下轮生效；这不会改变事实记录或操作权限。',parameters:schema({expectedRevision:{type:'integer',minimum:0},environment:{type:'string',maxLength:8000}},['expectedRevision','environment'])},
]
