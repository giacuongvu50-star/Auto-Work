import {test} from 'node:test';
import assert from 'node:assert/strict';
import {realpathSync,mkdtempSync,mkdirSync,writeFileSync,copyFileSync,symlinkSync,readlinkSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawnSync} from 'node:child_process';

// 使用真实隔离目录与符号链接；外部安装、构建、systemd、网络全部替身。
for(const failure of ['none','build','restart','database'])test(`独立部署故障演练：${failure}`,{skip:process.platform==='win32'},()=>{
 const dir=realpathSync(mkdtempSync(join(tmpdir(),'gravity-deploy-'))),source=join(dir,'source'),root=join(dir,'deploy'),bin=join(dir,'bin'),payload=join(dir,'payload'),previous=join(root,'previous');
 for(const folder of [join(source,'deploy'),bin,payload,join(previous,'apps/site/.next')])mkdirSync(folder,{recursive:true});
 copyFileSync(resolve('deploy/deploy-site.sh'),join(source,'deploy/deploy-site.sh'));
 writeFileSync(join(payload,'package.json'),'{}');symlinkSync(previous,join(root,'current'));
 function command(name,body){writeFileSync(join(bin,name),'#!/bin/bash\nset -e\n'+body+'\n',{mode:0o755});}
 command('flock','exit 0');command('sleep','exit 0');
 command('git','case "$1" in fetch) exit 0;; rev-parse) printf "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\\n";; archive) tar -c -C "$TEST_PAYLOAD" .;; esac');
 command('pnpm','if [[ "$*" == *build* ]]; then [[ "$TEST_FAILURE" != build ]] || exit 7; mkdir -p apps/site/.next; fi');
 command('systemctl','if [[ "$1" == show ]]; then printf "%s/current/apps/site\\n" "$GRAVITY_RELEASE_ROOT"; else printf "restart\\n" >> "$TEST_LOG"; [[ "$TEST_FAILURE" != restart || "$(readlink "$GRAVITY_RELEASE_ROOT/current")" == "$TEST_PREVIOUS" ]]; fi');
 command('sudo','exec "$@"');
 command('curl','if [[ "$TEST_FAILURE" == database && "$(readlink "$GRAVITY_RELEASE_ROOT/current")" != "$TEST_PREVIOUS" ]]; then exit 22; fi; [[ "$*" != *auth/session* ]] || printf 401');
 // macOS mv 没有 -T，替身保留 Linux 原子 rename 的语义。
 writeFileSync(join(bin,'mv'),`#!${process.execPath}\nrequire('node:fs').renameSync(process.argv.at(-2),process.argv.at(-1));\n`,{mode:0o755});
 const env={...process.env,PATH:`${bin}:${process.env.PATH}`,GRAVITY_RELEASE_ROOT:root,TEST_PAYLOAD:payload,TEST_PREVIOUS:previous,TEST_FAILURE:failure,TEST_LOG:join(dir,'restarts')};
 try{
  const result=spawnSync('bash',[join(source,'deploy/deploy-site.sh')],{env,encoding:'utf8',timeout:15000});
  assert.equal(result.status,failure==='none'?0:failure==='build'?7:1,result.stderr);
  if(failure==='none')assert.notEqual(readlinkSync(join(root,'current')),previous);
  else assert.equal(readlinkSync(join(root,'current')),previous);
  if(['restart','database'].includes(failure)){assert.equal(readFileSync(env.TEST_LOG,'utf8').trim().split('\n').length,2);assert.match(result.stderr,/旧版本已恢复就绪/);}
 }finally{rmSync(dir,{recursive:true,force:true});}
});
