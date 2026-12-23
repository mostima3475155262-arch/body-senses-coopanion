// Explicit offline upgrade only. Never imported by the World. The prior clock and
// authorization remain byte-for-byte intact. A single new binding is published last.
import fs from 'node:fs'
import path from 'node:path'
import {homedir} from 'node:os'
import {randomUUID,createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import {assertProfile} from './setup.mjs'
import {computeProgramDigest,createLocalClockProvider} from './clock/local-clock.mjs'
const [ownerId,oldPath,action,...extra]=process.argv.slice(2)
if(!ownerId||!oldPath||extra.length||!['--check','--apply'].includes(action))
  throw Error('请先退出宿主。node upgrade.mjs 档案ID 旧插件路径 --check 或 --apply')
const rejectLinks=p=>{
  for(let dir=p;;dir=path.dirname(dir)){
    if(fs.lstatSync(dir).isSymbolicLink())throw Error('upgrade_link_refused')
    if(dir===path.dirname(dir))break
  }
  return p
}
const source=rejectLinks(path.resolve(oldPath))
const target=rejectLinks(path.dirname(fileURLToPath(import.meta.url)))
const home=rejectLinks(homedir())
const root=rejectLinks(assertProfile(ownerId,home))
const controlDir=rejectLinks(path.join(root,'clock'))
const final=path.join(controlDir,'program-upgrade.json')
const lock=path.join(controlDir,'program-upgrade.pending.json')
if(fs.existsSync(path.join(root,'data','four-clocks.json.lock')))throw Error('body_storage_busy')
const sha=p=>createHash('sha256').update(fs.readFileSync(p)).digest('hex')
function tree(root,skip=null) {
  const entries={}
  function visit(p){
    if(p===skip)return
    const stat=fs.lstatSync(p)
    if(stat.isSymbolicLink())throw Error('upgrade_link_refused')
    if(stat.isDirectory())for(const n of fs.readdirSync(p).sort())visit(path.join(p,n))
    else if(stat.isFile())entries[path.relative(root,p)]=sha(p)
    else throw Error('upgrade_special_file')
  }
  visit(root)
  return JSON.stringify(entries)
}
if(fs.existsSync(final)||fs.existsSync(lock))throw Error('已有升级记录或尚未完成的升级，停止，勿重复执行')
if(fs.existsSync(path.join(controlDir,'clock-check.json')))throw Error('clock_busy')
const before=tree(root)
const oldFiles=tree(source)
const from=computeProgramDigest(source),to=computeProgramDigest(target)
if(!['4fc09274fe6a240fe4d52c62e0efb50ebc69d7a843ce59dc7d2e0e23bc65fd21','f41578fb79d27328f8aabe4b225593cdd8cc7452323bf4f9191b955cffaefd2e','173beb9d916c9592b3d3127d1d28f8a28973760c1468b969fadb5b13f1e6c46c','1b733056f05f9d19736bf1260cbfd796cfcd5e213c5e6b654f66158da0b3004c','d87e99de629b8852158837a4b21c637921dc75db5850c443d566109d9ebda41a','de8230f618c1da4166ae7a2574a9e9773f4f6584dbbed2d7f411c96dfb2385a1','42e9bef5a7dbc3bc3733be0111861a001bb1a86d62dbe972b4c53e137332565d','4c7b17fdaa8a8c9cdc4820b5b51a10af4256811c4efbbaff74dac1bf57f96ce0',
      '49f98114ff1f3723662aa1a81ef17d78aeb748eed9ff9acf227e4eb9cec5a926'].includes(from))
  throw Error('仅支持直接新建档案的 0.5.0-beta.7、0.5.0-beta.6、0.5.0-beta.5、0.5.0-beta.4、0.5.0-beta.3、0.5.0-beta.2 或已核对的通用版 0.4.0-beta.2 或直接新建档案的 0.5.0-beta.1。请提供原始插件目录，不要用私人版或新包代替。')
const provider=createLocalClockProvider({ownerId,controlDir,packageDir:source})
const proof=provider.inspectForUpgrade()
if(proof.programDigest!==from||proof.lastWallMs>Date.now())throw Error('clock_or_source_mismatch')
if(action==='--check'){
  console.log('旧档案与时钟匹配，尚未写入。', {from,to})
}else{
  const id=randomUUID()
  const backup=path.join(home,'.body-senses','coopanion-backup-'+id)
  const record={format:1,ownerId,from,to,manifestHash:proof.manifestHash,stateHash:proof.stateHash,
    sequence:proof.sequence,id,approved:true,actor:'user',at:Date.now()}
  const fd=fs.openSync(lock,'wx',0o600)
  try{fs.writeFileSync(fd,JSON.stringify(record)+'\n');fs.fsyncSync(fd)}finally{fs.closeSync(fd)}
  try {
    if(tree(root,lock)!==before)throw Error('profile_changed')
    fs.mkdirSync(backup,{mode:0o700})
    const copy=(src,dest)=>fs.cpSync(src,dest,{recursive:true,errorOnExist:true,force:false,filter:p=>p!==lock})
    copy(root,path.join(backup,'profile'))
    copy(source,path.join(backup,'program'))
    if(tree(path.join(backup,'profile'))!==before||tree(path.join(backup,'program'))!==oldFiles||
       tree(source)!==oldFiles||computeProgramDigest(target)!==to||
       tree(root,lock)!==before||fs.readFileSync(lock,'utf8')!==JSON.stringify(record)+'\n')
      throw Error('backup_or_inputs_changed')
    if(fs.existsSync(final))throw Error('upgrade_conflict')
    fs.renameSync(lock,final)
    console.log('升级绑定已保存，原程序和档案备份在',backup)
  }catch(error){
    // No previously existing file has been replaced. Clear only our own uncommitted intent.
    if(fs.existsSync(lock)&&fs.readFileSync(lock,'utf8')===JSON.stringify(record)+'\n'&&!fs.existsSync(final))fs.unlinkSync(lock)
    throw error
  }
}
