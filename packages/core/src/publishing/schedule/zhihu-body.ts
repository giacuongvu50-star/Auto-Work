import { materialSlots } from "../../creative/materials/material-slots";

/** 知乎文章：小标题后紧接正文，素材紧接正文，段落之间最多一个空行。 */
export function formatZhihuBody(body: string): string {
  // 模型有时把一组前后对比图写进同一个素材标记。只有每项都明确是图片文件名时
  // 才拆成独立位置，避免把普通说明里的顿号误当成多张图。
  const expanded = body.replace(/\[素材([:：])([^\]\r\n]+)\]/g, (whole, colon: string, label: string) => {
    const names = label.split(/[、，,；;]/).map(name => name.trim());
    return names.length > 1 && names.every(name => /\.(?:png|jpe?g|webp|gif)$/i.test(name))
      ? names.map(name => `[素材${colon}${name}]`).join("\n") : whole;
  });
  const lines = expanded.replace(/\r\n?/g, "\n").split("\n");
  const result: string[] = [];
  let afterHeading = false;
  let afterMaterial = false;
  for (let index = 0; index < lines.length; index++) {
    const raw = lines[index]!.trimEnd();
    const text = raw.trim();
    if (!text) {
      if (!afterHeading && result.length && result.at(-1) !== "") result.push("");
      continue;
    }
    const markdownHeading = /^\s{0,3}#{1,6}[ \t]*(.+?)(?:[ \t]+#+)?$/.exec(raw);
    const next = lines.slice(index + 1).find(line => line.trim())?.trim();
    const isMaterial = materialSlots(text).length > 0 && /^[（(]?\[素材.*\][）)]?$/.test(text);
    const heading: boolean = !!markdownHeading || (!afterHeading && !isMaterial && text.length <= 30 &&
      !/[。！？；.!?;]$/.test(text) && !!next && !/^[(（]?\[素材/.test(next));
    if (isMaterial) {
      while (result.at(-1) === "") result.pop();
    } else if ((heading || afterMaterial) && result.length && result.at(-1) !== "") {
      result.push("");
    }
    result.push(markdownHeading ? markdownHeading[1]!.trim() : raw);
    afterHeading = heading;
    afterMaterial = isMaterial;
  }
  return result.join("\n").trim();
}
