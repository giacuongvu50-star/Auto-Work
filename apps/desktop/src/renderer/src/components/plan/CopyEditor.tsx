import { useState } from "react";
import { assessVariantCompliance, formatZhihuBody, type GeneratedContent, type PlanTask, type ContentVariant } from "@gravity/core";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { ZhihuImages } from "@/components/publish/ZhihuArticle";
import { remapMaterialImages } from "@/components/publish/materialImageBindings";

export default function CopyEditor({ taskId, content, variant, initialDraft, articleImages, onSaved, onCancel }: {
  taskId: string; content: GeneratedContent; variant: ContentVariant;
  initialDraft?: Pick<ContentVariant,"title"|"body"|"hashtags"|"coverIdea"|"mediaPlan">;
  articleImages?: ZhihuImages;
  onSaved: (content: GeneratedContent) => void; onCancel: () => void;
}) {
  const [title, setTitle] = useState(initialDraft?.title ?? variant.title);
  const [body, setBody] = useState(initialDraft?.body ?? variant.body);
  const [tags, setTags] = useState((initialDraft?.hashtags ?? variant.hashtags).join(" "));
  const [coverIdea, setCoverIdea] = useState(initialDraft?.coverIdea ?? variant.coverIdea ?? "");
  const [mediaPlan, setMediaPlan] = useState(initialDraft?.mediaPlan ?? variant.mediaPlan ?? []);
  const editMedia = initialDraft?.coverIdea !== undefined || initialDraft?.mediaPlan !== undefined;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  async function save() {
    if (saving || !title.trim() || !body.trim()) return;
    setSaving(true); setError("");
    try {
      const plan = await window.gravity.plan.get() as { tasks: PlanTask[] } | null;
      if (plan?.tasks.find(t => t.id === taskId)?.contentId !== content.id) throw new Error("任务内容已重新生成或档案已切换，请重新打开任务后修改");
      const latest = await window.gravity.content.get(content.id) as GeneratedContent | null;
      const current = latest?.variants.find(v => v.id === variant.id);
      if (!latest || !current) throw new Error("当前方案已不存在，请重新打开任务");
      if (current.coverIdea !== variant.coverIdea || JSON.stringify(current.mediaPlan) !== JSON.stringify(variant.mediaPlan) || current.title !== variant.title || current.body !== variant.body || JSON.stringify(current.hashtags) !== JSON.stringify(variant.hashtags)) throw new Error("此方案已在其他位置修改，请重新打开任务后编辑，避免覆盖");
      const updated: ContentVariant = { ...current, title: title.trim(), body: latest.channel === "zhihu" ? formatZhihuBody(body) : body.trim(), hashtags: tags.trim().split(/\s+/).filter(Boolean) };
      if (editMedia) { updated.coverIdea = coverIdea.trim(); updated.mediaPlan = mediaPlan.map(scene => scene.trim()).filter(Boolean); }
      if (latest.channel === "zhihu") {
        const binding = articleImages?.some(Boolean)
          ? { body: variant.body, assetIds: articleImages.map(image => image?.id ?? null) }
          : current.materialImages;
        if (binding) {
          const assetIds = remapMaterialImages(binding.body, updated.body, binding.assetIds).map(id => id ?? null);
          if (assetIds.some(Boolean)) updated.materialImages = { body: updated.body, assetIds };
          else delete updated.materialImages;
        }
      }
      delete updated.complianceGuidance; // 旧文案的 AI 说明不能沿用到新原文
      const variants = latest.variants.map(v => v.id === variant.id ? updated : v);
      const saved = await window.gravity.content.update(content.id, { variants, expectedRevision: latest.revision }) as { variants?: ContentVariant[]; revision?: string } | undefined;
      const reviewed = saved?.variants ?? variants;
      onSaved({ ...latest, revision: saved?.revision ?? latest.revision, variants: reviewed, compliance: assessVariantCompliance(reviewed.find(v => v.id === updated.id) ?? updated, latest.channel) });
    } catch (e) { setError(e instanceof Error ? e.message : "保存失败，请重试"); }
    finally { setSaving(false); }
  }
  return <div className="space-y-3 rounded-lg border border-primary/30 p-3">
    <label className="block space-y-1 text-sm"><span>标题</span><Input value={title} disabled={saving} onChange={e => setTitle(e.target.value)} /></label>
    <label className="block space-y-1 text-sm"><span>正文</span><Textarea rows={10} value={body} disabled={saving} onChange={e => setBody(e.target.value)} /></label>
    <label className="block space-y-1 text-sm"><span>话题（空格或换行分隔）</span><Textarea rows={2} value={tags} disabled={saving} onChange={e => setTags(e.target.value)} /></label>
    {editMedia && <fieldset className="space-y-3"><legend className="text-sm font-medium">同步优化的封面与画面构思</legend>
      <label className="block space-y-1 text-sm"><span>封面建议</span><Textarea rows={2} value={coverIdea} disabled={saving} onChange={e => setCoverIdea(e.target.value)}/></label>
      {mediaPlan.map((scene, i) => <label key={i} className="block space-y-1 text-sm"><span>画面 {i + 1}</span><Textarea rows={3} value={scene} disabled={saving} onChange={e => setMediaPlan(previous => previous.map((value, index) => index === i ? e.target.value : value))}/></label>)}
    </fieldset>}
    <p className="text-xs text-muted-foreground">保存后重新检查合规；仍有阻断问题时可以继续修改。修改不会改变已经提交到平台的作品。</p>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <div className="flex gap-2"><Button size="sm" disabled={saving || !title.trim() || !body.trim()} onClick={() => void save()}>{saving ? "正在保存…" : "保存并检查合规"}</Button><Button size="sm" variant="outline" disabled={saving} onClick={onCancel}>取消修改</Button></div>
  </div>;
}
