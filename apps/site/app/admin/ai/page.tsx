import { redirect } from 'next/navigation';
export const dynamic = 'force-dynamic';
export const metadata = { title: '模型与服务 · Gravity 管理员', robots: { index: false, follow: false } };
/** Compatibility entry only. Configuration lives inside the production center. */
export default async function LegacyAIPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const sp = await searchParams, params = new URLSearchParams();
  if (sp.ok === 'saved') params.set('ok', 'saved');
  if (sp.error && ['input', 'storage', 'missing_key', 'conflict', 'save'].includes(sp.error)) params.set('error', sp.error);
  redirect('/admin/production/services' + (params.size ? `?${params}` : ''));
}
