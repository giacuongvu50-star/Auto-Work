import type { PublishCommand } from "../../../../packages/core/src/publishing/schedule/extension-publish";
import { waitForDom } from "./domWait";

// Cover controls are deliberately scoped: never fall back to the body image input.
// A platform redesign must stop the job instead of silently publishing without its cover.
function coverRoot(doc: Document): HTMLElement | null {
  // 2026-10-08 当前草稿页：发布设置 > label「添加封面」，其兄弟区域
  // 包含 label.UploadPicture-wrapper > input.UploadPicture-input。
  // 按固定字段名限定范围，避免依赖 css-* 哈希或命中正文上传控件。
  const fields = [...doc.querySelectorAll<HTMLLabelElement>("label")]
    .filter(label => (label.textContent ?? "").trim() === "添加封面")
    .map(label => label.parentElement)
    .filter((el): el is HTMLElement => !!el && el.getClientRects().length > 0 && !el.closest(".Editable"));
  const roots = [...new Set(fields)];
  if (roots.length) return roots.length === 1 ? roots[0]! : null;
  const legacy = [...doc.querySelectorAll<HTMLElement>(".WriteCover, .WriteCover-wrapper")]
    .filter(el => el.getClientRects().length && !el.parentElement?.closest(".WriteCover, .WriteCover-wrapper"));
  return legacy.length === 1 ? legacy[0]! : null;
}
function coverInput(doc: Document): HTMLInputElement | null {
  const root = coverRoot(doc);
  const inputs = root ? [...root.querySelectorAll<HTMLInputElement>('input[type="file"]')]
    .filter(input => !input.disabled && (!input.accept || /image|\.jpe?g|\.png/i.test(input.accept))) : [];
  return inputs.length === 1 ? inputs[0]! : null;
}
export async function waitForZhihuCoverInput(doc: Document): Promise<HTMLInputElement> {
  try {
    return await waitForDom(() => coverInput(doc), { root: doc, timeoutMs: 10_000, what: "zhihu-cover-input-pending" });
  } catch {
    throw new Error("未找到唯一的知乎文章封面上传控件（发布设置 → 添加封面），已停止发布");
  }
}
async function supportedCover(doc: Document, file: File): Promise<File> {
  if (["image/jpeg", "image/png"].includes(file.type)) return file;
  if (file.type !== "image/webp") throw new Error("知乎文章封面仅支持 JPEG、PNG 图片");
  // 素材库允许 WebP，知乎此入口只允许 JPEG/PNG；仅转换上传副本。
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 4096 / Math.max(bitmap.width, bitmap.height));
    const canvas = doc.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("无法转换知乎封面，请改选 PNG 或 JPEG 图片");
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error("知乎封面转换失败")), "image/png"));
    return new File([blob], file.name.replace(/\.[^.]+$/, "") + ".png", { type: "image/png" });
  } finally { bitmap.close(); }
}
function remoteCover(doc: Document): string | null {
  const root = coverRoot(doc);
  if (!root) return null;
  const urls = [...root.querySelectorAll<HTMLImageElement>("img")].map(img => img.getAttribute("src") ?? "");
  for (const el of [root, ...root.querySelectorAll<HTMLElement>("[style], .WriteCover-image")]) {
    const background = doc.defaultView?.getComputedStyle(el).backgroundImage ?? "";
    const url = background.match(/url\(["']?(.*?)["']?\)/)?.[1];
    if (url) urls.push(url);
  }
  const remote = [...new Set(urls.filter(url => /^(?:https:)?\/\//.test(url)))];
  return remote.length === 1 ? remote[0]! : null;
}
const confirmed = new WeakMap<Document, { executionId: string; url: string }>();

export function zhihuBodyMediaCount(command: PublishCommand): number {
  const index = command.articleCoverIndex;
  if (index === undefined) return command.images.length;
  if (!Number.isInteger(index) || index < 0 || index !== command.images.length - 1 || command.images[index]?.kind === "video") {
    throw new Error("知乎封面素材索引不合法，已停止发布");
  }
  return command.images.length - 1;
}

export async function uploadZhihuCover(doc: Document, command: PublishCommand, file: File): Promise<void> {
  confirmed.delete(doc);
  const input = await waitForZhihuCoverInput(doc);
  const before = remoteCover(doc);
  const data = new DataTransfer();
  data.items.add(await supportedCover(doc, file));
  input.files = data.files;
  input.dispatchEvent(new Event("change", { bubbles: true }));
  // If the platform asks for cropping, leave the choice to the user. The task waits
  // for the final remote cover rather than treating a blob preview as an upload.
  try {
    const url = await waitForDom(() => {
      const dialogs = [...doc.querySelectorAll<HTMLElement>('[role="dialog"], .Modal')]
        .filter(el => el.getClientRects().length);
      if (dialogs.some(el => /裁剪|封面/.test(el.textContent ?? ""))) return null;
      const current = remoteCover(doc);
      return current && current !== before ? current : null;
    }, { root: doc, timeoutMs: 120_000, what: "zhihu-cover-upload-pending" });
    confirmed.set(doc, { executionId: command.executionId, url });
  } catch {
    throw new Error("知乎封面尚未确认上传完成；如有裁剪窗口，请完成裁剪后继续。已停止发布，不会忽略所选封面");
  }
}
export function checkZhihuCover(doc: Document, command: PublishCommand): void {
  if (command.articleCoverIndex === undefined) return;
  const saved = confirmed.get(doc);
  if (!saved || saved.executionId !== command.executionId || saved.url !== remoteCover(doc)) {
    throw new Error("所选知乎封面尚未确认或已改变，已停止发布，请重新核对封面");
  }
}
