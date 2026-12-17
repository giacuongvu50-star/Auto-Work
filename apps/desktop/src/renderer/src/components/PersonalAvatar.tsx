import { useEffect, useRef, useState } from 'react';
import { Camera, Loader2, UserRound } from 'lucide-react';
import { Button } from '@/components/ui/button';
import './personal-avatar.css';

export default function PersonalAvatar() {
  const [avatar, setAvatar] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<'pick' | 'clear' | null>(null);
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);
  const lock = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    let active = true;
    void window.gravity.settings.avatar().then(result => {
      if (active) setAvatar(result.dataUrl);
    }).catch(() => {
      if (active) setMessage({ error: true, text: '头像读取失败，请点击更换头像重试' });
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; alive.current = false; };
  }, []);

  async function change(action: 'pick' | 'clear') {
    if (lock.current || loading) return;
    lock.current = true;
    setBusy(action);
    setMessage(null);
    try {
      const result = action === 'pick' ? await window.gravity.settings.pickAvatar() : await window.gravity.settings.clearAvatar();
      if (result && alive.current) {
        setAvatar(result.dataUrl);
        setMessage({ error: false, text: action === 'pick' ? '头像已保存' : '已恢复默认头像' });
      }
    } catch (error) {
      if (alive.current) setMessage({ error: true, text: error instanceof Error ? error.message : '头像保存失败，请重试' });
    } finally {
      lock.current = false;
      if (alive.current) setBusy(null);
    }
  }

  return <div className="gravity-settings-form-row personal-avatar-row">
    <div><strong>头像</strong><small>从本机选择图片后自动保存</small><small>JPG 或 PNG，最大 5 MB；居中裁剪为方形</small></div>
    <div className="personal-avatar-editor">
      <span className="personal-avatar-preview">{loading ? <Loader2 className="animate-spin" aria-label="正在读取头像" /> : avatar ? <img src={avatar} alt="当前账号头像" /> : <UserRound size={28} aria-label="默认头像" />}</span>
      <div className="personal-avatar-controls">
        <div className="personal-avatar-actions">
          <Button variant="outline" disabled={loading || !!busy} aria-busy={busy === 'pick'} onClick={() => void change('pick')}>{busy === 'pick' ? <Loader2 className="animate-spin" /> : <Camera />}{busy === 'pick' ? '选择并保存…' : '更换头像'}</Button>
          {avatar && <Button variant="ghost" disabled={loading || !!busy} aria-busy={busy === 'clear'} onClick={() => void change('clear')}>{busy === 'clear' && <Loader2 className="animate-spin" />}{busy === 'clear' ? '正在恢复…' : '恢复默认'}</Button>}
        </div>
        {message && <p className={message.error ? 'personal-avatar-message text-destructive' : 'personal-avatar-message text-muted-foreground'} role={message.error ? 'alert' : 'status'}>{message.text}</p>}
      </div>
    </div>
  </div>;
}
