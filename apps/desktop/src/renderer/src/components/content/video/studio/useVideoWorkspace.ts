import { useEffect, useRef, useState } from 'react';
import type { GuidedVideoWorkspace } from '../../../../../../main/media/video/guidedVideo';

/** Serialize saves so a slow response cannot overwrite a more recent edit. */
export function useVideoWorkspace(taskId: string, enabled: boolean, value: GuidedVideoWorkspace) {
  const [status, setStatus] = useState('');
  const latest = useRef(value), pending = useRef(false), mounted = useRef(true);
  const tail = useRef<Promise<boolean>>(Promise.resolve(true));
  const serialized = JSON.stringify(value);
  const save = () => {
    if (!pending.current) return tail.current;
    const snapshot = latest.current;
    pending.current = false;
    tail.current = tail.current.catch(() => {}).then(async () => {
      try {
        await window.gravity.guidedVideo.saveWorkspace(taskId, snapshot);
        if (mounted.current && latest.current === snapshot) setStatus('已自动保存');
        return true;
      } catch {
        if (mounted.current && latest.current === snapshot) { pending.current = true; setStatus('保存失败，修改仍在当前页面'); }
        return false;
      }
    });
    return tail.current;
  };
  useEffect(() => {
    if (!enabled) return;
    latest.current = value; pending.current = true; setStatus('正在保存…');
    const timer = setTimeout(() => void save(), 500);
    return () => clearTimeout(timer);
  }, [enabled, serialized]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; void save(); }; }, [taskId]);
  return { status, save };
}
