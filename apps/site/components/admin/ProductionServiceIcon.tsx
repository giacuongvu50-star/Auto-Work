import { Video, Image, AudioLines, ScanEye, Search, FileText, Images, Boxes } from 'lucide-react';
export type ServiceVisualKind = 'video' | 'image' | 'speech' | 'vision' | 'search' | 'text' | 'multi' | 'unknown';
const icons = { video: Video, image: Image, speech: AudioLines, vision: ScanEye, search: Search, text: FileText, multi: Images, unknown: Boxes };
/** Type uses color + a unique symbol; state has its own text and color. */
export default function ProductionServiceIcon({ kind, compact = false }: { kind: ServiceVisualKind; compact?: boolean }) {
  const Icon = icons[kind];
  return <span className={`production-service-icon${compact ? ' compact' : ''}`} data-service={kind} aria-hidden="true"><Icon size={compact ? 17 : 22} strokeWidth={1.8} /></span>;
}
