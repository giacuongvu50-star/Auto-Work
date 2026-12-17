import { requireAdminSession } from '@/lib/admin/session';
import { getProductionHealthSummary, getProductionSnapshot } from '@/lib/admin/production';
import { productionFilter, type ProductionHealthSummary, type ProductionSnapshot } from '@/lib/admin/productionTypes';
import ProductionLayout from '@/components/admin/ProductionLayout';
import ProductionRequests from '@/components/admin/ProductionRequests';
import ProductionRefresh from '@/components/admin/ProductionRefresh';
export const dynamic = 'force-dynamic';
export const metadata = { title: '制作中心 · Gravity 管理员', robots: { index: false, follow: false } };

export default async function ProductionPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdminSession('/admin/production');
  const filter = productionFilter(await searchParams);
  let snapshot: ProductionSnapshot | undefined;
  let health: ProductionHealthSummary | null = null;
  try {
    [snapshot, health] = await Promise.all([
      getProductionSnapshot(filter),
      getProductionHealthSummary(24).catch(() => null),
    ]);
  } catch { /* Do not serialize database errors or present failure as zero records. */ }
  return <ProductionLayout active="requests">{snapshot ? <ProductionRequests key={`${filter.kind}:${filter.status}`} snapshot={snapshot} filter={filter} health={health} /> : <section className="production-empty" role="alert"><h2>暂时无法读取生成记录</h2><p>请检查数据库连接及迁移状态，然后重新读取。现有生成任务不会因此重新提交。</p><ProductionRefresh automatic={false} /></section>}</ProductionLayout>;
}
