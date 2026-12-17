import { readFileSync, readdirSync, writeFileSync, appendFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export function releaseVersion(expected, actual) {
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(expected ?? '')) throw new Error('正式发布版本须为 x.y.z');
  if (actual !== expected) throw new Error(`发布版本 ${expected} 与桌面版本 ${actual} 不一致`);
  return expected;
}
export function verifyArtifacts(dir, version, platform, commit) {
  if (!['mac', 'win', 'linux'].includes(platform) || !/^[a-f0-9]{40}$/.test(commit ?? '')) throw new Error('平台或 commit 无效');
  const names = readdirSync(dir);
  const feeds = names.filter(n => /^latest.*\.yml$/.test(n));
  const extensions = {mac:['.dmg','.zip'],win:['.exe'],linux:['.AppImage','.deb']}[platform];
  const packages = names.filter(n => extensions.some(ext => n.endsWith(ext)));
  if (!feeds.includes({mac:'latest-mac.yml',win:'latest.yml',linux:'latest-linux.yml'}[platform]) || extensions.some(ext => !packages.some(n => n.endsWith(ext)))) throw new Error('发布产物或更新清单缺失');
  for (const name of packages) if (!name.startsWith(`Gravity-${version}-`)) throw new Error(`安装包版本不一致：${name}`);
  for (const name of feeds) {
    const match = readFileSync(join(dir,name),'utf8').match(/^version:\s*['"]?([^\s'"]+)['"]?\s*$/m);
    if (match?.[1] !== version) throw new Error(`更新清单版本不一致：${name}`);
  }
  const artifacts = [...packages,...feeds].sort().map(name => {
    const bytes = readFileSync(join(dir,name));
    return {name,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
  });
  const manifest = {version,commit,platform,signatureRequirement:platform === 'linux' ? 'not-required' : 'forceCodeSigning',artifacts};
  writeFileSync(join(dir,`release-manifest-${platform}.json`),JSON.stringify(manifest,null,2)+'\n');
  return manifest;
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const expected = process.env.GITHUB_REF_TYPE === 'tag' ? process.env.GITHUB_REF_NAME?.replace(/^v/,'') : process.env.RELEASE_VERSION;
  const version = releaseVersion(expected,JSON.parse(readFileSync('apps/desktop/package.json','utf8')).version);
  if (process.argv[2] === 'artifacts') verifyArtifacts('apps/desktop/dist',version,process.env.RELEASE_PLATFORM,process.env.GITHUB_SHA);
  else if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT,`version=${version}\n`);
  console.log(`发布版本检查通过：${version}`);
}
