/**
 * 真实 Qwen 视觉调用（默认 skip）。
 *
 * 运行：GRAVITY_VISION_LIVE=1 npx vitest run apps/site/lib/ai/qwenVision.live.test.ts
 *
 * 使用本机 `apps/site/.env.local` 里的 DATABASE_URL / GRAVITY_AI_CONFIG_KEY，
 * 从服务端 `qwen` AI 服务配置取 Key；Key 不打印、不落盘。会消耗少量 Qwen 额度。
 *
 * 测试会渲染一张带已知「发布」按钮的页面，检查模型返回坐标是否落在按钮内，
 * 避免只验证「API 能通」而没验证定位准确。
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const live = process.env.GRAVITY_VISION_LIVE === '1';

/**
 * 真实调用会启动本机 Chrome。Windows/macOS/Linux 的默认安装位置不同，
 * 统一按 环境变量 → 平台默认目录 的顺序找；找不到就明确报错，不猜测。
 */
export function resolveLiveChrome(platform: string = process.platform, env: NodeJS.ProcessEnv = process.env): string {
  const explicit = env.GRAVITY_CHROME_PATH?.trim();
  if (explicit) return explicit;
  const windowsRoots = [
    env.PROGRAMFILES,
    env['PROGRAMFILES(X86)'],
    env.LOCALAPPDATA,
    env.SystemDrive && join(env.SystemDrive, 'Program Files'),
    env.SystemDrive && join(env.SystemDrive, 'Program Files (x86)'),
  ];
  const candidates = platform === 'win32'
    ? windowsRoots.filter((root): root is string => Boolean(root?.trim()))
        .map(root => join(root, 'Google', 'Chrome', 'Application', 'chrome.exe'))
    : platform === 'darwin'
      ? [
          '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
          join(homedir(), 'Applications/Google Chrome.app/Contents/MacOS/Google Chrome'),
        ]
      : ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/opt/google/chrome/chrome'];
  const found = candidates.find(path => existsSync(path));
  if (!found) throw new Error('未找到 Google Chrome；请用 GRAVITY_CHROME_PATH 指定可执行文件完整路径');
  return found;
}

/** 测试进程不经过 Next 运行时；手动加载 .env.local（只进 process.env，不打印）。 */
function loadLocalEnv(path: string) {
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const match = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
    if (!match) continue;
    const [, key, raw] = match;
    if (process.env[key]) continue;
    let value = raw.trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) value = value.slice(1, -1);
    process.env[key] = value;
  }
}

const FIXTURE = `<!doctype html><meta charset="utf-8">
<style>
  *{box-sizing:border-box}html,body{margin:0;width:100%;height:100%;font-family:"PingFang SC","Microsoft YaHei",sans-serif;background:#f6f7fb;color:#1f2329}
  header{height:64px;display:flex;align-items:center;padding:0 28px;background:#fff;border-bottom:1px solid #e6e8ee;font-weight:700}
  main{max-width:900px;margin:28px auto;background:#fff;border:1px solid #e6e8ee;border-radius:12px;padding:28px}
  h1{margin:0 0 20px;font-size:20px}
  label{display:block;margin:16px 0 6px;font-size:14px;color:#4b5563}
  input,textarea{width:100%;border:1px solid #d7dbe3;border-radius:8px;padding:12px;font-size:14px}
  textarea{height:150px;resize:none}
  .upload{margin-top:14px;height:120px;border:1px dashed #c7cbd5;border-radius:8px;display:flex;align-items:center;justify-content:center;color:#8a919f}
  .actions{display:flex;justify-content:flex-end;gap:12px;margin-top:24px}
  .ghost{background:#fff;border:1px solid #d7dbe3;color:#4b5563}
  button{height:40px;padding:0 22px;border-radius:8px;border:0;font-size:14px;cursor:pointer}
  #publish{background:#ff2442;color:#fff;font-weight:600}
</style>
<header>小红书 · 创作中心</header>
<main>
  <h1>发布笔记</h1>
  <label>标题</label><input placeholder="请输入标题">
  <label>正文</label><textarea placeholder="写点什么…"></textarea>
  <div class="upload">上传图文 / 图片</div>
  <div class="actions">
    <button class="ghost">取消</button>
    <button class="ghost">保存草稿</button>
    <button id="publish">发布</button>
  </div>
</main>`;

describe.skipIf(!live)('Qwen 视觉定位（真实服务）', () => {
  it('能定位渲染页面里的「发布」按钮', async () => {
    loadLocalEnv(resolve(process.cwd(), 'apps/site/.env.local'));
    const { resolveAIService } = await import('@/lib/ai/serviceConfig');
    const { requestVisionLocate, visionPocModel } = await import('@/lib/ai/qwenVision');
    const { chromium } = await import('playwright-core');

    const config = await resolveAIService('qwen');
    expect(config, '服务端 qwen AI 服务未配置或未启用').not.toBeNull();

    const browser = await chromium.launch({ executablePath: resolveLiveChrome(), headless: true });
    let image: Buffer;
    let viewport: { width: number; height: number };
    let publishBox: { x: number; y: number; width: number; height: number };
    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
      await page.setContent(FIXTURE, { waitUntil: 'load' });
      const box = await page.locator('#publish').boundingBox();
      if (!box) throw new Error('测试页面没有发布按钮');
      publishBox = box;
      viewport = page.viewportSize() ?? { width: 1280, height: 900 };
      image = await page.screenshot({ type: 'png' });
    } finally {
      await browser.close();
    }

    const results: { model: string; found: boolean; x?: number; y?: number; inside?: boolean; error?: string }[] = [];
    for (const model of ['qwen3-vl-plus', 'qwen3.8-omni-flash']) {
      process.env.GRAVITY_VISION_POC_MODEL = model;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 60_000);
      try {
        const result = await requestVisionLocate(config!.key, config!.baseUrl, {
          target: 'publish-button',
          image: {
            dataUrl: `data:image/png;base64,${image.toString('base64')}`,
            width: viewport.width,
            height: viewport.height,
          },
          viewport: { ...viewport, devicePixelRatio: 1 },
        }, controller.signal);
        const cssX = (result.x ?? -1) * viewport.width;
        const cssY = (result.y ?? -1) * viewport.height;
        const inside = !!result.found
          && cssX >= publishBox.x && cssX <= publishBox.x + publishBox.width
          && cssY >= publishBox.y && cssY <= publishBox.y + publishBox.height;
        results.push({ model, found: result.found, x: result.x, y: result.y, inside });
      } catch (error) {
        results.push({ model, found: false, error: error instanceof Error ? error.message : String(error) });
      } finally {
        clearTimeout(timer);
      }
    }
    delete process.env.GRAVITY_VISION_POC_MODEL;
    writeFileSync(join(tmpdir(), 'qwen-live-result.json'), JSON.stringify({ publishBox, results }, null, 2));
    console.log('[qwen-live]', JSON.stringify({ publishBox, results }));

    const preferred = results.find(result => result.model === 'qwen3-vl-plus');
    expect(preferred?.error, preferred?.error).toBeUndefined();
    expect(preferred?.found, 'qwen3-vl-plus 没有找到发布按钮').toBe(true);
    expect(preferred?.inside, 'qwen3-vl-plus 返回的坐标不在发布按钮内').toBe(true);
  }, 120_000);
});
