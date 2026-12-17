import type { ComplianceFinding, ComplianceGuidance, ContentVariant } from "../../types";

const MAX_VARIANTS = 20;
const MAX_TITLE = 200;
const MAX_BODY = 20_000;
const MAX_HASHTAGS = 50;

function normalizeGuidance(raw: unknown): ComplianceGuidance | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const guidance = raw as Record<string, unknown>;
  if (typeof guidance.signature !== "string" || guidance.signature.length > 64) return null;
  if (!Array.isArray(guidance.findings) || guidance.findings.length > 40) return null;
  const findings: ComplianceFinding[] = [];
  for (const rawFinding of guidance.findings) {
    if (!rawFinding || typeof rawFinding !== "object" || Array.isArray(rawFinding)) return null;
    const finding = rawFinding as Record<string, unknown>;
    const required: Array<[string, number]> = [
      ["id", 40], ["term", 120], ["location", 120], ["quote", 220],
      ["detail", 500], ["suggestion", 500],
    ];
    if (required.some(([key, max]) => typeof finding[key] !== "string" || (finding[key] as string).length > max)) return null;
    if (finding.kind !== "banned_word" && finding.kind !== "risky_claim") return null;
    if (finding.aiExplanation !== undefined && (typeof finding.aiExplanation !== "string" || finding.aiExplanation.length > 220)) return null;
    if (finding.aiRewrite !== undefined && (typeof finding.aiRewrite !== "string" || finding.aiRewrite.length > 180)) return null;
    if (finding.verdict !== undefined && !["appropriate", "suggestion", "risk", "uncertain"].includes(finding.verdict as string)) return null;
    findings.push({
      id: finding.id as string,
      kind: finding.kind,
      term: finding.term as string,
      location: finding.location as string,
      quote: finding.quote as string,
      detail: finding.detail as string,
      suggestion: finding.suggestion as string,
      ...(finding.aiExplanation === undefined ? {} : { aiExplanation: finding.aiExplanation as string }),
      ...(finding.aiRewrite === undefined ? {} : { aiRewrite: finding.aiRewrite as string }),
      ...(finding.verdict === undefined ? {} : { verdict: finding.verdict as ComplianceFinding["verdict"] }),
    });
  }
  return { signature: guidance.signature, findings };
}

/**
 * 逐元素校验并只保留白名单字段(issue #59)。
 * 只判 Array.isArray 的话,`[{}]` / 深层对象 / 超大 payload 都会原样落进 jsonb,
 * GET 回来后 `variants[0].title` 是 undefined,渲染层的兜底挡不住。
 */
export function normalizeVariants(raw: unknown, allowEmpty = false): { ok: true; value: ContentVariant[] } | { ok: false; reason: string } {
  if (!Array.isArray(raw) || (!allowEmpty && raw.length === 0)) return { ok: false, reason: "缺少 variants" };
  if (raw.length > MAX_VARIANTS) return { ok: false, reason: `variants 最多 ${MAX_VARIANTS} 条` };
  const value: ContentVariant[] = [];
  for (const [i, item] of raw.entries()) {
    const at = `variants[${i}]`;
    if (!item || typeof item !== "object" || Array.isArray(item)) return { ok: false, reason: `${at} 须为对象` };
    const v = item as Record<string, unknown>;
    if (typeof v.id !== "string" || !v.id) return { ok: false, reason: `${at}.id 须为非空字符串` };
    if (typeof v.title !== "string" || typeof v.body !== "string")
      return { ok: false, reason: `${at}.title / body 须为字符串` };
    if (v.title.length > MAX_TITLE || v.body.length > MAX_BODY)
      return { ok: false, reason: `${at} 标题或正文超长` };
    if (!Array.isArray(v.hashtags) || v.hashtags.length > MAX_HASHTAGS || v.hashtags.some((h) => typeof h !== "string"))
      return { ok: false, reason: `${at}.hashtags 须为字符串数组` };
    if (v.coverIdea !== undefined && typeof v.coverIdea !== "string")
      return { ok: false, reason: `${at}.coverIdea 须为字符串` };
    if (v.coverAssetId !== undefined && (typeof v.coverAssetId !== "string" || !v.coverAssetId.trim() || v.coverAssetId.length > 200)) return { ok: false, reason: `${at}.coverAssetId 须为图片素材编号` };
    if (v.notes !== undefined && typeof v.notes !== "string") return { ok: false, reason: `${at}.notes 须为字符串` };
    if (v.mediaKind !== undefined && v.mediaKind !== "images" && v.mediaKind !== "video")
      return { ok: false, reason: `${at}.mediaKind 不合法` };
    if (v.mediaPlan !== undefined && (!Array.isArray(v.mediaPlan) || v.mediaPlan.length > 6 || v.mediaPlan.some((scene) => typeof scene !== "string" || scene.length > 500)))
      return { ok: false, reason: `${at}.mediaPlan 须为最多 6 条画面说明` };
    let materialImages: ContentVariant["materialImages"];
    if (v.materialImages !== undefined) {
      if (!v.materialImages || typeof v.materialImages !== "object" || Array.isArray(v.materialImages)) return { ok: false, reason: `${at}.materialImages 不合法` };
      const binding = v.materialImages as Record<string, unknown>;
      if (typeof binding.body !== "string" || binding.body.length > MAX_BODY || !Array.isArray(binding.assetIds) || binding.assetIds.length > 50 || binding.assetIds.some(id => id !== null && (typeof id !== "string" || !id || id.length > 200))) return { ok: false, reason: `${at}.materialImages 须绑定正文与图片素材编号` };
      if (binding.body === v.body) materialImages = { body: v.body, assetIds: binding.assetIds as (string | null)[] };
    }
    const guidance = v.complianceGuidance === undefined ? undefined : normalizeGuidance(v.complianceGuidance);
    if (guidance === null) return { ok: false, reason: `${at}.complianceGuidance 不合法` };
    value.push({
      id: v.id,
      title: v.title,
      body: v.body,
      hashtags: v.hashtags as string[],
      ...(v.coverIdea === undefined ? {} : { coverIdea: v.coverIdea }),
      ...(v.coverAssetId === undefined ? {} : { coverAssetId: v.coverAssetId as string }),
      ...(v.notes === undefined ? {} : { notes: v.notes }),
      ...(v.mediaKind === undefined ? {} : { mediaKind: v.mediaKind as "images" | "video" }),
      ...(v.mediaPlan === undefined ? {} : { mediaPlan: v.mediaPlan as string[] }),
      ...(materialImages === undefined ? {} : { materialImages }),
      ...(guidance === undefined ? {} : { complianceGuidance: guidance }),
    });
  }
  return { ok: true, value };
}

/** 兼容旧记录的基础显示字段；只影响读取结果，不回写或改变原始版本。 */
export function readableVariants(raw: unknown): ContentVariant[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item, index) => {
    const v = item && typeof item === "object" && !Array.isArray(item) ? item : {};
    return {
      ...v,
      id: typeof v.id === "string" && v.id ? v.id : `legacy-${index}`,
      title: typeof v.title === "string" ? v.title : "",
      body: typeof v.body === "string" ? v.body : "",
      hashtags: Array.isArray(v.hashtags) ? v.hashtags.filter((tag: unknown) => typeof tag === "string") : [],
    };
  });
}
