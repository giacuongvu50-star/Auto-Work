import type { Channel } from "@gravity/core";
import { CHANNEL_LABELS, supportsMediaFormatChoice } from "@gravity/core";
import { Button } from "@/components/ui/button";

export type MediaFormat = "video_script" | "note";
export default function MediaFormatChoice({ channel, value, onChange, disabled = false }: {
  channel: Channel; value: MediaFormat | ""; onChange: (value: MediaFormat) => void; disabled?: boolean;
}) {
  if (!supportsMediaFormatChoice(channel)) return null;
  return <fieldset disabled={disabled} className="space-y-2">
    <legend className="text-sm font-medium">选择{CHANNEL_LABELS[channel]}创作形式</legend>
    <div className="flex gap-2">
      <Button type="button" variant={value === "video_script" ? "default" : "outline"} aria-pressed={value === "video_script"} onClick={() => onChange("video_script")}>生成视频</Button>
      <Button type="button" variant={value === "note" ? "default" : "outline"} aria-pressed={value === "note"} onClick={() => onChange("note")}>图文笔记</Button>
    </div>
    <p className="text-sm text-muted-foreground">{!value ? "先选择形式，再为任务准备文案和专用素材。" : value === "video_script" ? "先准备视频脚本，再生成成片。" : channel === "bilibili" ? "生成图文正文和配图；B站图文目前需在专栏投稿页手动发布。" : "生成图文配文和图片，不合成为视频。"}</p>
  </fieldset>;
}
