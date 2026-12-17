'use client';
import { useEffect, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { RefreshCw } from 'lucide-react';

export default function ProductionRefresh({ automatic = true }: { automatic?: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  useEffect(() => {
    if (!automatic || pending) return;
    const timer = window.setInterval(() => {
      // Leave focus and open controls alone while the administrator is inspecting a request.
      if (document.visibilityState === 'visible' && !document.querySelector('.production-content details[open]') && !document.activeElement?.closest('.production-content :is(form,nav)')) {
        startTransition(() => router.refresh());
      }
    }, 30000);
    return () => window.clearInterval(timer);
  }, [automatic, pending, router]);
  return <button className="production-button" type="button" onClick={() => startTransition(() => router.refresh())} disabled={pending} aria-busy={pending}><RefreshCw size={17} aria-hidden="true" />{pending ? '刷新中…' : '刷新状态'}</button>;
}
