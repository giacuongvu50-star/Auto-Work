import { planningAdjustmentOptions, planningAdjustmentRequest, type Line } from '@gravity/core';
import { Button } from '@/components/ui/button';
import './direction-adjustment.css';

export default function DirectionAdjustment({ line, disabled, onSend, onClose }: {
  line: Line; disabled: boolean; onSend: (message: string) => void; onClose: () => void;
}) {
  return <section className="gravity-direction-adjustment" aria-labelledby="direction-adjustment-question">
    <header><h2 id="direction-adjustment-question">你想调整哪部分？</h2><Button variant="ghost" onClick={onClose}>收起选项</Button></header>
    <p>选一个想聊的地方，也可以直接在下方告诉我。</p>
    <div>{planningAdjustmentOptions(line).map(option => <Button key={option.id} variant="outline" disabled={disabled} onClick={() => onSend(planningAdjustmentRequest(line, option.id))}>{option.label}</Button>)}</div>
  </section>;
}
