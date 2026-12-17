import type { ContentFormat } from '@gravity/core';
import { Images, Video, FileText, MessageSquare } from 'lucide-react';
import './task-form.css';

export const TASK_FORMAT_LABELS: Record<ContentFormat, string> = { note:'多图', video_script:'视频', article:'长文', answer:'问答' };
export default function ContentFormatMark({ format }: { format:ContentFormat }) {
  const Icon = {note:Images,video_script:Video,article:FileText,answer:MessageSquare}[format];
  return <span className="gravity-content-format" data-format={format}><Icon size={16} aria-hidden="true"/>{TASK_FORMAT_LABELS[format]}</span>;
}
