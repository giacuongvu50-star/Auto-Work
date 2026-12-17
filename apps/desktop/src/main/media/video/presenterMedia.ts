import { dialog, nativeImage } from "electron";
import { readFileSync, statSync } from "node:fs";
import { basename } from "node:path";
import { randomUUID } from "node:crypto";

// Only files selected through the native dialog may be submitted to a provider.
const selected = new Map<string, { path: string; purpose: "portrait" | "cutaway"; profileId: string }>();
export async function pickPresenterMedia(purpose: "portrait" | "cutaway", profileId: string) {
  const result = await dialog.showOpenDialog({ title: purpose === "portrait" ? "选择自己的出镜肖像" : "选择操作界面与案例截图（按播放顺序）",
    properties: purpose === "portrait" ? ["openFile"] : ["openFile", "multiSelections"],
    filters: [{ name: "图片", extensions: ["jpg", "jpeg", "png", "webp"] }] });
  if (result.canceled) return [];
  if (result.filePaths.length > 8) throw new Error("一次最多选择 8 张案例截图");
  return result.filePaths.map(path => {
    if (statSync(path).size > 15 * 1024 * 1024) throw new Error("每张图片最多 15 MB");
    const image = nativeImage.createFromPath(path);
    const size = image.getSize();
    if (image.isEmpty() || size.width < 256 || size.height < 256 || size.width > 5760 || size.height > 5760 || size.width / size.height < .4 || size.width / size.height > 2.5) {
      throw new Error("请选择宽高 256 至 5760 像素、比例在 0.4 至 2.5 之间的图片");
    }
    const id = randomUUID(); selected.set(id, { path, purpose, profileId });
    return { id, name: basename(path) };
  });
}
export function presenterMediaBytes(id: string, purpose: "portrait" | "cutaway", profileId: string): Buffer {
  const media = selected.get(id);
  if (!media || media.purpose !== purpose || media.profileId !== profileId) throw new Error("请重新选择当前档案的出镜或案例素材");
  if (statSync(media.path).size > 15 * 1024 * 1024) throw new Error("素材已变化，请重新选择");
  // Convert to PNG so the provider receives a matching MIME, regardless of extension.
  const image = nativeImage.createFromBuffer(readFileSync(media.path));
  if (image.isEmpty()) throw new Error("无法读取所选图片");
  return image.toPNG();
}
