import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { storageRoot } from '../config';
import type { ProductionJob } from '../contracts';
export async function artifactResponse(job: ProductionJob) {
  const artifact = job.result?.artifact;
  if (job.status !== 'succeeded' || !artifact || !new RegExp(`^${job.id}\\.(png|mp4)$`).test(artifact.filename)) return Response.json({ error: '结果尚未保存。' }, { status: 409 });
  const data = await readFile(path.join(storageRoot(), artifact.filename));
  if (data.length !== artifact.bytes || createHash('sha256').update(data).digest('hex') !== artifact.sha256) return Response.json({ error: '文件校验失败，请恢复已有结果。' }, { status: 503 });
  return new Response(data, { headers: { 'Content-Type': artifact.mime, 'Content-Length': String(data.length), 'Cache-Control': 'private, no-store', 'Content-Disposition': `attachment; filename="${artifact.filename}"`, 'X-Content-SHA256': artifact.sha256, 'X-Content-Type-Options': 'nosniff' } });
}
