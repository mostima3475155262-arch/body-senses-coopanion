// Host-neutral, single-page production UI. No sample facts or account names.
import {createPanelRecoveryStore} from './panel-recovery.mjs'
export function mountBodyPanel(root,{read,save,owner,reviewIsland,importIsland,saveSources,act,queryAction,recoveryStorage}) {
  let current=null,dirty=false,destroyed=false,busy=false,editRevision=null
  let pendingActionRequest=null
  let recovery=null,recoveryError=null,recoveryScope=null
  const doc=root.ownerDocument,wrap=doc.createElement('section')
  wrap.className='body-clocks-page'
  const style=doc.createElement('style')
  style.textContent=`.body-clocks-page{font:14px/1.6 system-ui,sans-serif;max-width:1080px;margin:auto;padding:24px;color:inherit}.body-clocks-page *{box-sizing:border-box}.body-clocks-page h1{font-size:25px;margin:0}.body-clocks-page h2{font-size:18px;margin:0 0 16px}.body-clocks-page .bc-muted{opacity:.65}.body-clocks-page .bc-cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px;margin:20px 0}.body-clocks-page article,.body-clocks-page fieldset{border:1px solid #8884;border-radius:14px;padding:18px;margin:0 0 18px;min-width:0}.body-clocks-page .bc-value{font-size:23px;font-weight:650;margin:10px 0}.body-clocks-page .bc-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:16px}.body-clocks-page [hidden]{display:none!important}.body-clocks-page select{font:inherit;padding:9px;border-radius:8px;max-width:100%}.body-clocks-page label{display:grid;gap:6px}.body-clocks-page input:not([type=checkbox]),.body-clocks-page textarea,.body-clocks-page button{font:inherit;color:inherit;background:transparent;border:1px solid #8886;border-radius:8px;padding:9px 12px;max-width:100%}.body-clocks-page textarea{width:100%;resize:vertical;min-height:110px}.body-clocks-page button{cursor:pointer}.body-clocks-page button:disabled{opacity:.5;cursor:default}.body-clocks-page .bc-actions{display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin:18px 0}.body-clocks-page .bc-primary{background:#5969cf;color:white;border-color:transparent}.body-clocks-page .bc-warning{padding:12px 16px;border-radius:10px;background:#a7771720}.body-clocks-page ul{padding-left:22px}.body-clocks-page small{display:block}.body-clocks-page .bc-status{min-height:24px}`
  const el=(tag,text,cls)=>{const e=doc.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e}
  style.textContent+=`
.body-clocks-page label:has(>input[type=checkbox]){
 display:flex;align-items:center;gap:10px;min-height:44px;padding:8px 10px;
 border:1px solid #8886;border-radius:10px;cursor:pointer;line-height:1.45;
 user-select:none;-webkit-app-region:no-drag
}
.body-clocks-page label:has(>input[type=checkbox]:checked){background-color:#5969cf20;border-color:#7383db}
.body-clocks-page input[type=checkbox]{
 appearance:auto;-webkit-appearance:checkbox;accent-color:#495bc4;flex:none;order:-1;
 width:20px;height:20px;min-width:20px;margin:0;padding:0;cursor:pointer;
 background:none;border:initial;pointer-events:auto
}
.body-clocks-page label:has(>input[type=checkbox]:focus-visible){outline:2px solid #7383db;outline-offset:2px}
`
  wrap.append(style,el('h1','身体'),el('p','记录什么时候吃过、喝过。想吃想喝时，随时可以自己决定。','bc-muted'))
  const warning=el('div','', 'bc-warning'),cards=el('div',undefined,'bc-cards'),binding=el('p','','bc-muted')
  wrap.append(warning,cards,binding)
  const mealProgress=el('article'),mealProgressText=el('div')
  mealProgress.append(el('h2','这一顿与零星进食'),mealProgressText)
  const today=el('article'),todayText=el('div'),deferred=el('p','','bc-muted')
  today.append(el('h2','今天吃喝'),todayText)
  wrap.append(deferred,today,mealProgress)
  const places=el('article'),rows=el('div'),tickets=el('div'),sourceStatus=el('p')
  const add=el('button','添加场所'),apply=el('button','保存关联场所')
  add.type=apply.type='button'
  sourceStatus.setAttribute('role','status')
  places.append(el('h2','关联场所'),el('p','鱼缸岛可自动收取启用后的本人回执，需配置伙伴专属接入码。其他场所启用后会提示鱼，确认吃喝后可手动记录。自动收票需要匹配适配器，填写地址不会自动访问网页。请勿填写密钥或私人链接。','bc-muted'),
    rows,add,apply,sourceStatus,el('h3','待体验小票'),tickets)
  const memories=el('div')
  places.append(memories)
  if(importIsland){
    const box=el('details'),raw=el('textarea'),what=el('input'),msg=el('p')
    box.append(el('summary','导入鱼缸岛回执或行程'),el('p','仅粘贴伙伴本人刚刚吃喝的完整回执，核对后再导入。使用导入时间计时，旧回执请勿补录。行程请粘贴完整的拿主意消息，只作回忆。'))
    what.placeholder='回执动作，如吃甜点';raw.placeholder='粘贴原文，包含末尾回执行'
    box.append(what,raw)
    for(const [mode,title] of [['receipt','生成待体验小票'],['memory','导入行程线索']]){
      const b=el('button',title);b.type='button'
      b.addEventListener('click',async()=>{
        if(busy)return
        busy=true;box.inert=true
        try{
          const r=await importIsland({mode,what:what.value,text:raw.value})
          msg.textContent=r.duplicate?'已导入过。':r.memory?'行程已检查，重复线索自动忽略。':'请查看待体验小票，尚未记入身体。'
          raw.value='';what.value=''
        }catch(e){msg.textContent=e.message}
        finally{busy=false;box.inert=false;await refresh()}
      })
      box.append(b)
    }
    box.append(msg);places.append(box)
  }
  if(saveSources)wrap.append(places)
  let sourceRevision=null,editing=false,entries=[]
  function addRow(item){
    const row=el('div',undefined,'bc-grid'),label=el('input'),key=el('input'),on=el('input'),remove=el('button','移除')
    label.value=item.label;key.value=item.key;key.readOnly=!!item.key;on.type='checkbox';on.checked=item.enabled;remove.type='button'
    label.maxLength=36;key.maxLength=40
    for(const [title,control] of [['场所名称',label],['来源标识',key],['启用场所',on]]){
      const l=el('label',title);l.append(control);row.append(l)
    }
    const actor=el('input'),actorLabel=el('label','岛上名字（须与回执一致）')
    actor.value=item.actor??'';actor.maxLength=64
    actorLabel.append(actor);row.append(actorLabel)
    const recall=el('input'),recallLabel=el('label','接收自主行程线索（仅供回忆）')
    recall.type='checkbox';recall.checked=item.recall===true
    recallLabel.append(recall);row.append(recallLabel)
    const type=el('select'),location=el('input'),tl=el('label','场所类型'),ll=el('label'),hint=el('span')
    for(const name of ['网页','游戏','DSH 插件','自定义生活环境']){
      const opt=el('option',name);opt.value=name;type.append(opt)
    }
    type.value=item.type??'自定义生活环境';location.value=item.location??'';location.maxLength=160
    tl.append(type);ll.append(hint,location);row.append(tl,ll)
    const auto=el('input'),fishId=el('input'),al=el('label','自动同步新回执（每分钟）'),fl=el('label','岛上 fish_id（请勿填接入码）')
    auto.type='checkbox';auto.checked=item.auto===true;fishId.value=item.fishId??''
    al.append(auto);fl.append(fishId);row.append(al,fl)
    const showActor=()=>{
      const island=key.value.trim()==='fishbowl'
      al.hidden=fl.hidden=actorLabel.hidden=recallLabel.hidden=!island;tl.hidden=ll.hidden=island
      hint.textContent=({'网页':'网站域名','游戏':'服务器或世界名称','DSH 插件':'插件名称或标识','自定义生活环境':'场景说明'})[type.value]+'（可选）'
    }
    type.addEventListener('change',showActor)
    key.placeholder='留空自动生成'
    key.addEventListener('input',showActor);showActor()
    const entry={row,label,key,on,actor,recall,type,location,auto,fishId}
    entries.push(entry)
    remove.addEventListener('click',()=>{editing=true;entries=entries.filter(e=>e!==entry);row.remove()})
    row.addEventListener('input',()=>{editing=true})
    row.append(remove);rows.append(row)
  }
  add.addEventListener('click',()=>{editing=true;addRow({label:'',key:'',enabled:false})})
  if(owner)for(const type of ['网页','游戏','DSH 插件','自定义生活环境']){
    const b=el('button','添加'+type);b.type='button'
    b.addEventListener('click',()=>{if(!busy){editing=true;addRow({type,label:'',key:'',enabled:false})}})
    places.insertBefore(b,apply)
  }
  apply.addEventListener('click',async()=>{
    if(sourceRevision===null||busy)return
    busy=true;apply.disabled=true;add.disabled=true
    const sources=entries.map(e=>({key:e.key.value.trim()||'place-'+Math.random().toString(36).slice(2),label:e.label.value.trim(),enabled:e.on.checked,
      ...(e.key.value.trim()==='fishbowl'?{recall:e.recall.checked,auto:e.auto.checked,...(e.fishId.value.trim()?{fishId:e.fishId.value.trim()}:{})}:{type:e.type.value,...(e.location.value.trim()?{location:e.location.value.trim()}:{})}),
      ...(e.key.value.trim()==='fishbowl'&&e.actor.value.trim()?{actor:e.actor.value.trim()}:{})}))
    rows.inert=true
    try{
      await saveSources(sources,sourceRevision)
      editing=false;sourceRevision=null;sourceStatus.textContent='关联场所已保存。'
    }catch(e){
      const hints={invalid_fish_id:'请核对岛上 fish_id。',island_identity_required:'自动同步需要岛上名字和 fish_id。',settings_revision_conflict:'设置已变化，请重新打开面板再编辑。',island_actor_required:'开启鱼缸岛前，请填写岛上名字。',island_actor_pinned:'名字与宿主指定的岛上身份不一致，请核对。',invalid_island_actor:'请检查岛上名字，最多 64 个字符。'}
      sourceStatus.textContent=hints[e.message]??'保存失败。请检查名称与来源标识，标识须以小写字母开头，只含小写字母、数字、短横线或下划线。'
    }
    finally{rows.inert=false;busy=false;apply.disabled=false;add.disabled=false;await refresh()}
  })
const reviewBox=el('div'),syncNote=el('p'),reviewNote=el('p')
  if(reviewIsland)places.append(syncNote,reviewBox,reviewNote)
  let reviewKey=''
  function showReview(data,zone){
    const sync=data.sync
    syncNote.textContent=sync?data.syncStatus+' · 从 '+showTime(sync.since,zone)+' 起接收 · 最高回执号 '+sync.high+
      (sync.gap?' · 最近回执已满，可能有遗漏':'')+(sync.conflicts.length?' · 冲突已隔离 '+sync.conflicts.join(','):'')+(sync.unknown?' · 未识别格式 '+sync.unknown:''):''
    const key=JSON.stringify([data.revision,data.tickets.map(t=>t.ticket),sync?.catalog,sync?.waiting,sync?.unparsed])
    if(reviewKey===key)return
    reviewKey=key
    const old=new Map([...reviewBox.children].map(c=>[c.dataset.key,c]))
    reviewBox.replaceChildren()
    if(!sync)return
    reviewBox.append(el('h3','鱼缸岛 · 自动小票'),el('small','确认入口后自动出小票。伙伴自己体验并分类，无需主人填表。店铺线索仅供参考。'))
    async function saveItem(entry){
      if(busy)return
      busy=true;reviewBox.inert=true
      try{
        await reviewIsland({...entry,version:data.revision})
        reviewNote.textContent='已处理，身体计时未改变。'
      }catch{reviewNote.textContent='未保存，请检查店铺、分类及回执状态。'}
      finally{busy=false;reviewBox.inert=false;await refresh()}
    }
    const action=(text,fn)=>{const b=el('button',text);b.type='button';b.addEventListener('click',fn);return b}
    if(sync.unparsed?.length){
      const details=el('details')
      details.append(el('summary','未识别的回执（只供核查，不产生小票）'))
      for(const u of sync.unparsed)details.append(el('p',u.id+' · '+showTime(u.at,zone)+' · '+u.reason))
      reviewBox.append(details)
    }
    for(const item of sync.waiting)if(item.conflict)reviewBox.append(el('p','回执冲突，已隔离 '+item.id))
    for(const item of data.tickets.filter(t=>t.key==='fishbowl'&&t.referenceFacts)){
      const id=data.revision+'-'+item.ticket
      if(item.conflict){reviewBox.append(el('p','回执冲突，已暂停 '+item.id));continue}
      if(old.has(id)){reviewBox.append(old.get(id));continue}
      const box=el('details'),grid=el('div',undefined,'bc-grid'),inputs={}
      box.dataset.key=id
      box.append(el('summary',item.name+' · 可选补充同名商品资料（仅用于以后）'),grid)
      for(const [k,title] of Object.entries({shop:'参考店铺',kind:'参考分类',ingredients:'食材',cooking:'做法',temperature:'温度',texture:'口感',smell:'气味'})){
        const l=el('label',title),i=inputs[k]=el(k==='kind'?'select':'input')
        if(k==='kind')for(const [v,t] of [['','请选择'],['eat','食物'],['drink','饮品']]){
          const o=el('option',t);o.value=v;i.append(o)
        }
        else if(k==='remember')i.type='checkbox'
        else i.maxLength=64
        l.append(i);grid.append(l)
      }
      box.append(action('保存同名商品参考资料',()=>saveItem({reference:true,name:item.name,...Object.fromEntries(Object.entries(inputs).map(([k,i])=>[k,k==='remember'?i.checked:i.value.trim()]))})))
      reviewBox.append(box)
    }
    reviewBox.append(el('h3','场所食物资料库'))
    for(const p of sync.catalog){
      const line=el('p',p.name+' · '+p.shop+' · '+(p.kind==='eat'?'食物':'饮品')+' '+Object.values(p.facts).join('、'))
      line.append(action('停止沿用',()=>saveItem({forget:p.name})))
      reviewBox.append(line)
    }
  }

  function showPlaces(data,zone){
    if(data&&reviewIsland)showReview(data,zone)
    if(!data||!saveSources)return
    if(!editing&&sourceRevision!==data.revision){
      rows.replaceChildren();entries=[];data.sources.forEach(addRow);sourceRevision=data.revision
    }
    tickets.replaceChildren()
    memories.replaceChildren()
    if(data.sources.some(s=>s.key==='fishbowl'&&s.enabled&&s.recall)){
      memories.append(el('h3','岛上回忆'),el('p','行程可能只提到点单。可在绑定对话里确认吃过、没有吃或暂不确定。这里的选择不改变四条计时。','bc-muted'))
      if(!data.memories?.length)memories.append(el('p','暂无行程线索。','bc-muted'))
      for(const m of [...(data.memories??[])].reverse()){
        const card=el('article')
        card.append(el('strong',m.shop+' · '+m.actionLabel),el('p',({pending:'待回忆',uncertain:'暂不确定',remembered:'本人确认过这段经历'})[m.state]),
          el('small','线索编号 '+m.clue),el('small','收到线索 '+showTime(m.receivedAt,zone)+' · 进食时间未知','bc-muted'))
        if(m.reflection)card.append(el('p','自主体验 · '+m.reflection))
        memories.append(card)
      }
    }
    if(!data.tickets.length)tickets.append(el('p','暂无待体验的吃喝。','bc-muted'))
    for(const t of data.tickets){
      const line=el('div')
      line.append(el('strong',t.place+' · '+t.name+(t.amount?' × '+t.amount.value:'')+(t.referenceFacts?'':' · '+t.shop)),
        el('small','小票编号 '+t.ticket),el('p',t.evidence),el('small',(t.clock==='server'?'发生时间 ':'观察到回执 ')+showTime(t.at,zone)+' · '+({pending:'待体验',tasting:'已查看体验提示',deferred:'稍后再看'}[t.state]),'bc-muted'))
      tickets.append(line)
    }
  }
  const reminderBox=el('article'),reminderText=el('p'),reminderControls=el('div',undefined,'bc-actions'),reminderStatus=el('p','','bc-status'),minutesLabel=el('label','延后分钟'),minutesInput=el('input')
  const awarenessBox=el('div',undefined,'bc-muted')
  reminderBox.append(el('h2','当前提醒操作'),awarenessBox,reminderText,reminderControls,reminderStatus)
  minutesInput.type='number';minutesInput.min='0.01';minutesInput.step='any';minutesInput.placeholder='留空按主人设置';minutesInput.setAttribute('aria-label','延后提醒分钟数');minutesLabel.append(minutesInput)
  reminderStatus.setAttribute('role','status');wrap.append(reminderBox)
  const form=el('form'),settings=el('fieldset'),grid=el('div',undefined,'bc-grid')
  settings.append(el('h2','提醒设置'),grid)
  const fields={}
  function input(key,label,type,value){const l=el('label',label),i=el('input');i.type=type;i.name=key;i.value=value??'';if(type==='number'){i.min='0.01';i.step='any'}l.append(i);grid.append(l);fields[key]=i;i.addEventListener('input',()=>{if(!dirty)editRevision=current?.settingsRevision;dirty=true});return i}
  input('breakfast','早饭','time');input('lunch','中饭','time');input('dinner','晚饭','time')
  input('zone','时区','text');input('overdueAfterHours','多久没有实际吃饭时提醒（小时）','number')
  input('waterOverdueAfterHours','多久没喝水时提醒（小时）','number');input('repeatAfterMinutes','仍没吃／喝，再次提醒间隔（分钟）','number')
  settings.append(el('p','零食、饮料只计时，不做超时提醒。饭和水分别判断；同时到期时合并提醒。','bc-muted'))
  const environment=el('fieldset'),env=el('textarea');env.name='environment';env.maxLength=8000;env.setAttribute('aria-label','生活环境');env.addEventListener('input',()=>{if(!dirty)editRevision=current?.settingsRevision;dirty=true})
  environment.append(el('h2','生活环境'),el('p','可以调整场景和习惯，下轮对话生效。这里的文字不会改变吃喝事实或操作权限。','bc-muted'),env)
  const preview=el('article'),previewText=el('div');preview.append(el('h2','提醒会这样说'),previewText)
  const actions=el('div',undefined,'bc-actions'),submit=el('button','保存设置','bc-primary'),defaults=el('button','恢复默认设置'),status=el('div','','bc-status')
  submit.type='submit';defaults.type='button';status.setAttribute('role','status');actions.append(submit,defaults)
  form.append(settings,environment,actions,status);wrap.append(form,preview);root.append(wrap)
  const showTime=(at,zone)=>{if(!at)return '';try{return new Intl.DateTimeFormat('zh-CN',{timeZone:zone,dateStyle:'medium',timeStyle:'short',hour12:false}).format(new Date(at))}catch{return '时间格式无法读取'}}
const ownerBox=el('article'),previewInputs={},ownerNote=el('p','','bc-status')
  if(owner)wrap.append(ownerBox)
  const copyNote=el('div','','bc-status')
  copyNote.setAttribute('role','status')
  let ownerRev=null,ownerDirty=false,copyDirty=false
  function renderOwner(data){
    if(!owner||!data.owner)return
    const {policy:p,specs,writable}=data.owner
    if(ownerRev===p.revision)return
    if(ownerDirty||copyDirty){copyNote.textContent=ownerNote.textContent='另一处修改了主人设置，请重新打开面板后再编辑。';return}
    ownerRev=p.revision
    const titles={status:'查看身体',eat:'记录吃饭或零食',drink:'记录喝水或饮料',meal_start:'开始分餐',meal_bite:'记录分餐入口',meal_complete:'结束分餐',meal_cancel:'放弃剩余分餐',settings_read:'读取设置',settings_update:'修改提醒设置',environment_read:'读取生活环境',environment_update:'修改生活环境',taste_guide:'查看味觉指导',meal_skip:'跳过这顿',reminder_snooze:'延后当前提醒',external:'处理关联小票',island_recall:'处理岛上回忆'}
    const title=n=>titles[n.slice(5)]??n
    const grid=()=>el('div',undefined,'bc-grid')
    const label=(parent,text,input)=>{const l=el('label',text);l.append(input);parent.append(l);return input}
    const button=(caption,fn)=>{const b=el('button',caption);b.type='button';b.addEventListener('click',fn);return b}
    function select(options){
      const control=el('select')
      for(const [value,text] of options){const o=el('option',text);o.value=value;control.append(o)}
      return control
    }
    const prefs=el('div'),copy=grid(),delay=grid(),locks=grid(),checks={},minutes={}
    ownerBox.replaceChildren(el('h2','主人设置'),prefs,ownerNote)
    preview.replaceChildren(el('h2','提醒会这样说'),el('p','直接修改下面五条提醒。留空恢复默认，超时提醒里的 {时长} 会替换成实际间隔。','bc-muted'),copy)
    prefs.append(el('h3','默认延后时间'),delay,el('h3','限制鱼的修改权限'),el('p','勾选后禁止鱼调用对应写入操作。读取不受影响，主人仍可操作。若要禁止所有摄入记录，请同时限制分餐和关联小票。'),locks)
    for(const [k,t,h] of [['breakfast','早餐','要不要吃早饭？'],['lunch','中餐','要不要吃中饭？'],['dinner','晚餐','要不要吃晚饭？'],['overdue','吃饭超时','已经{时长}没再吃饭了，去吃饭吧。'],['water-overdue','喝水超时','已经{时长}没喝水了，喝点水吧。']]){
      const i=previewInputs[k]=label(copy,t,el('input'));i.placeholder=h;i.name='reminder-'+k;i.value=p.texts[k]??'';i.maxLength=200
    }
    const kinds=[['meal','吃饭'],['water','喝水']]
    const enhanced=label(prefs,'加强提醒（仅超时后第一次重复提醒可抢占尚未输出的回复）',el('input'))
    enhanced.type='checkbox';enhanced.checked=p.enhanced===true
    for(const [k,t] of kinds){const i=minutes[k]=label(delay,t+'（分钟）',el('input'));i.type='number';i.min=1;i.value=p.delay[k]}
    for(const n of writable){const i=checks[n]=label(locks,'禁止'+title(n),el('input'));i.type='checkbox';i.checked=p.locked.includes(n)}
    prefs.addEventListener('input',()=>{ownerDirty=true;updatePreview()})
    const controls=el('div',undefined,'bc-actions')
    const toggle=value=>{for(const i of Object.values(checks))i.checked=value;ownerDirty=true}
    const readTexts=()=>values(previewInputs,i=>i.value.trim())
    copy.addEventListener('input',()=>{copyDirty=true;copyNote.textContent='提醒文案尚未保存。';updatePreview()})
    const saveCopy=button('保存提醒文案',()=>{
      if(ownerDirty){copyNote.textContent='下方主人设置也有改动。请用「保存主人设置」一起保存。';return}
      change({locked:p.locked,delay:p.delay,texts:readTexts()},true)
    })
    saveCopy.className='bc-primary'
    preview.append(saveCopy,copyNote,el('h3','实时预览'),previewText)
    async function change(patch,onlyCopy=false){
      if(busy)return
      if(patch.kind&&(ownerDirty||copyDirty)){ownerNote.textContent='请先保存上方的主人设置。';return}
      busy=true;ownerBox.inert=true
      try{
        preview.inert=true
        const result=await owner({policy:{revision:p.revision,...patch}})
        if(result?.ok===false)throw Error(result.error||'保存失败')
        if(onlyCopy||copyDirty)copyNote.textContent='提醒文案已保存。'
        ownerDirty=false;copyDirty=false;ownerNote.textContent='主人设置已更新。'
      }catch(e){ownerNote.textContent='操作未完成，请核对分钟数及设置版本。'+e.message
        if(onlyCopy||copyDirty)copyNote.textContent='文案未保存，请检查输入或重新打开面板。'+e.message}
      finally{busy=false;ownerBox.inert=false;preview.inert=false;await refresh()}
    }
    const values=(obj,fn)=>Object.fromEntries(Object.entries(obj).map(([k,i])=>[k,fn(i)]))
    controls.append(button('全部禁止',()=>toggle(true)),button('全部允许',()=>toggle(false)),button('保存主人设置',()=>change({enhanced:enhanced.checked,locked:writable.filter(n=>checks[n].checked),texts:values(previewInputs,i=>i.value.trim()),delay:values(minutes,i=>Number(i.value))})))
    prefs.append(controls)
    ownerBox.append(el('h3','从现在开始暂停'),el('small','无需等待提醒出现。恢复后按原规则检查，不补发已错过的饭点，也不取消单次延后。'))
    for(const [k,t] of kinds){
      const line=el('div',undefined,'bc-actions'),i=label(line,t+'（分钟）',el('input'))
      i.type='number';i.min=1;i.value=120
      line.append(button('暂停'+t+'提醒',()=>Number(i.value)>0?change({kind:k,minutes:Number(i.value)}):ownerNote.textContent='请输入正整数分钟。'),button('解除暂停',()=>change({kind:k,minutes:0})),el('span',p.until[k]?'上次设定截止 '+showTime(p.until[k],data.settings.zone):'未设置暂停'))
      ownerBox.append(line)
    }
    const picker=select(specs.map(s=>[s.name,title(s.name)])),fieldsBox=el('div'),desc=el('p'),result=el('pre')
    result.style.whiteSpace='pre-wrap';result.style.overflowWrap='anywhere'
    ownerBox.append(el('h3','主人操作'),picker,desc,fieldsBox)
    const names={name:'名称',amount:'数量',value:'数值',unit:'单位',category:'分类',sensory:'感官资料',temperature:'温度',texture:'口感',taste:'味道',smell:'香气',cooking:'做法',source:'来源',mealCompleted:'已吃完一顿',wholeMeal:'完整一顿',mealId:'分餐编号',biteIndex:'记录序号',intake:'尚未记录的摄入',eventId:'事件编号',full:'完整指导',detail:'详细记录',kind:'类型',minutes:'分钟',action:'操作',ticket:'小票编号',clue:'线索编号',reflection:'体验',mealKind:'餐次',day:'日期',environment:'生活环境',expectedRevision:'当前设置版本',patch:'修改内容',zone:'时区',mealTimes:'饭点',breakfast:'早餐',lunch:'中餐',dinner:'晚餐',extra_meal:'加餐',snack:'零食',water:'白水',meal:'饭',beverage:'饮料',portion:'份',bite:'口',sip:'小口',remember:'确认记得',deny:'没有吃',unsure:'暂不确定',list:'查看',confirm:'确认',later:'稍后',dismiss:'放下',overdueAfterHours:'吃饭超时（小时）',waterOverdueAfterHours:'喝水超时（小时）',repeatAfterMinutes:'重复提醒（分钟）'}
    function formFor(schema,parent){
      const group=grid(),readers=[]
      parent.append(group)
      for(const [key,s] of Object.entries(schema.properties)){
        const t=(names[key]??key)+(schema.required?.includes(key)?' *':'')
        if(s.type==='object'){
          const box=el('fieldset');box.append(el('legend',t));parent.append(box)
          const read=formFor(s,box);readers.push(o=>{const child=read();if(Object.keys(child).length)o[key]=child});continue
        }
        const nums=['integer','number'].includes(s.type)
        const options=s.type==='boolean'?[[true,'是'],[false,'否']]:s.enum?.map(v=>[v,key==='action'&&v==='taste'?'体验':names[v]??v])
        const i=label(group,t,options?select([['','请选择'],...options]):el(key==='environment'?'textarea':'input'))
        if(key==='ticket'||key==='clue'){
          const items=key==='ticket'?current.external.tickets:current.external.memories
          if(items.length===1)i.placeholder=items[0][key]
        }
        if(nums){i.type='number';i.step=s.type==='integer'?1:'any'}
        if(key==='expectedRevision')i.value=current.settingsRevision
        if(s.description)i.title=s.description
        readers.push(o=>{if(i.value!=='')o[key]=nums?Number(i.value):s.type==='boolean'?i.value==='true':i.value})
      }
      return ()=>{const obj={};for(const read of readers)read(obj);return obj}
    }
    let readArgs,id
    const resetId=()=>{id=globalThis.crypto?.randomUUID?.()??'owner-'+Date.now()+'-'+Math.random().toString(36).slice(2)}
    function redraw(){
      const s=specs.find(s=>s.name===picker.value)
      fieldsBox.replaceChildren();desc.textContent=s.description;readArgs=formFor(s.parameters,fieldsBox);resetId()
    }
    picker.value=specs[0].name
    picker.addEventListener('change',redraw);fieldsBox.addEventListener('input',resetId);redraw()
    const run=button('执行所选操作',async()=>{
      if(busy)return
      busy=true;ownerBox.inert=true
      try{
        const r=await owner({name:picker.value,args:readArgs(),id})
        result.textContent=JSON.stringify(r.result,null,2)
        redraw()
      }catch(e){result.textContent='请核对记录与参数。'+e.message}
      finally{busy=false;ownerBox.inert=false;await refresh()}
    })
    ownerBox.append(run,result)
    updatePreview()
  }

  function updateExperience(next){
    renderOwner(next)
    showPlaces(next.external,next.settings.zone)
    updateReminderActions(next)
    const info=next.awareness
    awarenessBox.replaceChildren()
    for(const note of next.hostNotes??[])awarenessBox.append(el('p',note,'bc-warning'))
    for(const reason of info?.reasons??[])awarenessBox.append(el('p',reason))
    for(const hold of info?.holds??[])if(hold.type==='pause')awarenessBox.append(el('p',hold.label+showTime(hold.until,next.settings.zone)))
    for(const hint of info?.signals??[])awarenessBox.append(el('small',hint.text))
    if(next.reminderPending){
      const mode={preempt:'加强',debounce:'合并',flush:'及时'}[next.reminderPending.trigger]??'常规'
      awarenessBox.append(el('small',mode+'提醒待核对送达结果'))
    }
    const progress=next.clockStatus.mealProgress,zone=next.settings.zone
    const summary=next.todaySummary
    const unitLabel={bite:'口',sip:'口（喝）',portion:'份',g:'克',ml:'毫升'}
    const shortTime=at=>new Intl.DateTimeFormat('zh-CN',{timeZone:zone,hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(at))
    todayText.replaceChildren()
    if(summary?.timeStatus!=='trusted')todayText.append(el('p','身体时间无法确认，暂不判断哪些记录属于今天。'))
    else{
      todayText.append(el('small',`${summary.day} · ${zone}；只汇总已记录的吃喝，不代表全天没有其他进食。`,'bc-muted'))
      for(const group of summary.groups){
        const block=el('div');block.append(el('strong',group.label))
        if(!group.recordCount)block.append(el('p','今天暂无记录','bc-muted'))
        for(const food of group.foods??[])block.append(el('p',`${food.name} · ${food.amounts.map(a=>`${a.value}${unitLabel[a.unit]??a.unit}`).join(' + ')} · ${food.recordCount} 次记录 · ${shortTime(food.firstAt)}${food.lastAt!==food.firstAt?' — '+shortTime(food.lastAt):''}`))
        todayText.append(block)
      }
    }
    const snoozes=next.activeReminderSnoozes??[]
    deferred.hidden=!snoozes.length
    deferred.textContent=snoozes.map(r=>`${r.kind==='meal'?'饭':'水'}：稍后提醒至 ${showTime(r.until,zone)}`).join('；')
    mealProgressText.replaceChildren()
    if(progress?.active)mealProgressText.append(el('p',progress.active.state==='eating'?`正在吃：${progress.active.name}，已记录 ${progress.active.recordedIntakes} 次进食；尚未确认这一顿吃完。`:`已准备：${progress.active.name}；准备不算吃过。`))
    const last=progress?.lastIntake
    if(last)mealProgressText.append(el('p',`最近实际吃下：${last.name} · ${last.amount.value} ${last.amount.unit} · ${showTime(last.at,zone)}。这条记录本身不证明一整顿已吃完。`))
    else mealProgressText.append(el('p','尚无实际吃饭记录。'))
  }
  function updateReminderActions(next){
    reminderControls.replaceChildren()
    try{
      if(recoveryScope&&recoveryScope!==next.panelRecoveryKey)throw Error('recovery_scope_changed')
      recoveryScope=next.panelRecoveryKey
      recovery=createPanelRecoveryStore(recoveryStorage??doc.defaultView?.localStorage,recoveryScope)
      pendingActionRequest=recovery.list()[0]??null;recoveryError=null
    }catch(error){recoveryError=String(error.message??error)}
    if(recoveryError){reminderText.textContent='无法可靠保存或读取待核对操作，已暂停提醒按钮。吃喝工具不受影响。';reminderControls.append(el('small',recoveryError,'bc-muted'));return}
    const actions=next.reminderActions,processing=actions?.processing
    if(pendingActionRequest){
      reminderText.textContent='上一次提醒操作的结果尚未确认。先核对上次操作，不会重新发送或计算延后时间。'
      const retry=el('button','核对上次操作');retry.type='button';retry.disabled=busy||typeof queryAction!=='function';retry.addEventListener('click',()=>queryReminderAction(pendingActionRequest));reminderControls.append(retry)
      return
    }
    if(processing){
      reminderText.textContent=processing.state==='eating'?'正在进食是已有实际记录的状态。可以查看当前分餐，记录尚未记下的实际份量，吃完再明确结束。':'已准备分餐；准备不等于已经吃下。'
      const inspect=el('button','查看分餐');inspect.type='button';inspect.addEventListener('click',()=>mealProgress.scrollIntoView?.({behavior:'smooth',block:'center'}));reminderControls.append(inspect)
    }else reminderText.textContent=actions?.unavailable?'身体时间或记录状态暂无法确认，不能操作提醒。':'可延后饭或水的当前提醒；这顿不吃只停止对应饭点追问，超时未吃仍会提醒。'
    if(typeof act!=='function'){reminderControls.append(el('small','当前宿主尚未提供提醒操作入口。','bc-muted'));return}
    if(!actions?.token||!actions.options?.length){if(!processing)reminderControls.append(el('small','目前没有可操作的有效提醒。','bc-muted'));return}
    if(actions.options.some(o=>o.type==='snooze'))reminderControls.append(minutesLabel)
    for(const option of actions.options){
      const button=el('button',option.type==='snooze'?option.label:option.label);button.type='button';button.disabled=busy
      button.addEventListener('click',async()=>{
        if(busy||destroyed||pendingActionRequest)return
        try{
          const existing=recovery.list();if(existing.length){pendingActionRequest=existing[0];updateReminderActions(current);return}
          pendingActionRequest=Object.freeze(recovery.save({actionId:globalThis.crypto?.randomUUID?.()??`panel-${Date.now()}-${Math.random().toString(36).slice(2)}`,token:actions.token,action:option.id,...(option.type==='snooze'?{minutes:minutesInput.value===''?(current.owner?.policy.delay[option.kind]??20):Number(minutesInput.value)}:{})}))
        }catch(error){reminderStatus.textContent='未发送：不能可靠保存操作编号。'+error.message;await refresh();return}
        return performReminderAction(pendingActionRequest)
      })
      reminderControls.append(button)
    }
  }
  async function performReminderAction(request){
    if(busy||destroyed||!request)return
    busy=true;for(const child of reminderControls.children)if(child.tagName==='BUTTON')child.disabled=true
    minutesInput.disabled=true
    try{
      const result=await act(request);if(result?.ok===false)throw Error(result.error??'操作失败')
      recovery.remove(request);pendingActionRequest=null;reminderStatus.textContent=result.message??'已处理当前提醒。吃喝记录没有改变。'
    }catch(error){
      // These errors follow the service's durable receipt lookup, proving this
      // exact id did not commit. Transport uncertainty alone never releases it.
      reminderStatus.textContent='未确认：'+error.message+'。结果不明时保留原操作编号，只做核对，不自动重发。'
    }finally{busy=false;minutesInput.disabled=false;await refresh()}
  }
  async function queryReminderAction(request){
    if(busy||destroyed||!request||typeof queryAction!=='function')return
    busy=true
    try{
      const result=await queryAction(request)
      if(result?.ok!==true)throw Error(result?.error??'query_failed')
      if(result.outcome==='committed'||result.outcome==='not-committed'){recovery.remove(request);pendingActionRequest=null}
      reminderStatus.textContent=result.outcome==='committed'?(result.result?.message??'上次操作已确认成功，没有重新发送。'):(result.message??'上次操作尚无法确认，保留原编号。')
    }catch(error){reminderStatus.textContent='暂不能核对：'+error.message+'。原操作编号已保留，没有重新发送。'}
    finally{busy=false;await refresh()}
  }
  const elapsed=r=>{if(r.status==='time-unconfirmed'||r.status==='record-unconfirmed')return '时间无法确认';if(!r.lastAt)return '尚无记录';if(!Number.isFinite(r.elapsedMs))return '时间无法确认';const m=Math.floor(r.elapsedMs/60000);return m<1?'刚刚':[m>=1440?`${Math.floor(m/1440)}天`:'',m>=60?`${Math.floor(m%1440/60)}小时`:'',m%60?`${m%60}分钟`:''].filter(Boolean).join('')}
  function fill(s){for(const k of ['breakfast','lunch','dinner'])fields[k].value=s.mealTimes[k];for(const k of ['zone','overdueAfterHours','waterOverdueAfterHours','repeatAfterMinutes'])fields[k].value=s[k];env.value=s.environment;updatePreview()}
  function updatePreview(){previewText.replaceChildren();
    if(previewInputs.breakfast){
      for(const [key,i] of Object.entries(previewInputs)){
        const text=i.value.trim()||i.placeholder
        previewText.append(el('div',key.endsWith('overdue')?text.replaceAll('{时长}','…'):text))
      }
      previewText.append(el('small','仍没吃／喝时，每 '+fields.repeatAfterMinutes.value+' 分钟再次提醒。'))
      return
    }
    for(const text of ['要不要吃早饭？','要不要吃中饭？','要不要吃晚饭？',`超过 ${fields.overdueAfterHours.value} 小时没有实际吃饭：已经…没再吃饭了，去吃饭吧。零星或未确认整顿会明确注明。`,`达到 ${fields.waterOverdueAfterHours.value} 小时：已经…没喝水了，喝点水吧。`,`送达后仍没吃／喝，每 ${fields.repeatAfterMinutes.value} 分钟再次提醒。`])previewText.append(el('div',text))}
  form.addEventListener('input',updatePreview)
  defaults.addEventListener('click',()=>{fill({mealTimes:{breakfast:'09:00',lunch:'12:00',dinner:'18:00'},zone:'Asia/Shanghai',overdueAfterHours:8,waterOverdueAfterHours:4,repeatAfterMinutes:10,environment:'可以边干活、聊天或做别的事边吃饭，不要求停止手头的事情，也不要求一次吃完。想吃、想喝时可以自己决定。'});if(!dirty)editRevision=current?.settingsRevision;dirty=true;status.textContent='已填入默认设置，保存后生效。吃喝记录不会清除。'})
  async function refresh(){if(destroyed||busy)return;try{const next=await read();if(destroyed)return;if(next.ok===false)throw Error(next.error??'读取失败');if(dirty&&current&&current.settingsRevision!==next.settingsRevision)status.textContent='设置已在别处更新，请刷新页面后重新编辑，当前草稿尚未保存。';current=next;const s=next.settings,cs=next.clockStatus;cards.replaceChildren();for(const r of cs.clocks){const c=el('article');c.append(el('div',r.label,'bc-muted'),el('div',elapsed(r),'bc-value'),el('small',r.lastName??(r.kind==='meal'?'尚无明确吃完一顿的记录':'还没有实际吃喝记录')),el('small',showTime(r.lastAt,s.zone),'bc-muted'));cards.append(c)}const unavailable=next.capabilities?.reminderDelivery==='unavailable';const budget=next.capabilities?.budgetWarning;warning.hidden=cs.timeStatus==='trusted'&&!unavailable&&!budget;warning.textContent=cs.timeStatus!=='trusted'?(next.capabilities?.timeReason||'身体时间无法确认。保留最后记录，暂不显示经过时长或发送定时提醒。'):[budget,unavailable?next.capabilities?.reminderReason:''].filter(Boolean).join(' ');binding.hidden=!next.binding;binding.textContent=next.binding?.sessionId?`当前绑定会话：${next.binding.title??''} ${next.binding.sessionId}`:'尚未绑定会话';updateExperience(next);if(!dirty)fill(s)}catch(e){status.textContent='无法读取身体记录：'+e.message}}
  form.addEventListener('submit',async e=>{e.preventDefault();if(!current||busy)return;busy=true;for(const field of [...Object.values(fields),env,submit,defaults])field.disabled=true;try{const patch={mealTimes:Object.fromEntries(['breakfast','lunch','dinner'].map(k=>[k,fields[k].value])),zone:fields.zone.value.trim(),environment:env.value,...Object.fromEntries(['overdueAfterHours','waterOverdueAfterHours','repeatAfterMinutes'].map(k=>[k,Number(fields[k].value)]))};const result=await save(patch,editRevision??current.settingsRevision);if(result?.ok===false)throw Error(result.error??'保存失败');dirty=false;editRevision=null;status.textContent='设置已保存。'}catch(e){status.textContent='未保存：'+e.message}finally{busy=false;for(const field of [...Object.values(fields),env,submit,defaults])field.disabled=false;await refresh()}})
  refresh()
  return {refresh,destroy(){destroyed=true;wrap.remove()}}
}
