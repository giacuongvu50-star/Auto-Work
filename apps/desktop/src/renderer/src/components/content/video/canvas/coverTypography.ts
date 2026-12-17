export type CoverTemplateId = 'xhs-bold' | 'magazine-card' | 'sticker-pop' | 'obsidian-editorial';
export type CoverTextPosition = 'top' | 'center' | 'bottom';

export interface CoverTypographyOptions {
  title: string;
  subtitle: string;
  badge: string;
  template: CoverTemplateId;
  position: CoverTextPosition;
  fontScale: number; // 0.8 ~ 1.3
}

export interface CoverTemplateSpec {
  id: CoverTemplateId;
  name: string;
  hint: string;
  swatch: string;
}

export const COVER_TEMPLATES: CoverTemplateSpec[] = [
  { id: 'xhs-bold', name: '小红书爆款大字', hint: '高亮角标 + 粗体白字 + 柔暗底衬', swatch: 'from-amber-400 to-rose-500' },
  { id: 'magazine-card', name: '杂志极简卡片', hint: '磨砂奶油卡片 + 深墨编辑体', swatch: 'from-stone-200 to-amber-100' },
  { id: 'sticker-pop', name: '高对比种草贴纸', hint: '亮色顶贴纸 + 描边大字 + 底色带', swatch: 'from-violet-500 to-fuchsia-500' },
  { id: 'obsidian-editorial', name: '暗调质感大片', hint: '黑金眉标 + 细分割线 + 高级留白', swatch: 'from-slate-800 to-amber-500' },
];

export const COVER_BADGE_PRESETS = ['实测干货', '效率翻倍', '保姆级教程', '避坑指南', '真实体验', '收藏备用'];

/** CJK/英文混排智能分行：按视觉宽度自动折行，避免单字孤立或溢出画框 */
export function wrapCoverLines(raw: string, maxUnitsPerLine = 10): string[] {
  const cleaned = raw.trim();
  if (!cleaned) return [];
  const paragraphs = cleaned.split(/\r?\n/);
  const lines: string[] = [];
  for (const para of paragraphs) {
    const text = para.trim();
    if (!text) continue;
    let cur = '';
    let units = 0;
    for (const ch of Array.from(text)) {
      const w = /[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/.test(ch) ? 1 : 0.56;
      if (units + w > maxUnitsPerLine && cur.length > 0) {
        lines.push(cur.trim());
        cur = ch;
        units = w;
      } else {
        cur += ch;
        units += w;
      }
    }
    if (cur.trim()) lines.push(cur.trim());
  }
  return lines.slice(0, 4);
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

const CJK_SANS = '"PingFang SC", "Microsoft YaHei", "Hiragino Sans GB", "Noto Sans CJK SC", system-ui, sans-serif';

/**
 * 1:1 封面排版渲染（预览与导出共用同一画布绘制逻辑，保证所见即所得）。
 * 默认按 3:4（1080×1440）标准小红书/抖音竖图输出；若原图比例不同仍做居中 cover 裁切。
 */
export function renderCoverTypographyToCanvas(
  canvas: HTMLCanvasElement,
  img: HTMLImageElement | null,
  opts: CoverTypographyOptions,
  width = 1080,
  height = 1440
): void {
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.clearRect(0, 0, width, height);

  // 1. 背景底图（居中 object-cover）
  if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
    const scale = Math.max(width / img.naturalWidth, height / img.naturalHeight);
    const drawW = img.naturalWidth * scale;
    const drawH = img.naturalHeight * scale;
    ctx.drawImage(img, (width - drawW) / 2, (height - drawH) / 2, drawW, drawH);
  } else {
    const bg = ctx.createLinearGradient(0, 0, width, height);
    bg.addColorStop(0, '#1e1b4b');
    bg.addColorStop(1, '#312e81');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);
  }

  const titleLines = wrapCoverLines(opts.title, opts.fontScale > 1.1 ? 8 : 10);
  const subLines = wrapCoverLines(opts.subtitle, 17).slice(0, 2);
  const badge = opts.badge.trim();
  const titleSize = Math.round(92 * opts.fontScale);
  const subSize = Math.round(38 * Math.min(1.15, Math.max(0.85, opts.fontScale)));
  const titleLineHeight = Math.round(titleSize * 1.2);
  const subLineHeight = Math.round(subSize * 1.45);
  const padX = 76;

  // 2. 顶部角标（非卡片模板放在左上角）
  if (badge && opts.template !== 'magazine-card') {
    ctx.save();
    ctx.font = `700 32px ${CJK_SANS}`;
    const textW = ctx.measureText(badge).width;
    const pillW = textW + 52;
    const pillH = 60;
    const bx = padX;
    const by = 68;
    drawRoundedRect(ctx, bx, by, pillW, pillH, 18);
    if (opts.template === 'xhs-bold') {
      ctx.fillStyle = '#FACC15';
      ctx.fill();
      ctx.fillStyle = '#18181B';
    } else if (opts.template === 'sticker-pop') {
      ctx.fillStyle = '#7C3AED';
      ctx.fill();
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 4;
      ctx.stroke();
      ctx.fillStyle = '#FFFFFF';
    } else {
      ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(251, 191, 36, 0.75)';
      ctx.lineWidth = 2.5;
      ctx.stroke();
      ctx.fillStyle = '#FCD34D';
    }
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText(badge, bx + 26, by + pillH / 2 + 1);
    ctx.restore();
  }

  // 计算文字块总高度与锚点 Y
  const blockHeight =
    titleLines.length * titleLineHeight +
    (subLines.length > 0 ? 28 + subLines.length * subLineHeight : 0);

  const anchorY =
    opts.position === 'top'
      ? 185
      : opts.position === 'center'
        ? Math.round((height - blockHeight) / 2)
        : height - blockHeight - 115;

  // 3. 按模板绘制渐变衬底与文字
  if (opts.template === 'magazine-card') {
    const cardPadX = 56;
    const cardPadY = 48;
    const badgeExtra = badge ? 54 : 0;
    const cardH = blockHeight + cardPadY * 2 + badgeExtra + 18;
    const cardY =
      opts.position === 'top'
        ? 110
        : opts.position === 'center'
          ? Math.round((height - cardH) / 2)
          : height - cardH - 76;
    const cardX = 56;
    const cardW = width - 112;

    ctx.save();
    ctx.shadowColor = 'rgba(15, 23, 42, 0.22)';
    ctx.shadowBlur = 36;
    ctx.shadowOffsetY = 14;
    drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 34);
    ctx.fillStyle = 'rgba(253, 251, 247, 0.92)';
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
    ctx.lineWidth = 3;
    ctx.stroke();

    let cursorY = cardY + cardPadY;
    if (badge) {
      ctx.font = `700 28px ${CJK_SANS}`;
      const bw = ctx.measureText(badge).width + 36;
      drawRoundedRect(ctx, cardX + cardPadX, cursorY, bw, 44, 12);
      ctx.fillStyle = '#18181B';
      ctx.fill();
      ctx.fillStyle = '#FEF3C7';
      ctx.textBaseline = 'middle';
      ctx.fillText(badge, cardX + cardPadX + 18, cursorY + 23);
      cursorY += 62;
    }

    ctx.font = `800 ${Math.round(titleSize * 0.86)}px ${CJK_SANS}`;
    ctx.fillStyle = '#18181B';
    ctx.textBaseline = 'top';
    for (const line of titleLines) {
      ctx.fillText(line, cardX + cardPadX, cursorY);
      cursorY += Math.round(titleLineHeight * 0.9);
    }

    if (subLines.length > 0) {
      cursorY += 12;
      ctx.fillStyle = 'rgba(24, 24, 27, 0.14)';
      ctx.fillRect(cardX + cardPadX, cursorY, 72, 4);
      cursorY += 20;
      ctx.font = `500 ${subSize}px ${CJK_SANS}`;
      ctx.fillStyle = '#475569';
      for (const line of subLines) {
        ctx.fillText(line, cardX + cardPadX, cursorY);
        cursorY += subLineHeight;
      }
    }
    ctx.restore();
    return;
  }

  // 非卡片模板：绘制定向暗角/衬底确保文字对比度
  ctx.save();
  if (opts.position === 'bottom') {
    const grad = ctx.createLinearGradient(0, height * 0.42, 0, height);
    grad.addColorStop(0, 'rgba(0, 0, 0, 0)');
    grad.addColorStop(0.55, opts.template === 'obsidian-editorial' ? 'rgba(9, 9, 11, 0.72)' : 'rgba(0, 0, 0, 0.56)');
    grad.addColorStop(1, opts.template === 'obsidian-editorial' ? 'rgba(9, 9, 11, 0.92)' : 'rgba(0, 0, 0, 0.82)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, height * 0.42, width, height * 0.58);
  } else if (opts.position === 'top') {
    const grad = ctx.createLinearGradient(0, 0, 0, height * 0.55);
    grad.addColorStop(0, 'rgba(0, 0, 0, 0.78)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height * 0.55);
  } else {
    const grad = ctx.createLinearGradient(0, anchorY - 120, 0, anchorY + blockHeight + 140);
    grad.addColorStop(0, 'rgba(0, 0, 0, 0)');
    grad.addColorStop(0.5, 'rgba(0, 0, 0, 0.62)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, anchorY - 120, width, blockHeight + 260);
  }

  let cursorY = anchorY;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.font = `900 ${titleSize}px ${CJK_SANS}`;

  for (let i = 0; i < titleLines.length; i += 1) {
    const line = titleLines[i];
    if (opts.template === 'sticker-pop') {
      ctx.lineJoin = 'round';
      ctx.lineWidth = 14;
      ctx.strokeStyle = 'rgba(24, 24, 27, 0.92)';
      ctx.strokeText(line, padX, cursorY);
      ctx.fillStyle = i === 0 ? '#FEF08A' : '#FFFFFF';
      ctx.fillText(line, padX, cursorY);
    } else if (opts.template === 'obsidian-editorial') {
      ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
      ctx.shadowBlur = 18;
      ctx.shadowOffsetY = 6;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(line, padX, cursorY);
    } else {
      // xhs-bold
      ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
      ctx.shadowBlur = 22;
      ctx.shadowOffsetY = 8;
      ctx.fillStyle = i === 0 && titleLines.length > 1 ? '#FEF08A' : '#FFFFFF';
      ctx.fillText(line, padX, cursorY);
    }
    cursorY += titleLineHeight;
  }

  if (opts.template === 'obsidian-editorial' && subLines.length > 0) {
    ctx.shadowColor = 'transparent';
    ctx.fillStyle = '#F59E0B';
    ctx.fillRect(padX, cursorY + 10, 96, 5);
    cursorY += 34;
  } else {
    cursorY += 20;
  }

  if (subLines.length > 0) {
    ctx.shadowColor = 'rgba(0, 0, 0, 0.6)';
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 3;
    ctx.font = `600 ${subSize}px ${CJK_SANS}`;
    if (opts.template === 'sticker-pop') {
      const subText = subLines.join(' ');
      const sw = Math.min(width - padX * 2, ctx.measureText(subText).width + 44);
      drawRoundedRect(ctx, padX, cursorY, sw, subSize + 26, 16);
      ctx.shadowColor = 'transparent';
      ctx.fillStyle = 'rgba(24, 24, 27, 0.84)';
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(subText, padX + 22, cursorY + 12, width - padX * 2 - 44);
    } else {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
      for (const line of subLines) {
        ctx.fillText(line, padX, cursorY);
        cursorY += subLineHeight;
      }
    }
  }
  ctx.restore();
}
