import path from 'node:path';

/** 媒体进程仅继承系统运行环境；Windows 环境变量名不区分大小写。 */
export function mediaRuntime(root: string, platform = process.platform, source: Partial<NodeJS.ProcessEnv> = process.env) {
  const paths = platform === 'win32' ? path.win32 : path.posix;
  const executable = source.GRAVITY_MEDIA_PYTHON ?? paths.join(root, 'work', 'runtime', 'comfyui', '.venv',
    ...(platform === 'win32' ? ['Scripts', 'python.exe'] : ['bin', 'python']));
  if (!paths.isAbsolute(executable)) throw Error('MEDIA_RUNTIME_NOT_CONFIGURED');
  const allowed = new Set(['PATH', 'HOME', 'GRAVITY_CARD_FONT', 'TMPDIR', 'TMP', 'TEMP', 'SYSTEMROOT', 'WINDIR', 'SYSTEMDRIVE',
    'COMSPEC', 'PATHEXT', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'PROGRAMDATA']);
  const env: NodeJS.ProcessEnv = { NODE_ENV: source.NODE_ENV ?? 'production',
    ...Object.fromEntries(Object.entries(source).filter(([key, value]) => value !== undefined && allowed.has(key.toUpperCase()))) };
  return { executable, script: paths.join(root, 'scripts', 'production-media.py'),
    options: { timeout: 180_000, maxBuffer: 10_100_000, windowsHide: true, env } };
}
