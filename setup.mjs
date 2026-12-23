import fs from 'node:fs'
import path from 'node:path'
import {homedir} from 'node:os'
import {fileURLToPath} from 'node:url'
import {randomUUID} from 'node:crypto'
import {computeProgramDigest,initializeLocalClock,LOCAL_CLOCK_POLICY} from './clock/local-clock.mjs'
const platform='coopanion',file=fileURLToPath(import.meta.url)
function location(id,home){
 if(typeof id!=='string'||!/^[a-z][a-z0-9_-]{1,63}$/.test(id)||/^(con|prn|aux|nul|com\d|lpt\d)$/.test(id))throw Error('ownerId 需要 2–64 个字符，以小写字母开头，只含小写字母、数字、短横线、下划线，不能是设备名')
 if(!path.isAbsolute(home))throw Error('absolute_home_required')
 const dir=path.join(home,'.body-senses',platform,id)
 for(let p=dir;p!==home;p=path.dirname(p)){
  if(path.dirname(p)===p)throw Error('invalid_home')
  if(fs.existsSync(p)&&fs.lstatSync(p).isSymbolicLink())throw Error('profile_link_refused')
 }
 return dir
}
export function assertProfile(id,home=homedir()){
 const dir=location(id,home)
 const info=JSON.parse(fs.readFileSync(path.join(dir,'profile.json'),'utf8'))
 if(info.ownerId!==id||info.platform!==platform||info.version!==1)throw Error('profile_mismatch')
 return dir
}
if(process.argv[1]&&path.resolve(process.argv[1])===file){
 const [id,flag]=process.argv.slice(2)
 if(flag!=='--accept-local-clock')throw Error('确认使用本机时钟后运行 node setup.mjs <ownerId> --accept-local-clock')
 const dir=location(id,homedir()),programDigest=computeProgramDigest(path.dirname(file))
 fs.mkdirSync(path.dirname(dir),{recursive:true,mode:0o700})
 if(fs.existsSync(dir))throw Error('档案已存在，未覆盖。请检查原档案或使用新的 ownerId。')
 fs.mkdirSync(dir,{mode:0o700})
 const approval={approved:true,actor:'user',id:randomUUID(),policy:LOCAL_CLOCK_POLICY,newHistoryOnly:true,backfillLegacy:false,maxForwardCorrectionMs:5000,absoluteTimeVerified:false,offlineIntervalVerified:false}
 initializeLocalClock({controlDir:path.join(dir,'clock'),ownerId:id,programDigest,approval})
 fs.writeFileSync(path.join(dir,'profile.json'),JSON.stringify({version:1,platform,ownerId:id}),{flag:'wx',mode:0o600})
 console.log('新档案已建立',platform,id)
}
