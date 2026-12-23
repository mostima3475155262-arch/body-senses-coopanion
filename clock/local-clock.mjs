// Explicit operator-authorized local clock assumption. It is not independent
// absolute-time or offline-interval evidence and never settles historical data.
import fs from 'node:fs'
import path from 'node:path'
import {createHash,randomUUID} from 'node:crypto'
import {ClockContinuity} from './clock-continuity.mjs'


export const LOCAL_CLOCK_POLICY='local-system-clock-assumption-v1'
const hash=value=>createHash('sha256').update(typeof value==='string'||Buffer.isBuffer(value)?value:JSON.stringify(value)).digest('hex')
const isHash=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value)
const validOwner=value=>typeof value==='string'&&/^[a-z][a-z0-9_-]{1,63}$/.test(value)
const safeWall=value=>Number.isSafeInteger(value)&&value>=0
const error=reason=>Error('time_unconfirmed:'+reason)
const sealed=payload=>({...payload,hash:hash(payload)})
function unseal(value){
  if(!value||typeof value!=='object'||Array.isArray(value))throw Error('invalid_clock_record')
  const {hash:digest,...payload}=value
  if(!isHash(digest)||hash(payload)!==digest)throw Error('clock_record_hash_mismatch')
  return payload
}
function readJson(file,maxBytes=32768){
  if(fs.statSync(file).size>maxBytes)throw Error('clock_record_oversized')
  const text=fs.readFileSync(file,'utf8')
  if(!text.endsWith('\n'))throw Error('clock_record_truncated')
  return JSON.parse(text)
}
function writeNew(file,text){
  const fd=fs.openSync(file,'wx',0o600)
  try{fs.writeFileSync(fd,text);fs.fsyncSync(fd)}finally{fs.closeSync(fd)}
}
function replace(file,value){
  const text=JSON.stringify(value)+'\n',temporary=file+'.'+randomUUID()+'.next'
  writeNew(temporary,text)
  fs.renameSync(temporary,file)
  if(fs.readFileSync(file,'utf8')!==text)throw Error('clock_write_receipt_unknown')
}
function validateApproval(approval){
  const keys=['approved','actor','id','policy','newHistoryOnly','backfillLegacy','maxForwardCorrectionMs','absoluteTimeVerified','offlineIntervalVerified']
  if(!approval||Object.keys(approval).some(key=>!keys.includes(key))||approval.approved!==true||approval.actor!=='user'||
    typeof approval.id!=='string'||!approval.id.trim()||approval.id.length>512||approval.policy!==LOCAL_CLOCK_POLICY||
    approval.newHistoryOnly!==true||approval.backfillLegacy!==false||approval.maxForwardCorrectionMs!==5000||
    approval.absoluteTimeVerified!==false||approval.offlineIntervalVerified!==false)throw Error('explicit_local_clock_approval_required')
}

/** Canonical runtime digest used identically by the operator installer and runtime.
 * Runtime code is hashed directly, not a self-referential generated manifest.
 */
export function computeProgramDigest(packageDir){
  if(!path.isAbsolute(packageDir))throw Error('absolute_package_directory_required')
  const files=[]
  const walk=(directory,relative='')=>{
    for(const name of fs.readdirSync(directory).sort()){
      const absolute=path.join(directory,name),rel=relative?relative+'/'+name:name,stat=fs.lstatSync(absolute)
      if(stat.isSymbolicLink())throw Error('runtime_symlink_not_allowed')
      if(stat.isDirectory()){
        if(!name.startsWith('test-')&&name!=='node_modules')walk(absolute,rel)
      }else if(stat.isFile()&&(name==='package.json'||/\.(?:js|mjs|ts|css|md)$/.test(name))&&!/\.test\.(?:js|mjs)$/.test(name)){
        files.push({path:rel,sha256:hash(fs.readFileSync(absolute))})
      }
    }
  }
  walk(packageDir)
  if(!files.length)throw Error('empty_runtime_package')
  files.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0)
  return hash(files)
}

/** Operator-only preparation. Never called by the plugin and never opens body data.
 * Existing control is never overwritten, repaired, re-anchored, or auto-approved.
 */
export function initializeLocalClock({controlDir,ownerId,programDigest,approval,wallNow=Date.now}){
  if(!path.isAbsolute(controlDir)||!validOwner(ownerId)||!isHash(programDigest))throw Error('invalid_local_clock_binding')
  validateApproval(approval)
  const wall=Number(wallNow())
  if(!safeWall(wall))throw Error('invalid_operator_wall_clock')
  if(fs.existsSync(controlDir))throw Error('clock_control_already_exists')
  fs.mkdirSync(controlDir,{recursive:true})
  const intent=path.join(controlDir,'clock-initialize.json')
  // Any interrupted initialization is left explicit; the plugin never finishes it.
  writeNew(intent,JSON.stringify({ownerId,programDigest,approvalId:approval.id})+'\n')
  const manifest=sealed({format:1,policy:LOCAL_CLOCK_POLICY,ownerId,programDigest,approval:structuredClone(approval),
    baselineWallMs:wall,createdAt:new Date(wall).toISOString()})
  writeNew(path.join(controlDir,'authorization.json'),JSON.stringify(manifest)+'\n')
  const state=sealed({format:1,policy:LOCAL_CLOCK_POLICY,ownerId,manifestHash:manifest.hash,programDigest,seq:1,previousHash:null,
    state:'active',reason:null,lastWallMs:wall,spentCorrectionMs:0,lastRunId:null,runCorrectionMs:0,proofIds:[]})
  writeNew(path.join(controlDir,'clock-state.json'),JSON.stringify(state)+'\n')
  fs.unlinkSync(intent)
  return {ownerId,controlDir,programDigest,manifestHash:manifest.hash,policy:LOCAL_CLOCK_POLICY,
    absoluteTimeVerified:false,offlineIntervalVerified:false,newHistoryOnly:true}
}

export function createLocalClockProvider({ownerId,controlDir,packageDir,continuityFactory=()=>new ClockContinuity(),wallNow=Date.now}){
  if(!validOwner(ownerId)||!path.isAbsolute(controlDir)||!path.isAbsolute(packageDir))throw Error('invalid_local_clock_binding')
  let reason=null,continuity=null,manifestHash=null,seenSeq=null,seenHash=null,spentAtStart=null,currentRunCorrection=0,rebindHead=null,bindingSeen=false
  const runId=randomUUID(),stateFile=path.join(controlDir,'clock-state.json'),intent=path.join(controlDir,'clock-check.json')
  function binding(){
    if(fs.existsSync(path.join(controlDir,'program-upgrade.pending.json')))throw Error('program_rebind_outcome_unknown')
    if(fs.existsSync(path.join(controlDir,'clock-initialize.json')))throw Error('clock_initialization_outcome_unknown')
    const record=readJson(path.join(controlDir,'authorization.json')),m=unseal(record)
    validateApproval(m.approval)
    if(m.format!==1||m.policy!==LOCAL_CLOCK_POLICY||m.ownerId!==ownerId||!isHash(m.programDigest)||!safeWall(m.baselineWallMs))throw Error('clock_authorization_binding_mismatch')
    if(manifestHash&&manifestHash!==record.hash)throw Error('clock_authorization_changed')
    const head=computeProgramDigest(packageDir)
    const pin=path.join(controlDir,'program-upgrade.json')
    let approved=null
    if(fs.existsSync(pin)){
      if(fs.lstatSync(pin).isSymbolicLink())throw Error('invalid_program_upgrade')
      approved=readJson(pin)
      if(approved?.format!==1 || approved.approved!==true || approved.actor!=='user' ||
         approved.ownerId!==ownerId || approved.manifestHash!==record.hash ||
         approved.from!==m.programDigest || approved.to!==head || approved.from===head ||
         !Number.isSafeInteger(approved.sequence)||approved.sequence<1||!isHash(approved.stateHash)||
         !safeWall(approved.at)||approved.at<m.baselineWallMs||typeof approved.id!=='string'||!approved.id)
        throw Error('invalid_program_upgrade')
    }else if(m.programDigest!==head)throw Error('clock_program_changed')
    const identity=hash({head,approved})
    if(bindingSeen&&identity!==rebindHead)throw Error('clock_program_rebinding_changed_during_run')
    rebindHead=identity;bindingSeen=true
    manifestHash=record.hash
    return {...m,hash:record.hash,approved}
  }
  function journal(m){
    const record=readJson(stateFile),s=unseal(record)
    if(s.format!==1||s.policy!==LOCAL_CLOCK_POLICY||s.ownerId!==ownerId||s.manifestHash!==m.hash||s.programDigest!==m.programDigest||
      !Number.isSafeInteger(s.seq)||s.seq<1||(s.seq===1?s.previousHash!==null:!isHash(s.previousHash))||
      !['active','locked'].includes(s.state)||(s.state==='active'?s.reason!==null:typeof s.reason!=='string'||!s.reason)||
      !safeWall(s.lastWallMs)||s.lastWallMs<m.baselineWallMs||!Number.isFinite(s.spentCorrectionMs)||s.spentCorrectionMs<0||s.spentCorrectionMs>5000||
      !Number.isFinite(s.runCorrectionMs)||s.runCorrectionMs<0||s.runCorrectionMs>5000||!Array.isArray(s.proofIds)||
      !s.proofIds.every(Number.isSafeInteger)||!(s.lastRunId===null||typeof s.lastRunId==='string'))throw Error('invalid_clock_state')
    if(m.approved&&(s.lastWallMs<m.baselineWallMs||s.seq<m.approved.sequence||
       (s.seq===m.approved.sequence&&record.hash!==m.approved.stateHash)||
       (s.seq===m.approved.sequence+1&&s.previousHash!==m.approved.stateHash)))
      throw Error('upgrade_clock_state_mismatch')
    if(seenSeq!==null&&(s.seq!==seenSeq||record.hash!==seenHash))throw Error('clock_control_changed_outside_process')
    return {...s,hash:record.hash}
  }
  function check(operation){
    if(reason)throw error(reason)
    let opened=false
    try{
      const m=binding()
      if(fs.existsSync(intent))throw Error('clock_check_outcome_unknown')
      const before=journal(m)
      if(before.state!=='active')throw Error('persisted_clock_lock:'+before.reason+(before.detail?':'+before.detail:''))
      writeNew(intent,JSON.stringify({format:1,ownerId,runId,fromSeq:before.seq,fromHash:before.hash,operation:String(operation??'check')})+'\n')
      opened=true
      const again=binding(),last=journal(again)
      if(last.hash!==before.hash)throw Error('clock_control_changed_during_check')
      if(!continuity){continuity=continuityFactory();spentAtStart=last.spentCorrectionMs}
      const sample=continuity.sample(),wall=Number(sample?.pair?.wallMs),correction=Number(sample?.diagnostic?.approvedCorrectionMs??0)
      let failure=null
      if(sample?.trusted!==true||!safeWall(wall))failure='clock_continuity_lost'
      else if(wall<last.lastWallMs)failure='clock_before_persisted_watermark'
      else if(!Number.isFinite(correction)||correction<currentRunCorrection)failure='clock_correction_state_invalid'
      else if(correction>0&&(!Array.isArray(sample.diagnostic?.eventRecordIds)||!sample.diagnostic.eventRecordIds.length))failure='clock_forward_evidence_missing'
      else if(spentAtStart+correction>5000)failure='clock_correction_budget_exceeded'
      // Cross-process wall progress is an explicitly approved local-system-clock
      // assumption. Old monotonic continuity is never carried across a process.
      const payload={format:1,policy:LOCAL_CLOCK_POLICY,ownerId,manifestHash:m.hash,programDigest:m.programDigest,
        seq:last.seq+1,previousHash:last.hash,state:failure?'locked':'active',reason:failure,
        lastWallMs:Math.max(last.lastWallMs,safeWall(wall)?wall:last.lastWallMs),
        spentCorrectionMs:failure?last.spentCorrectionMs:spentAtStart+correction,lastRunId:runId,
        runCorrectionMs:failure?last.runCorrectionMs:correction,
        proofIds:failure?last.proofIds:[...(sample.diagnostic?.eventRecordIds??[])]}
      const failureCode=sample?.diagnostic?.evidenceFailure
      if(failure && typeof failureCode==='string' && /^[a-z_]{1,80}$/.test(failureCode))payload.detail=failureCode
      const next=sealed(payload)
      replace(stateFile,next)
      seenSeq=next.seq;seenHash=next.hash
      fs.unlinkSync(intent);opened=false
      if(failure){reason=failure+(payload.detail?':'+payload.detail:'');throw error(reason)}
      currentRunCorrection=correction
      return true
    }catch(cause){
      reason??=(opened?'clock_check_outcome_unknown:':'')+String(cause.message??cause)
      throw error(reason)
    }
  }
  return Object.freeze({
    providerId:LOCAL_CLOCK_POLICY,
    assertTrusted:check,
    inspectForUpgrade(){
      if(fs.existsSync(intent))throw Error('clock_check_outcome_unknown')
      const m=binding(),s=journal(m)
      if(s.state!=='active'||m.approved)throw Error('clock_unavailable_for_upgrade')
      return {manifestHash:m.hash,programDigest:m.programDigest,sequence:s.seq,stateHash:s.hash,lastWallMs:s.lastWallMs}
    },
    // A sampled timestamp alone confers no authorization; the core always calls
    // assertTrusted separately. This leaves historical reads available when locked.
    now(){const wall=Number(wallNow());if(!safeWall(wall))throw error('invalid_wall_clock');return new Date(wall).toISOString()},
    describe(){return Object.freeze({policy:LOCAL_CLOCK_POLICY,state:reason?'unconfirmed':seenSeq===null?'not-yet-checked':'trusted',reason,remainingCorrectionMs:reason||spentAtStart===null?null:5000-spentAtStart-currentRunCorrection,
      basis:'user-approved-local-system-clock-assumption',absoluteTimeVerified:false,offlineIntervalVerified:false,newHistoryOnly:true})},
  })
}


export function budgetNotice(clock){
  const left=clock?.remainingCorrectionMs
  if(clock?.state!=='trusted'||!Number.isFinite(left)||left<0||left>=2000)return ''
  return '累计自动校时额度还剩 '+Math.floor(left)+' 毫秒。当前计时正常，后续较大校时可能触发保护。请保留档案和系统校时记录。'
}
export function clockNotice(reason){
  if(!reason)return ''
  const why=reason.includes('clock_program_changed')||reason.includes('invalid_program_upgrade')?'程序与档案授权版本不一致，请核对升级记录。':
    reason.includes('clock_correction_budget_exceeded')?'累计校时超过允许范围，请核对时钟记录。':
    reason.includes('clock_before_persisted_watermark')?'系统时间早于上次可信记录，已停止计时。':
    reason.includes('clock_adjustment_without_service_evidence')?'缺少匹配的 Windows 自动校时记录。':
    reason.includes('unapproved_clock_adjustment')?'检测到回拨或未经确认的时间调整。':
    reason.includes('clock_continuity_lost')?'系统时间与连续计时不一致，请检查系统校时记录。':
    '请核对档案、授权与未完成的时钟操作。'
  return '身体时间无法确认。'+why+'原有记录保留，暂停计时和提醒。请勿重新初始化。'
}
