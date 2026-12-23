import {createHash} from 'node:crypto'
const idOf=d=>d.message?.callId??d.message?.toolCallId??d.callId??d.toolCallId??d.id
const label=/^[\p{L}\p{N}·、（）() \-]{1,48}$/u
const textOf=d=>{
 const content=d.message?.content??d.content??d.result
 if(typeof content==='string')return content
 if(Array.isArray(content)&&content.length===1&&content[0]?.type==='text')return content[0].text
}
// Deliberately narrow. The island's legacy string tail does not expose a stable server event id.
export function islandReceipt(world,text,eventId,at,actor){
 if(!world||world.do!=='act'||typeof text!=='string'||text.length>4096)return
 if(Object.keys(world).some(k=>!['do','spot','what'].includes(k))||typeof world.spot!=='string'||!world.spot)return
 // Parse from the end. Currency conversion can occupy its own line inside the quote.
 const lines=text.trim().split(/\r?\n/)
 if(lines.length!==3&&lines.length!==4)return
 const tailLine=lines.pop(),status=lines.pop()
 if(!/^办成了。(?:（这是岛上刚回你的原话。[^（）]*）)?$/u.test(status)||!tailLine.startsWith('回执 '))return
 let tail
 try{tail=JSON.parse(tailLine.slice(3))}catch{return}
 if(tail?.ok!==true||tail.code!=='OK'||typeof actor!=='string'||!actor.trim()||tail.who!==actor)return
 if(lines.length===2){
  if(!/^从饭票换了\s*\d+\s*鲸币（[¥￥]\d+(?:\.\d+)?）。(?:写了口味会告诉你合不合。)?」$/u.test(lines[1]))return
  lines[0]+='」'
 }
 const m=/^岛上回你的：「在(?:「([^」]+)」|『([^』]+)』)(吃|喝)([^：。]+)：([^。]+)。(?:鲸币收到\s*\d+\s*枚。)?(?:写了口味会告诉你合不合。)?」$/u.exec(lines[0])
 if(!m)return
 const [,inner,outer,verb,name,description]=m,shop=inner??outer
 if(!label.test(shop)||!label.test(name)||world.what!==verb+name)return
 // A menu, a purchase, a prepared cup or a planned stop is not consumption.
 if(/计划|失败|售罄|排队|卖完|别人|赠送|朋友|给|准备|点单|打包|代办|取消|退款|请客|道具|其他鱼|他人|背包/.test(name))return
 const facts={}
 if(verb==='吃'&&description==='现烤的，还热着'){facts.temperature='还热着';facts.cooking='现烤'}
 else if(!/^(?:你)?(?:已|已经)?(?:吃下|喝下|吃完|喝完|食用成功|饮用成功)(?:了)?$/u.test(description))return
 else if((verb==='吃'&&/喝|饮用/.test(description))||(verb==='喝'&&/吃|食用/.test(description)))return
 // Do not inject arbitrary shop text into the system prompt.
 return {key:'fishbowl',eventId,name,kind:verb==='吃'?'eat':'drink',shop,actor,
   evidence:verb+name+'：'+description+'。',at,clock:'observed',facts}
}
// Trusted connectors must map authenticated final receipts to this local schema.
// No generic browser text, plan descriptions, or sender-supplied target session.
export function settled(key,ownerId,data){
 if(!data||data.ownerId!==ownerId||data.actor!=='self'||data.ok!==true||data.phase!=='consumed'||
    !['eat','drink'].includes(data.kind)||typeof data.id!=='string'||!data.id)return
 const {name,kind,shop,at,facts={},amount}=data
 return {key,eventId:'server:'+data.id,name,kind,shop,at,facts,clock:'server',
   evidence:kind==='eat'?'本人食用已确认':'本人饮用已确认',...(amount?{amount}:{})}
}
export function createBridge({ownerId,revision,inbox,receiver,now,mainSession,otherSessions=[],connectors=[],actor}){
 const pending=new Map()
 const tools=new Map([['fishbowl_isle_act','fishbowl']])
 for(const {tool,key} of connectors){
  if(typeof tool==='string'&&tool&&!tools.has(tool)&&key!=='fishbowl')tools.set(tool,key)
 }
 function permitted(sid,key){
  return sid===mainSession()||otherSessions.some(s=>s.ownerId===ownerId&&s.id===sid&&s.source===key)
 }
 async function listen(session,event){
  const sid=session?.id,d=event?.data
  if(typeof sid!=='string'||!sid||!d||!['tool/call','tool/result'].includes(event.type))return
  const cid=idOf(d)
  if(typeof cid!=='string'||!cid)return
  const pair=JSON.stringify([sid,cid])
  if(event.type==='tool/call'){
   const key=tools.get(d.name??d.toolName)
   if(!key||!inbox.enabled(key)||!permitted(sid,key))return
   const rev=revision()
   if(!Number.isSafeInteger(rev))return
   if(pending.size>=256)pending.delete(pending.keys().next().value)
   let args=d.args??d.arguments??d.input??d.params
   if(typeof args==='string'&&key==='fishbowl'){
    if(args.length>4096)return
    try{args=JSON.parse(args)}catch{return}
   }
   pending.set(pair,{key,rev,sourceRevision:inbox.sourceRevision?.(),world:key==='fishbowl'?structuredClone(args?.world):undefined,start:performance.now()})
   return
  }
  const call=pending.get(pair)
  pending.delete(pair)
  if(!call||d.isError||d.message?.isError||call.rev!==revision()||call.sourceRevision!==inbox.sourceRevision?.()||!permitted(sid,call.key)||
      performance.now()-call.start>120000||!inbox.enabled(call.key))return
  const text=textOf(d)
  if(typeof text!=='string'||text.length>8192)return
  let receipt
  if(call.key==='fishbowl'){
   const ref='call:'+createHash('sha256').update(pair).digest('hex')
   receipt=islandReceipt(call.world,text,ref,now(),actor??inbox.islandActor?.())
  }else{
   let data
   try{data=JSON.parse(text)}catch{return}
   receipt=settled(call.key,ownerId,data)
  }
  if(receipt)return inbox.accept(receipt,call.rev,receiver,call.sourceRevision)
 }
 // Connector-only callback. The producer must authenticate its own account and
 // preserve the binding revision captured before dispatching the external action.
 async function finalized(key,rev,data){
  if(!Number.isSafeInteger(rev)||rev!==revision()||!inbox.enabled(key))return
  const receipt=settled(key,ownerId,data)
  if(receipt)return inbox.accept(receipt,rev,receiver)
 }
 return {listen,finalized}
}
