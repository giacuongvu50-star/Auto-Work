import { useState } from 'react';
import { ArrowRight, CircleAlert } from 'lucide-react';
import { STRATEGY_CONFIRMATION_REQUEST } from '@gravity/core';
import './content-handoff.css';

/**
 * 行动卡因方向未确认被拒绝时，给用户一个可点的确认入口。
 * 点击后由合伙人保存/生成正式策略并确认，再继续整理同一张行动卡。
 */
export default function HandoffBlockedCard({ busy = false, onSend }: { busy?: boolean; onSend: (text: string) => void }) {
  const [sent, setSent] = useState(false);
  const disabled = busy || sent;
  return <section className="chat-content-handoff" aria-label="作品行动卡待确认方向">
    <header><CircleAlert size={18} aria-hidden="true" /><strong>还差一步：确认推广方向</strong></header>
    <p className="chat-content-handoff-hint">这张作品的信息已经保留。确认方向后，合伙人会把它保存为正式策略，并继续整理行动卡。</p>
    <div className="chat-content-handoff-actions">
      <button type="button" disabled={disabled} onClick={() => { if (sent) return; setSent(true); onSend(STRATEGY_CONFIRMATION_REQUEST); }}>
        {sent ? '已发送确认，等待合伙人继续…' : '确认这个方向，继续整理'}{!sent && <ArrowRight size={16} aria-hidden="true" />}
      </button>
    </div>
  </section>;
}
