'use client';
import { useFormStatus } from 'react-dom';
export default function ComfyDiagnosticButton({ ready }: { ready: boolean }) {
  const { pending } = useFormStatus();
  return <button className="production-button primary" disabled={!ready || pending} aria-busy={pending}>{pending ? '测试入队中…' : '运行免费连通测试'}</button>;
}
