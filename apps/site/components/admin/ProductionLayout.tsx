import Link from 'next/link';
import { Activity, Workflow, ShieldCheck, Settings2 } from 'lucide-react';
import type { ReactNode } from 'react';
import AdminShell from './AdminShell';
import '@/app/admin/production/production.css';

export default function ProductionLayout({ active, children }: { active: 'requests' | 'workflows' | 'services'; children: ReactNode }) {
  return <AdminShell section="production" eyebrow="" title="制作中心" subtitle="查看生成状态、成功计次和制作流程。管理员处理服务问题，创作方向由用户确认。">
    <div className="production-layout">
      <aside className="production-sidebar">
        <nav aria-label="制作中心导航">
          <Link href="/admin/production" aria-current={active === 'requests' ? 'page' : undefined}><Activity size={20} aria-hidden="true" />生成请求</Link>
          <Link href="/admin/production/workflows" aria-current={active === 'workflows' ? 'page' : undefined}><Workflow size={20} aria-hidden="true" />制作工作流</Link>
          <Link href="/admin/production/services" aria-current={active === 'services' ? 'page' : undefined}><Settings2 size={20} aria-hidden="true" />模型与服务</Link>
        </nav>
        <div className="production-privacy"><ShieldCheck size={20} aria-hidden="true" /><strong>仅查看运行信息</strong><p>不读取用户想法、参考素材或作品内容。内容授权支持尚未开放。</p></div>
      </aside>
      <div className="production-content">{children}</div>
    </div>
  </AdminShell>;
}
