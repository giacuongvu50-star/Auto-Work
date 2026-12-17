import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

await build({
  entryPoints: [fileURLToPath(new URL('./src/platforms/embedded-receipt.ts', import.meta.url))],
  outfile: process.argv[2], bundle: true, format: 'iife', globalName: 'gravityReceipt',
  target: 'chrome120',
});
