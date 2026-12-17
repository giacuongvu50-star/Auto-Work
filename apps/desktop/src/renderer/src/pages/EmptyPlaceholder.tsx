import { Sparkles } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

interface EmptyPlaceholderProps {
  title: string;
  description: string;
}

/** 空态占位页(技术方案 §3.11:无数据源页面先占位,不伪装有数据) */
export default function EmptyPlaceholder({ title, description }: EmptyPlaceholderProps) {
  return (
    <div className="mx-auto max-w-3xl px-8 py-16">
      <Card className="border-dashed">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <Sparkles className="size-5 text-[#7c3aed]" /> {title}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm leading-7 text-muted-foreground">{description}</p>
          <p className="mt-4 text-xs text-muted-foreground/70">当前为占位页,模块将在对应里程碑开放。</p>
        </CardContent>
      </Card>
    </div>
  );
}
