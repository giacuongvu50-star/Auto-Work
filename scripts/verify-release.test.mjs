import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {releaseVersion,verifyArtifacts} from './verify-release.mjs';
test('拒绝错版本、shell 文本和非正式版本',()=>{
  for(const input of ['1.0.1','$(id)','1.0.0\nversion=2','1.0.0-beta.1','01.0.0'])assert.throws(()=>releaseVersion(input,'1.0.0'));
  assert.equal(releaseVersion('1.0.0','1.0.0'),'1.0.0');
});
test('安装包、更新清单与摘要一致；错清单拒绝',()=>{
  const dir=mkdtempSync(join(tmpdir(),'gravity-release-'));
  try {
    writeFileSync(join(dir,'Gravity-1.0.0-x64.exe'),'sample');
    writeFileSync(join(dir,'latest.yml'),'version: 1.0.0\n');
    const result=verifyArtifacts(dir,'1.0.0','win','a'.repeat(40));
    assert.equal(result.artifacts.length,2);assert.equal(result.artifacts[0].sha256.length,64);
    writeFileSync(join(dir,'latest.yml'),'version: 0.9.0\n');
    assert.throws(()=>verifyArtifacts(dir,'1.0.0','win','a'.repeat(40)));
  }finally{rmSync(dir,{recursive:true,force:true});}
});
