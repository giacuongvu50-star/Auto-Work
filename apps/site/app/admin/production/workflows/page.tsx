import VedmaxGraph from '@/components/admin/VedmaxGraph';
import ProductionLayout from '@/components/admin/ProductionLayout';
import { readWorkflow } from '@/lib/admin/vedmaxOperations';
import { requireAdminSession } from '@/lib/admin/session';

export const dynamic = 'force-dynamic';
export const metadata = { title:'制作工作流 · Gravity 管理员', robots:{index:false,follow:false} };
export default async function WorkflowsPage() {
  const session=await requireAdminSession('/admin/production/workflows');
  const published = await readWorkflow();
  return <ProductionLayout active="workflows">
    <div className="production-heading"><h2>内容制作工作流</h2></div>
    <VedmaxGraph key={session.id+':'+published.revision} draftScope={session.draftScope??session.id} published={published}/>
  </ProductionLayout>;
}
