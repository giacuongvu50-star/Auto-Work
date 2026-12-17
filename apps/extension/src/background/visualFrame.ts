/** Compare only the intended target, so unrelated clocks/animations do not invalidate it. */
export function matchingPixels(before: Uint8ClampedArray, after: Uint8ClampedArray): boolean {
  if (before.length !== after.length || !before.length) return false;
  let changed = 0, total = 0;
  for (let i = 0; i < before.length; i += 4) {
    const difference = (Math.abs(before[i] - after[i]) + Math.abs(before[i + 1] - after[i + 1]) + Math.abs(before[i + 2] - after[i + 2])) / 3;
    total += difference;
    if (difference > 35) changed++;
  }
  const pixels = before.length / 4;
  return total / pixels < 8 && changed / pixels < .08;
}

export async function visualTargetUnchanged(before: string, after: string, x: number, y: number): Promise<boolean> {
  if (before === after) return true;
  async function crop(base64: string) {
    const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
    try {
      const canvas = new OffscreenCanvas(64, 40), context = canvas.getContext('2d');
      if (!context) throw Error('无法核对截图');
      const width = Math.min(bitmap.width, 128), height = Math.min(bitmap.height, 80);
      const left = Math.max(0, Math.min(bitmap.width - width, x * bitmap.width - width / 2));
      const top = Math.max(0, Math.min(bitmap.height - height, y * bitmap.height - height / 2));
      context.drawImage(bitmap, left, top, width, height, 0, 0, 64, 40);
      return context.getImageData(0, 0, 64, 40).data;
    } finally { bitmap.close(); }
  }
  return matchingPixels(await crop(before), await crop(after));
}
