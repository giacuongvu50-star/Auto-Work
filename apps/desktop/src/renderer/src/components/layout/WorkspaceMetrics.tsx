import type { ReactNode } from "react";
import { Activity } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";

export default function WorkspaceMetrics({ items }: { items: { label: string; value: ReactNode; note: string; icon?: ReactNode }[] }) {
  const tones = ["purple", "mint", "amber", "blue"];
  return <div className="gravity-metric-grid grid grid-cols-2 gap-4 xl:grid-cols-4">{items.map((item, index) => <Card key={item.label} className={`gravity-metric-card ${tones[index % tones.length]}`}><CardContent><span className="gravity-metric-symbol">{item.icon ?? <Activity className="size-4" />}</span><span className="gravity-metric-name">{item.label}</span><strong>{item.value}</strong><small>{item.note}</small></CardContent></Card>)}</div>;
}
