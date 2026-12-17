import { useId } from "react";
import { Loader2, Sparkles } from "lucide-react";
import { copyGenerationChoices, buildCopyGenerationInstruction, type CopyGenerationContext } from "@gravity/core";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useWorkshopMemory } from "@/components/content/workspace/tasks/useWorkshopMemory";

export default function CopyGenerationGuide({ scope, busy, onGenerate, onCancel, context="product", hasCreativeIntent=false, error="" }: {
  context?:CopyGenerationContext; hasCreativeIntent?:boolean; error?:string;
  scope: string; busy: boolean; onGenerate: (instruction: string) => void; onCancel: () => void;
}) {
  const id = useId();
  const {approaches,lengths}=copyGenerationChoices(context);
  const memoryScope=`${scope}:${context}`;
  const [approach, setApproach] = useWorkshopMemory(`copy-guide:${memoryScope}:approach`, "", ["", ...approaches.map(c => c.id)]);
  const [length, setLength] = useWorkshopMemory(`copy-guide:${memoryScope}:length`, "", ["", ...lengths.map(c => c.id)]);
  const [note, setNote] = useWorkshopMemory(`copy-guide:${memoryScope}:note`);
  const instruction = buildCopyGenerationInstruction(approach, length, hasCreativeIntent?"":note, context);
  return <section className="copy-generation-guide" aria-label="生成要求调整" aria-busy={busy}>
    <fieldset disabled={busy}>
      <legend>{context==='video'?"视频怎么表达？":context==='personal'?"这篇怎么表达？":"这篇你想怎么介绍？"}</legend>
      <p>{hasCreativeIntent?"使用上方的创作想法；以下选项按需调整，不选也能生成。":"以下均为可选，不选也会按当前任务的主题生成。"}</p>
      <div className="copy-generation-approaches">{approaches.map(choice =>
        <button type="button" key={choice.id} aria-pressed={approach === choice.id}
          onClick={() => setApproach(approach === choice.id ? "" : choice.id)}>
          <strong>{choice.label}</strong><span>{choice.hint}</span>
        </button>
      )}</div>
    </fieldset>
    <fieldset disabled={busy}>
      <legend>{context==='video'?"视频时长":"内容篇幅"} <span className="text-sm font-normal text-muted-foreground">可选</span></legend>
      <div className="copy-generation-lengths">{lengths.map(choice =>
        <button type="button" key={choice.id} aria-pressed={length === choice.id}
          onClick={() => setLength(length === choice.id ? "" : choice.id)}>{choice.label}</button>
      )}</div>
    </fieldset>
    {!hasCreativeIntent&&<div className="copy-generation-note">
      <label htmlFor={id}>还有什么想法？<span>选填，可单独输入</span></label>
      <Textarea id={id} value={note} disabled={busy} maxLength={1200} rows={3}
        placeholder={context==='video'?"例如：用我的下班生活做素材，不露脸，保留环境声。":context==='personal'?"例如：写我独居生活中的小变化，像和朋友聊天。":"例如：像向朋友介绍一个新工具，简洁一点，不用总结适合谁。"}
        onChange={event => setNote(event.target.value)} />
      <p>补充要求优先。选择会记在本机的这个任务里，下次可继续修改。</p>
    </div>}
    {error && <div role="alert" className="rounded-md border border-red-200 bg-red-50 p-2.5 text-xs text-red-800">{error}</div>}
    <div className="flex flex-wrap gap-2">
      <Button size="sm" disabled={busy} onClick={() => onGenerate(instruction)}>
        {busy ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
        {busy ? "正在生成并审校…" : context==='video'?"生成脚本":"生成文案"}
      </Button>
      <Button size="sm" variant="outline" disabled={busy} onClick={onCancel}>取消</Button>
    </div>
  </section>;
}
