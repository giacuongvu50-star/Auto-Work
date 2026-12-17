import path from 'node:path';

/** 只传运行时所需的系统环境与专用 broker 配置，不继承服务端凭据。 */
export function comfyLaunch(runtime, platform = process.platform, source = process.env) {
  const paths = platform === 'win32' ? path.win32 : path.posix;
  const allowed = new Set(['PATH', 'HOME', 'SYSTEMROOT', 'WINDIR', 'SYSTEMDRIVE', 'COMSPEC', 'PATHEXT', 'TEMP', 'TMP', 'TMPDIR', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'PROGRAMDATA']);
  const env = Object.fromEntries(Object.entries(source).filter(([key, value]) => allowed.has(key.toUpperCase()) && value !== undefined));
  return {
    executable: paths.join(runtime, '.venv', ...(platform === 'win32' ? ['Scripts', 'python.exe'] : ['bin', 'python'])),
    args: ['main.py', '--listen', '127.0.0.1', '--port', '8188', '--cpu', '--offline', '--disable-all-custom-nodes', '--whitelist-custom-nodes', 'gravity'],
    options: { cwd: runtime, stdio: 'inherit', windowsHide: true, env: {
      ...env, PYTHONUNBUFFERED: '1',
      GRAVITY_COMFY_BROKER_URL: source.GRAVITY_COMFY_BROKER_URL ?? 'http://127.0.0.1:3000',
      GRAVITY_COMFY_BROKER_SECRET: source.GRAVITY_COMFY_BROKER_SECRET,
    } },
  };
}
