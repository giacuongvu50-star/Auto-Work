#!/usr/bin/env node
/** Start the pinned, isolated executor. Does not modify system Python or load third-party nodes. */
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { cp, mkdir } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { comfyLaunch } from './comfy-launch.mjs';
const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
require('@next/env').loadEnvConfig(path.join(root,'apps/site'));
const runtime = path.join(root,'work/runtime/comfyui');
const nodeDir = path.join(runtime,'custom_nodes/gravity');
await mkdir(nodeDir, { recursive:true });
await cp(path.join(root,'workflows/comfyui/gravity/__init__.py'),path.join(nodeDir,'__init__.py'));
const launch = comfyLaunch(runtime);
const child = spawn(launch.executable, launch.args, launch.options);
child.on('error', () => {
  console.error('无法启动 ComfyUI，请先按 workflows/comfyui/README.md 创建虚拟环境并安装依赖。');
  process.exitCode = 1;
});
for (const signal of ['SIGINT','SIGTERM']) process.on(signal,()=>child.kill(signal));
child.on('exit',code=>{process.exitCode=code??1;});
