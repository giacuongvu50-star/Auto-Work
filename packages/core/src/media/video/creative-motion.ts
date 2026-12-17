/** 图片镜头的取景计算。预览和本地成片共用，不依赖播放器时钟。 */
export type CreativeMotion = 'auto' | 'still' | 'pan' | 'zoom';
export interface CreativeMotionGeometry {
  mode: Exclude<CreativeMotion, 'auto'>;
  width: number; height: number; x: number; startY: number; endY: number;
}
export function creativeVideoLayout(aspect?: 'square' | 'portrait') {
  const height = aspect === 'square' ? 720 : 1280;
  return { width: 720, height, media: { x: 40, y: height === 720 ? 170 : 210, width: 640, height: height === 720 ? 406 : 880 }, captionY: height === 720 ? 608 : 1122 };
}
export function creativeMotionGeometry(input: {
  width: number; height: number; viewportWidth: number; viewportHeight: number;
  motion?: CreativeMotion; framing?: 'full' | 'top' | 'middle';
}): CreativeMotionGeometry {
  const { width, height, viewportWidth: vw, viewportHeight: vh } = input;
  if ([width, height, vw, vh].some(n => !Number.isFinite(n) || n <= 0)) throw new Error('图片或取景尺寸无效');
  const tall = height * vw / width > vh * 1.15;
  const requested = input.motion ?? 'auto';
  const mode = requested === 'auto' ? (tall ? 'pan' : 'still') : requested;
  const focused = mode !== 'zoom' && tall && (mode === 'pan' || input.framing === 'top' || input.framing === 'middle');
  const scale = focused ? vw / width : Math.min(vw / width, vh / height);
  // 拉近从略小的完整画面开始，结束时也不裁掉文字或图表边缘。
  const w = width * scale, h = height * scale, overflow = Math.max(0, h - vh);
  const startY = focused ? (input.framing === 'middle' ? -overflow / 2 : 0) : (vh - h) / 2;
  const travel = mode === 'pan' && focused ? Math.min(vh * .38, overflow + startY) : 0;
  return { mode: mode === 'pan' && travel <= 0 ? 'still' : mode, width: w, height: h, x: (vw - w) / 2, startY, endY: startY - Math.max(0, travel) };
}
export function creativeMotionAt(geometry: CreativeMotionGeometry, progress: number) {
  const t = Math.max(0, Math.min(1, (progress - .22) / .58));
  const eased = 1 - (1 - t) ** 3;
  return { y: geometry.startY + (geometry.endY - geometry.startY) * eased, scale: geometry.mode === 'zoom' ? .965 + .035 * eased : 1 };
}
