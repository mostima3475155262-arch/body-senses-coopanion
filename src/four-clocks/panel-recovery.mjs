const allowed=new Set(['actionId','token','action','minutes'])
export function validateRecoveryRequest(r){
 if(!r||typeof r!=='object'||Array.isArray(r)||Object.keys(r).some(k=>!allowed.has(k))||typeof r.actionId!=='string'||!r.actionId||r.actionId.length>200||typeof r.token!=='string'||!r.token||r.token.length>2000||!['meal:snooze','water:snooze','meal:skip'].includes(r.action))throw Error('recovery_record_invalid')
 if(r.action.endsWith(':snooze')&&(!Number.isFinite(r.minutes)||r.minutes<=0))throw Error('recovery_record_invalid')
 if(r.action==='meal:skip'&&r.minutes!==undefined)throw Error('recovery_record_invalid')
 return structuredClone(r)
}
export function createPanelRecoveryStore(storage,scope){
 if(!/^[a-f0-9]{64}$/.test(scope??'')||!storage||typeof storage.getItem!=='function'||typeof storage.setItem!=='function'||typeof storage.removeItem!=='function'||typeof storage.key!=='function')throw Error('recovery_storage_unavailable')
 const prefix='body-reminder-recovery/v1/'+scope+'/',key=r=>prefix+encodeURIComponent(r.actionId)
 const decode=(k,value)=>{const r=validateRecoveryRequest(JSON.parse(value));if(key(r)!==k)throw Error('recovery_record_invalid');return r}
 return {
  list(){const rows=[];for(let i=0;i<storage.length;i++){const k=storage.key(i);if(k?.startsWith(prefix)){const value=storage.getItem(k);if(value!==null)rows.push(decode(k,value))}}return rows.sort((a,b)=>a.actionId.localeCompare(b.actionId))},
  save(request){const r=validateRecoveryRequest(request),k=key(r),value=JSON.stringify(r),old=storage.getItem(k);if(old!==null&&JSON.stringify(decode(k,old))!==value)throw Error('recovery_request_conflict');storage.setItem(k,value);if(storage.getItem(k)!==value)throw Error('recovery_storage_verification_failed');return r},
  remove(request){const r=validateRecoveryRequest(request),k=key(r),old=storage.getItem(k);if(old===null)return;if(JSON.stringify(decode(k,old))!==JSON.stringify(r))throw Error('recovery_request_conflict');storage.removeItem(k);if(storage.getItem(k)!==null)throw Error('recovery_storage_verification_failed')},
 }
}
