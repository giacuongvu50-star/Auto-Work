import { dialog, nativeImage } from "electron";
import { readFileSync, statSync } from "node:fs";
import { basename } from "node:path";
import { randomUUID } from "node:crypto";

// Keep selected bytes in memory: renderer cannot request arbitrary local files.
const references = new Map<string, { profileId: string; dataUrl: string }>();
const MAX_BYTES = 10 * 1024 * 1024;

export async function pickImageReference(profileId: string) {
  const result = await dialog.showOpenDialog({ title: "选择人物参考图（可选）", properties: ["openFile"], filters: [{ name: "图片", extensions: ["jpg", "jpeg", "png"] }] });
  if (result.canceled || !result.filePaths[0]) return null;
  const path = result.filePaths[0];
  const stat = statSync(path);
  if (!stat.isFile() || stat.size > MAX_BYTES) throw new Error("请选择不超过 10 MB 的 JPG 或 PNG 图片");
  const bytes = readFileSync(path);
  if (bytes.length > MAX_BYTES) throw new Error("参考图超过 10 MB，请缩小后重试");
  const isPng = bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
  const isJpeg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  if (!isPng && !isJpeg) throw new Error("参考图必须是有效的 JPG 或 PNG 图片");
  const image = nativeImage.createFromBuffer(bytes);
  if (image.isEmpty()) throw new Error("无法读取参考图，请换一张图片");
  const id = randomUUID();
  // Bound memory even if an old editor is closed without releasing its selection.
  while (references.size >= 16) references.delete(references.keys().next().value!);
  references.set(id, { profileId, dataUrl: `data:image/${isPng ? "png" : "jpeg"};base64,${bytes.toString("base64")}` });
  return { id, name: basename(path), preview: image.resize({ width: 240 }).toDataURL() };
}

export function imageReferenceData(id: string, profileId: string): string {
  const reference = references.get(id);
  if (!reference || reference.profileId !== profileId) throw new Error("参考图已失效或不属于当前工作空间，请重新选择");
  return reference.dataUrl;
}

export function releaseImageReference(id: string, profileId: string) {
  if (references.get(id)?.profileId === profileId) references.delete(id);
}
