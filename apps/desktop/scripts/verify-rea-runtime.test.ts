import { afterEach, expect, it } from 'vitest';
import { mkdtempSync,mkdirSync,writeFileSync,rmSync } from 'node:fs';
import { join,dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
const {verifyReaRuntime}=createRequire(import.meta.url)('./verify-rea-runtime.cjs');
const dirs:string[]=[];
afterEach(()=>dirs.splice(0).forEach(p=>rmSync(p,{recursive:true,force:true})));
function fixture(){
 const root=mkdtempSync(join(tmpdir(),'gravity-win-打包 '));dirs.push(root);
 const app=join(root,'resources','app');
 const put=(p:string,value:string)=>{const target=join(root,p);mkdirSync(dirname(target),{recursive:true});writeFileSync(target,value);};
 put('resources/app/out/main/rea-video-worker.cjs','worker');put('resources/app/node_modules/rea-agents/scripts/rea.mjs','cli');
 put('resources/app/node_modules/rea-agents/package.json',JSON.stringify({name:'rea-agents',version:'6.5.0',dependencies:{plist:'5.0.0','playwright-core':'1.58.2'}}));
 for(const [name,version] of [['plist','5.0.0'],['playwright-core','1.58.2']]){put(`resources/app/node_modules/rea-agents/node_modules/${name}/package.json`,JSON.stringify({name,version,main:'index.js'}));put(`resources/app/node_modules/rea-agents/node_modules/${name}/${name==='plist'?'dist/index.js':'index.mjs'}`,'module.exports={}');}
 put('resources/ffmpeg/ffmpeg.exe','MZfixture');put('resources/native-host/gravity-collector.exe','MZfixture');return {root,app,put};
}
it('Windows 中文空格打包目录包含 REA 隔离依赖、编码器与宿主',()=>{const f=fixture();expect(()=>verifyReaRuntime(f.app,'win32')).not.toThrow();});
it('缺少 Windows 编码器直接阻止出包，其他平台不要求 exe',()=>{const f=fixture();rmSync(join(f.root,'resources/ffmpeg/ffmpeg.exe'));expect(()=>verifyReaRuntime(f.app,'win32')).toThrow('缺少');expect(()=>verifyReaRuntime(f.app,'darwin')).not.toThrow();});
it('拒绝错误版本依赖与误打包的非 Windows 编码器',()=>{const f=fixture();f.put('resources/app/node_modules/rea-agents/node_modules/plist/package.json',JSON.stringify({name:'plist',version:'3.0.0',main:'index.js'}));expect(()=>verifyReaRuntime(f.app,'win32')).toThrow('版本不匹配');const g=fixture();g.put('resources/ffmpeg/ffmpeg.exe','ELF');expect(()=>verifyReaRuntime(g.app,'win32')).toThrow('格式无效');});
