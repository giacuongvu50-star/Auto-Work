'use server';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { requireAdminSession } from './session';
import { audited, consoleActor } from './audit';
import { createDiagnostic } from '@/lib/production/jobs/jobs';
export async function runComfyDiagnostic() {
  await requireAdminSession('/admin/production/workflows');
  let outcome = 'queued';
  try { await audited(consoleActor(), 'production.diagnostic', 'comfy-local', createDiagnostic); }
  catch { outcome = 'unavailable'; }
  revalidatePath('/admin/production/workflows');
  redirect('/admin/production/workflows?diagnostic=' + outcome);
}
