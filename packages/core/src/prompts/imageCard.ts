import type { PlanTask } from "../types";

export interface ImageCardCopy {
  heading: string;
  takeaway: string;
  points: string[];
  showPoints?: boolean;
}

export function validateImageCard(value: unknown): ImageCardCopy {
  if (!value || typeof value !== "object") throw new Error("请填写图片标题、核心观点和要点");
  const card = value as ImageCardCopy;
  for (const [key, max] of [["heading", 40], ["takeaway", 90]] as const) {
    if (typeof card[key] !== "string" || !card[key].trim() || [...card[key]].length > max) throw new Error(`${key === "heading" ? "标题" : "核心观点"}应为 1–${max} 字`);
  }
  if (!Array.isArray(card.points) || card.points.length < 1 || card.points.length > 9 || card.points.some(point => typeof point !== "string" || !point.trim() || [...point].length > 70)) throw new Error("图片要点需要 1–9 条，每条不超过 70 字");
  if(card.showPoints !== undefined && typeof card.showPoints !== 'boolean')throw new Error('要点展示设置无效');
  const texts = [card.heading, card.takeaway, ...card.points];
  if (texts.some(text => !/[\u4e00-\u9fff]/.test(text))) throw new Error("标题、观点和每条要点都需要明确的中文说明");
  const all = texts.join("");
  if (!/[\u4e00-\u9fff]/.test(all) || (all.match(/[a-z]/gi)?.length ?? 0) > (all.match(/[\u4e00-\u9fff]/g)?.length ?? 0)) throw new Error("卡片文案需要以中文为主，可保留必要的技术名称");
  return {heading:card.heading.trim(),takeaway:card.takeaway.trim(),points:card.points.map(point=>point.trim()),...(card.showPoints!==undefined?{showPoints:card.showPoints}:{})};
}

export function fallbackImageCard(task: PlanTask, sourceText?: string, page?: { index: number; count: number }): ImageCardCopy {
  const facts = (sourceText ?? "").split(/[\n。；]/).map(text=>text.replace(/\[素材:[^\]]*\]/g, "").replace(/^(?:\d+秒钩子|口播|画面|标题|正文)\s*[:：]\s*/, "").trim()).filter(text=>text.length > 8 && text !== task.topic && /[\u4e00-\u9fff]/.test(text)).map(text=>text.slice(0,70));
  const cost = /小程序/.test(`${task.topic} ${sourceText ?? ""}`) && /费用|价格|多少钱|成本|预算/.test(`${task.topic} ${task.angle ?? ""}`);
  const index=page?.index ?? 0, last=!!page && index===page.count-1;
  const points=facts.length ? facts.slice(index % facts.length).concat(facts.slice(0,index % facts.length)).slice(0,3) : cost ? ["功能范围影响开发工作量", "接口集成与维护也需要评估", "先确认完整需求，再评估费用"] : [task.angle || task.topic];
  return {heading:(index===0 ? task.topic : last ? "先确认需求，再作决定" : points[0]).slice(0,40),takeaway:(cost ? index===0 ? "费用取决于要做什么，以及实现难度" : last ? "明确功能与边界，才能得到有依据的报价" : "把需求拆清楚，才能评估实际工作量" : task.angle || points[0]).slice(0,90),points};
}

/** Preserve source copy; only compact reader-facing lists are printed. Never truncate a directory. */
export function imageCardDisplayPoints(card: ImageCardCopy): string[] {
  if (!card.showPoints) return [];
  const points = card.points.map(point => point.replace(/^\s*(?:\d+[.．、)）]|[（(]\d+[）)]|[一二三四五六七八九十]+[、．.])(?=\s|[\u4e00-\u9fff])\s*/, "").trim());
  const production = /(?:机位|俯拍|特写|镜头|构图|无文字|不入画|不放进画面|由\s*card\s*呈现|手保持|手指悬停|密码与路径打码|总目录[:：]|本页展开[:：]|画面用|素材[:：])/i;
  if (points.some(point => !point || production.test(point))) return [];
  const limit = points.length <= 3 ? 24 : 16;
  if (points.length > 6 || points.some(point => [...point].length > limit) || points.reduce((n, point) => n + [...point].length, 0) > 80) return [];
  return points;
}
