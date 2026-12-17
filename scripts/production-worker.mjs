#!/usr/bin/env node
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { mkdir } from 'node:fs/promises';
const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
require('@next/env').loadEnvConfig(path.join(root,'apps/site'));
const target = path.join(root,'work/runtime/production/worker.cjs');
await mkdir(path.dirname(target), { recursive:true, mode:0o700 });
await require('esbuild').build({ entryPoints:[path.join(root,'scripts/production-worker-entry.ts')], outfile:target, bundle:true, platform:'node', format:'cjs', packages:'external', tsconfig:path.join(root,'apps/site/tsconfig.json'), logLevel:'warning' });
process.chdir(path.join(root,'apps/site'));
require(target);
