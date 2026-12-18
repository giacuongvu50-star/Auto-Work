import { dirname, join } from 'node:path';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

await build({
  entryPoints: [fileURLToPath(new URL('./src/platforms/embedded-receipt.ts', import.meta.url))],
  outfile: process.argv[2], bundle: true, format: 'iife', globalName: 'gravityReceipt',
  target: 'chrome120',
});

await build({
  entryPoints: [fileURLToPath(new URL('./src/platforms/embedded-xhs-draft.ts', import.meta.url))],
  outfile: join(dirname(process.argv[2]), 'embedded-xhs-draft.js'), bundle: true, format: 'iife',
  globalName: 'gravityXhsDraft', target: 'chrome120',
});
