// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { bilibiliPublishPage } from "./bilibili-publish";
import { pageFor } from "./publish-page";
import type { PublishCommand } from "../../../../packages/core/src/publishing/schedule/extension-publish";

const command = (images: PublishCommand["images"]): PublishCommand => ({
  jobId: "j", executionId: "e", channel: "bilibili", expectedAccountId: "12345678",
  title: "标题", body: "简介", images, bilibili: { category: "科技数码", declaration: "内容无需标注" }, hashtags: [],
});
const video = { name: "video.mp4", mime: "video/mp4", size: 100, kind: "video" as const };
const context = { creatorId: () => null };
afterEach(() => vi.unstubAllGlobals());

describe("B 站投稿页适配入口", () => {
  it("只认 B 站创作中心的视频投稿路径", () => {
    expect(pageFor("https://member.bilibili.com", "/platform/upload/video/frame")).toBe(bilibiliPublishPage);
    expect(pageFor("https://member.bilibili.com", "/platform/upload/video/frame/")).toBe(bilibiliPublishPage);
    expect(pageFor("https://www.bilibili.com", "/platform/upload/video/frame")).toBeNull();
    expect(pageFor("https://member.bilibili.com", "/platform/home")).toBeNull();
  });

  it("核对当前登录 mid 和真实视频上传入口", async () => {
    const sendMessage = vi.fn(async () => ({ mid: "12345678" }));
    vi.stubGlobal("chrome", { runtime: { sendMessage } });
    document.body.innerHTML = '<div class="bcc-upload-wrapper"><input type="file" accept=".mp4,.webm"></div>';
    await expect(bilibiliPublishPage.prepare(document, command([video]), context)).resolves.toBeUndefined();
    expect(sendMessage).toHaveBeenCalledExactlyOnceWith({ type: "BILIBILI_PUBLISH_IDENTITY" });
    expect(() => bilibiliPublishPage.check(document, command([video]), context)).toThrow(/已停止自动投稿/);
    expect(bilibiliPublishPage.submissionDone(document, "/platform/upload/video/frame")).toBe(false);
  });

  it("身份读不到或与目标账号不一致时立即停止", async () => {
    const sendMessage = vi.fn(async () => ({ mid: "87654321" }));
    vi.stubGlobal("chrome", { runtime: { sendMessage } });
    await expect(bilibiliPublishPage.prepare(document, command([video]), context)).rejects.toThrow(/账号不一致/);
    sendMessage.mockResolvedValue({ mid: null } as never);
    await expect(bilibiliPublishPage.prepare(document, command([video]), context)).rejects.toThrow(/没有可确认的登录 mid/);
  });

  it("拒绝图片任务、多个素材和不合法账号", async () => {
    await expect(bilibiliPublishPage.prepare(document, command([]), context)).rejects.toThrow(/需要一段/);
    await expect(bilibiliPublishPage.prepare(document, command([video, video]), context)).rejects.toThrow(/需要一段/);
    await expect(bilibiliPublishPage.prepare(document, { ...command([video]), expectedAccountId: "x" }, context)).rejects.toThrow(/mid 不合法/);
  });
});

/** 按实测 DOM 验证：上传按钮可用不等于视频完成；不能拿旧草稿或其它任务的视频放行。 */
describe("B 站上传与提交核对", () => {
  function form() {
    document.body.innerHTML = `<div class="bcc-upload-wrapper"><input type="file" accept=".mp4"></div>
      <input type="file" name="buploader" accept=".mp4">
      <div class="upload-queue"><div class="file-list"></div></div>
      <input placeholder="请输入稿件标题">
      <div class="ql-editor" contenteditable="true" data-placeholder="填写更全面的相关信息，让更多的人能找到你的视频吧"></div>
      <input placeholder="请选择符合您视频内容的创作声明" value="内容无需标注">
      <div class="video-human-type"><div class="select-controller"><p class="select-item-cont">科技数码</p></div></div>
      <div class="tag-container"><input placeholder="按回车键Enter创建标签"></div>
      <div class="cover-main"><div class="cover-img" style='background-image:url("https://archive.biliimg.com/bfs/archive/test.jpg")'></div></div>
      <div class="submit-container"><span class="submit-add">立即投稿</span></div>`;
    vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([{}] as never);
    const input = document.querySelector<HTMLInputElement>('input[type=file]')!;
    Object.defineProperty(input, 'files', { writable: true, value: [] });
    vi.stubGlobal('DataTransfer', class { files: File[] = []; items = { add: (file: File) => this.files.push(file) }; });
    input.addEventListener('change', () => {
      document.querySelector('.file-list')!.innerHTML = '<div class="file-item"><span class="title-text" title="video"></span><div class="file-item-content-status-text"><span class="success">上传完成</span></div><div class="file-item-content-progress-inner success"></div></div>';
    });
    Object.defineProperty(document, 'execCommand', { configurable: true, value: vi.fn((_action, _ui, text) => {
      document.querySelector('.ql-editor')!.textContent = text;
      return true;
    }) });
    return new File([new Uint8Array(100)], 'video.mp4', { type: 'video/mp4' });
  }
  const identityContext = { creatorId: () => '12345678' };
  afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

  it('上传器初始化期间出现验证，不再触发文件上传', async () => {
    const file = form();
    vi.useFakeTimers();
    const changed = vi.fn();
    document.querySelector('input[type=file]')!.addEventListener('change', changed);
    const filling = bilibiliPublishPage.fill(document, command([video]), [file], identityContext);
    const rejected = expect(filling).rejects.toThrow('B站要求安全验证');
    await vi.advanceTimersByTimeAsync(100);
    document.body.insertAdjacentHTML('beforeend', '<div class="sms-upstream-confirm">我已发送</div>');
    await vi.advanceTimersByTimeAsync(10_000);
    await rejected;
    expect(changed).not.toHaveBeenCalled();
  });

  it("本轮上传完成且内容一致时只返回按钮，不点击", async () => {
    const file = form();
    const click = vi.fn(); document.querySelector('.submit-add')!.addEventListener('click', click);
    vi.useFakeTimers();
    const filling = bilibiliPublishPage.fill(document, command([video]), [file], identityContext);
    await vi.advanceTimersByTimeAsync(10_500);
    await filling;
    vi.useRealTimers();
    expect(bilibiliPublishPage.check(document, command([video]), identityContext)).toBe(document.querySelector('.submit-add'));
    expect(click).not.toHaveBeenCalled();
    document.querySelector('.file-item-content-progress-inner')!.classList.remove('success');
    expect(() => bilibiliPublishPage.check(document, command([video]), identityContext)).toThrow(/未确认上传完成/);
  });

  it("等待平台异步创建上传器后才传入文件", async () => {
    const file = form();
    document.querySelector('input[name="buploader"]')!.remove();
    vi.useFakeTimers();
    const fill = bilibiliPublishPage.fill(document, command([video]), [file], identityContext);
    await vi.advanceTimersByTimeAsync(500);
    expect(document.querySelector('.file-item')).toBeNull();
    const uploader = document.createElement('input');
    uploader.type = 'file'; uploader.name = 'buploader'; uploader.accept = '.mp4';
    Object.defineProperty(uploader, 'files', { writable: true, value: [] });
    uploader.addEventListener('change', () => {
      document.querySelector('.file-list')!.innerHTML = '<div class="file-item"><span class="title-text" title="video"></span><div class="file-item-content-status-text"><span class="success">上传完成</span></div><div class="file-item-content-progress-inner success"></div></div>';
    });
    document.body.append(uploader);
    await vi.advanceTimersByTimeAsync(10_500);
    await fill;
    vi.useRealTimers();
    expect(document.querySelector('.file-item')).not.toBeNull();
  });

  it("拒绝不同任务、切换账号、标题截断和封面未落地", async () => {
    const file = form();
    const c = command([video]);
    vi.useFakeTimers();
    const filling = bilibiliPublishPage.fill(document, c, [file], identityContext);
    await vi.advanceTimersByTimeAsync(10_500);
    await filling;
    vi.useRealTimers();
    expect(() => bilibiliPublishPage.check(document, { ...c, executionId: 'other' }, identityContext)).toThrow(/未确认上传完成/);
    expect(() => bilibiliPublishPage.check(document, c, { creatorId: () => '999' })).toThrow(/账号不一致/);
    document.querySelector<HTMLInputElement>('input[placeholder="请输入稿件标题"]')!.value = '截断';
    expect(() => bilibiliPublishPage.check(document, c, identityContext)).toThrow(/标题/);
    document.querySelector<HTMLInputElement>('input[placeholder="请输入稿件标题"]')!.value = c.title;
    document.querySelector<HTMLElement>('.cover-img')!.style.backgroundImage = 'url("blob:https://member.bilibili.com/test")';
    expect(() => bilibiliPublishPage.check(document, c, identityContext)).toThrow(/封面/);
  });

  it("标签每次增删都重建节点时仍能清除推荐标签并保存任务标签", async () => {
    const file = form();
    let tags = ['生活记录', '记录', '剪辑'];
    const renderTags = () => {
      const container = document.querySelector('.tag-container')!;
      container.innerHTML = tags.map(tag => `<div class="label-item-v2-container"><p class="label-item-v2-content">${tag}</p><svg class="close"></svg></div>`).join('') + '<input placeholder="按回车键Enter创建标签">';
      container.querySelectorAll('.close').forEach((close, index) => close.addEventListener('click', () => {
        if (!close.isConnected) return;
        tags.splice(index, 1);
        renderTags();
      }));
      container.querySelector('input')!.addEventListener('keydown', event => {
        if ((event as KeyboardEvent).key !== 'Enter') return;
        tags.push((event.target as HTMLInputElement).value);
        renderTags();
      });
    };
    renderTags();
    const c = { ...command([video]), hashtags: ['#独立开发', '程序员日常'] };
    vi.useFakeTimers();
    const filling = bilibiliPublishPage.fill(document, c, [file], identityContext);
    await vi.advanceTimersByTimeAsync(10_500);
    await filling;
    vi.useRealTimers();
    expect(tags).toEqual(['独立开发', '程序员日常']);
    expect(bilibiliPublishPage.check(document, c, identityContext)).toBe(document.querySelector('.submit-add'));
  });

  it("不覆盖已有草稿，不接收与描述符不符的文件", async () => {
    const file = form();
    document.querySelector('.file-list')!.innerHTML = '<div class="file-item"></div>';
    await expect(bilibiliPublishPage.fill(document, command([video]), [file], identityContext)).rejects.toThrow(/已有视频/);
    await expect(bilibiliPublishPage.fill(document, command([video]), [new File(['x'], 'wrong.mp4', { type: 'video/mp4' })], identityContext)).rejects.toThrow(/素材不一致/);
  });
});

describe('B 站稿件回执', () => {
  const submittedAt = Date.parse('2026-10-06T11:39:03+08:00');
  const receiptCommand = { ...command([video]), submittedAt };
  const ctx = { creatorId: () => '12345678' };
  async function inspect(state = '已通过', group = 'pubed') {
    const { bilibiliManagePage } = await import('./bilibili-publish');
    history.replaceState({}, '', `/platform/upload-manager/article?group=${group}&page=1`);
    document.body.innerHTML = `<div class="split-item active"><a class="txt-item">${state} 1</a></div>
      <div class="article-card"><div class="meta-title"><a class="name" href="//www.bilibili.com/video/BV1ikHZ6LEYE/">标题</a></div>
      <div class="pubdate"><span class="date">2026年10月06日 11:39:03</span></div></div>`;
    vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([{}] as never);
    return { adapter: bilibiliManagePage, read: () => bilibiliManagePage.inspect(document, receiptCommand, ctx) };
  }
  afterEach(() => vi.restoreAllMocks());
  it('URL 已切换但激活筛选仍旧时，通过可见筛选控件切换且不重复点击', async () => {
    await inspect('进行中', 'pubed');
    const { selectBilibiliReceiptFilter } = await import('./bilibili-publish');
    document.body.insertAdjacentHTML('afterbegin', '<div class="split-item"><a class="txt-item">已通过 1</a></div>');
    const passed = document.querySelector<HTMLElement>('.split-item:not(.active) .txt-item')!;
    const click = vi.spyOn(passed, 'click').mockImplementation(() => {
      document.querySelector('.split-item.active')!.classList.remove('active');
      passed.parentElement!.classList.add('active');
    });
    selectBilibiliReceiptFilter(document);
    selectBilibiliReceiptFilter(document);
    expect(click).toHaveBeenCalledTimes(1);
  });
  it('服务端规范化的主域链接与 www 稿件链接匹配，但不同 BV 不匹配', async () => {
    const { adapter } = await inspect();
    expect(await adapter.inspect(document, { ...receiptCommand, noteUrl: 'https://bilibili.com/video/BV1ikHZ6LEYE' }, ctx)).toMatchObject({ phase: 'published' });
    expect(await adapter.inspect(document, { ...receiptCommand, noteUrl: 'https://bilibili.com/video/BV1kYpF6FEqw/' }, ctx)).toMatchObject({ pending: 'no-match' });
  });
  it('链接存在时仍根据同一列表的明确状态判定', async () => {
    expect(await (await inspect()).read()).toMatchObject({ phase: 'published', noteUrl: 'https://www.bilibili.com/video/BV1ikHZ6LEYE/' });
    expect(await (await inspect('进行中', 'is_pubing')).read()).toMatchObject({ phase: 'reviewing' });
    expect(await (await inspect('未通过', 'not_pubed')).read()).toMatchObject({ phase: 'needs_action' });
    expect(await (await inspect('进行中', 'pubed')).read()).toMatchObject({ pending: 'no-match' });
  });
  it('列表容器遗留 active 时，使用筛选链接的 current 标记', async () => {
    const { read } = await inspect('进行中', 'pubed');
    document.body.insertAdjacentHTML('afterbegin', '<div class="split-item"><a class="txt-item current">已通过 1</a></div>');
    expect(await read()).toMatchObject({ phase: 'published' });
  });
  it('旧作品、重复标题、草稿链接和账号切换都不能冒充成功', async () => {
    const { adapter, read } = await inspect();
    document.querySelector('.date')!.textContent = '2026年10月05日 11:39:03';
    expect(await read()).toMatchObject({ pending: 'no-match' });
    document.querySelector('.date')!.textContent = '2026年10月06日 11:39:03';
    document.querySelector('.article-card')!.insertAdjacentHTML('afterend', document.querySelector('.article-card')!.outerHTML);
    expect(await read()).toMatchObject({ pending: 'no-match' });
    document.querySelector('.article-card')!.remove();
    document.querySelector('a.name')!.setAttribute('href', '/platform/upload/video/frame?type=draft&draftId=3953925');
    expect(await read()).toMatchObject({ pending: 'no-match' });
    await expect(adapter.inspect(document, receiptCommand, { creatorId: () => '99' })).rejects.toThrow(/账号不一致/);
  });
});
