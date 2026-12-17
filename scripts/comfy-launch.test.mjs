import { test } from 'node:test';
import assert from 'node:assert/strict';
import { comfyLaunch } from './comfy-launch.mjs';

test('Windows 中文与空格路径使用虚拟环境 Scripts/python.exe，不经过 shell', () => {
  const runtime = String.raw`C:\用户\张 三\引力场 #1\work\runtime\comfyui`;
  const launch = comfyLaunch(runtime, 'win32', { Path: 'system-path', SystemRoot: String.raw`C:\Windows`, TEMP: String.raw`C:\用户\张 三\Temp`, DATABASE_URL: 'private-db', GRAVITY_AI_CONFIG_KEY: 'private-key', GRAVITY_COMFY_BROKER_SECRET: 'broker-only' });
  assert.equal(launch.executable, runtime + String.raw`\.venv\Scripts\python.exe`);
  assert.equal(launch.options.cwd, runtime);
  assert.equal(launch.options.env.SystemRoot, String.raw`C:\Windows`);
  assert.equal(launch.options.env.Path, 'system-path');
  assert.equal(launch.options.env.TEMP, String.raw`C:\用户\张 三\Temp`);
  assert.equal(launch.options.env.GRAVITY_COMFY_BROKER_SECRET, 'broker-only');
  assert.equal(launch.options.env.DATABASE_URL, undefined);
  assert.equal(launch.options.env.GRAVITY_AI_CONFIG_KEY, undefined);
  assert.equal(launch.options.shell, undefined);
  assert.equal(launch.options.windowsHide, true);
});

test('macOS/Linux 保留 bin/python 路径与回环节点隔离参数', () => {
  for (const platform of ['darwin', 'linux']) {
    const launch = comfyLaunch('/tmp/中文 路径/comfyui', platform, { PATH: '/usr/bin', HOME: '/tmp/home' });
    assert.equal(launch.executable, '/tmp/中文 路径/comfyui/.venv/bin/python');
    assert.equal(launch.options.env.HOME, '/tmp/home');
    assert.equal(launch.options.env.GRAVITY_COMFY_BROKER_URL, 'http://127.0.0.1:3000');
    assert.ok(launch.args.includes('--disable-all-custom-nodes'));
    assert.ok(launch.args.includes('127.0.0.1'));
  }
});
