// Development-only build. Writes only the two assets declared by this package.
import fs from 'node:fs';import path from 'node:path';import {createRequire} from 'node:module';import {fileURLToPath} from 'node:url';import {randomUUID} from 'node:crypto';
const root=path.dirname(path.dirname(fileURLToPath(import.meta.url))),require=createRequire(import.meta.url);
const need=(v,m)=>{if(!v)throw Error(m)};
const args=process.argv.slice(2);need(args.length===0||args.length===2&&args[0]==='--esbuild-path','Usage: node scripts/build-webui.mjs [--esbuild-path <esbuild package>]');
const pkg=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));
function safe(p){for(let n=p;;n=path.dirname(n)){if(fs.existsSync(n))need(!fs.lstatSync(n).isSymbolicLink(),'Build symlink refused');if(path.dirname(n)===n)break}return p}
function asset(value,extension){need(typeof value==='string'&&!path.isAbsolute(value),'Invalid declared asset');const p=safe(path.resolve(root,value)),base=path.resolve(root,'dist');need(p.startsWith(base+path.sep)&&path.extname(p)===extension,'Declared asset must stay inside dist');return p}
const js=asset(pkg.cortico?.webUiClient,'.js'),css=asset(pkg.cortico?.webUiStyle,'.css');
let esbuild;
if(args.length)esbuild=require(path.resolve(args[1]));else{
 try{esbuild=require('esbuild')}catch(error){if(error.code!=='MODULE_NOT_FOUND')throw error}
 if(!esbuild)for(let p=root;;p=path.dirname(p)){const candidate=path.join(p,'resources/app/node_modules/esbuild');if(fs.existsSync(path.join(candidate,'package.json'))){esbuild=require(candidate);break}if(path.dirname(p)===p)break}
}
need(esbuild,'esbuild not found; install it for development or provide --esbuild-path. No packages were downloaded.');
process.env.GOMAXPROCS??='1';process.env.GOMEMLIMIT??='64MiB';process.env.GOGC??='20';
// Compile everything before touching existing output, including on syntax errors.
const jobs=[{input:'src/webui/client.ts',output:js,options:{bundle:true,format:'esm',target:'es2022',platform:'browser'}},{input:'src/webui/style.css',output:css,options:{bundle:true,target:'es2022',platform:'browser'}}];
const outputs=[];
for(const j of jobs){const result=await esbuild.build({entryPoints:[safe(path.join(root,j.input))],outfile:j.output,...j.options,minify:true,write:false,sourcemap:false,logLevel:'silent'});need(result.outputFiles.length===1&&path.resolve(result.outputFiles[0].path)===j.output,'Unexpected build output');outputs.push({path:j.output,bytes:Buffer.from(result.outputFiles[0].contents)})}
const original=new Map(outputs.map(o=>[o.path,fs.existsSync(o.path)?fs.readFileSync(o.path):null])),written=[];
function replace(file,bytes){safe(file);fs.mkdirSync(path.dirname(file),{recursive:true});const tmp=file+'.build-'+randomUUID()+'.next';try{fs.writeFileSync(tmp,bytes,{flag:'wx'});fs.renameSync(tmp,file)}finally{if(fs.existsSync(tmp))fs.unlinkSync(tmp)}}
try{for(const o of outputs){replace(o.path,o.bytes);written.push(o.path);need(fs.readFileSync(o.path).equals(o.bytes),'Build output verification failed')}}catch(error){for(const file of written.reverse()){const bytes=original.get(file);if(bytes===null)fs.unlinkSync(file);else replace(file,bytes)}throw error}
console.log(JSON.stringify({built:outputs.map(o=>({file:path.relative(root,o.path).split(path.sep).join('/'),bytes:o.bytes.length})),otherDistFilesPreserved:true}));
