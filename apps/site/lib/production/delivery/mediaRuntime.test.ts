import { expect, it } from 'vitest';
import { mediaRuntime } from './mediaRuntime';

it('Windows 中文路径使用 Scripts/python.exe，保留混合大小写系统变量且不传密钥', () => {
  const root = String.raw`C:\用户\张 三\引力场 #1`;
  const runtime = mediaRuntime(root, 'win32', {
    Path: String.raw`C:\Windows\System32`, SystemRoot: String.raw`C:\Windows`,
    Temp: String.raw`C:\用户\张 三\Temp`, LOCALAPPDATA: String.raw`C:\用户\张 三\AppData\Local`,
    DATABASE_URL: 'private-db', GRAVITY_AI_CONFIG_KEY: 'private-key', GRAVITY_COMFY_BROKER_SECRET: 'broker-secret',
  });
  expect(runtime.executable).toBe(root + String.raw`\work\runtime\comfyui\.venv\Scripts\python.exe`);
  expect(runtime.script).toBe(root + String.raw`\scripts\production-media.py`);
  expect(runtime.options.env).toEqual({ NODE_ENV: 'production', Path: String.raw`C:\Windows\System32`, SystemRoot: String.raw`C:\Windows`,
    Temp: String.raw`C:\用户\张 三\Temp`, LOCALAPPDATA: String.raw`C:\用户\张 三\AppData\Local` });
  expect(runtime.options.windowsHide).toBe(true);
  expect(runtime.options).not.toHaveProperty('shell');
});

it('Windows 自定义解释器接受盘符与 UNC 路径，拒绝相对路径', () => {
  for (const python of [String.raw`D:\运行环境 空格\python.exe`, String.raw`\\server\运行环境\python.exe`]) {
    expect(mediaRuntime('C:\\gravity', 'win32', { GRAVITY_MEDIA_PYTHON: python }).executable).toBe(python);
  }
  for (const python of ['python.exe', String.raw`C:python.exe`]) {
    expect(() => mediaRuntime('C:\\gravity', 'win32', { GRAVITY_MEDIA_PYTHON: python })).toThrow('MEDIA_RUNTIME_NOT_CONFIGURED');
  }
});

it.each(['darwin', 'linux'] as const)('%s 使用 bin/python 并保留 PATH', platform => {
  const runtime = mediaRuntime('/srv/引力场 #1', platform, { PATH: '/usr/bin', HOME: '/srv/home' });
  expect(runtime.executable).toBe('/srv/引力场 #1/work/runtime/comfyui/.venv/bin/python');
  expect(runtime.options.env).toEqual({ NODE_ENV: 'production', PATH: '/usr/bin', HOME: '/srv/home' });
});
