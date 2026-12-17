// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { inspectPublish, inspectPublishWhenReady, verifyPublishAccount, checkPublish, preparePublish, imageFileInput, uploadedImageState, fillPublish } from "./xiaohongshu-publish";
import type { PublishCommand } from "../../../../packages/core/src/publishing/schedule/extension-publish";
const command: PublishCommand = { jobId: "j", executionId: "e", expectedAccountId: "a".repeat(24), title: "测试标题", body: "正文", images: [{ name: "a.png", mime: "image/png", size: 20 }], submittedAt: Date.now() };
const account = `<header><a href="https://www.xiaohongshu.com/user/profile/${"a".repeat(24)}">账号</a></header>`;
const card = (status: string, time = command.submittedAt!, title = command.title) => `<article data-note-id="${"b".repeat(24)}" data-publish-time="${time}"><span class="note-title">${title}</span><span class="note-status">${status}</span></article>`;
describe('图片编辑区与正文填写', () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); Reflect.deleteProperty(document, 'execCommand'); });
  it('编辑区每张图片计一次，不统计手机预览和嵌套成功标记', () => {
    document.body.innerHTML = '<div class="img-preview-area"><div class="pr" data-status="success"><img data-status="success"></div><div class="pr"></div></div><aside><img data-status="success"></aside>';
    expect(uploadedImageState(document)).toEqual({ count: 2, busy: false, failed: false, ambiguous: false });
  });
  it.each(['uploading', 'failed'])('图片卡片存在但 %s 时禁止提交', status => {
    document.body.innerHTML = account + `<div class="img-preview-area"><div class="pr" data-status="${status}"></div></div><input placeholder="标题" value="测试标题"><div class="ProseMirror" contenteditable="true">正文</div><button>发布</button>`;
    expect(() => checkPublish(document, command)).toThrow('图片尚未全部上传成功');
  });
  it.each(['aria-busy="true"', 'data-status="uploading"', 'data-status="failed"'])('图片编辑区自身标记 %s 时禁止提交', attribute => {
    document.body.innerHTML = account + `<div class="img-preview-area" ${attribute}><div class="pr"></div></div><input placeholder="标题" value="测试标题"><div class="ProseMirror" contenteditable="true">正文</div><button>发布</button>`;
    expect(() => checkPublish(document, command)).toThrow('图片尚未全部上传成功');
  });
  it('图片编辑区有歧义或数量不符时不提交', () => {
    for (const previews of ['<div class="img-preview-area"></div>', '<div class="img-preview-area"><div class="pr"></div><div class="pr"></div></div>', '<div class="img-preview-area"><div class="pr"></div></div><div class="img-preview-area"><div class="pr"></div></div>']) {
      document.body.innerHTML = account + previews + '<input placeholder="标题" value="测试标题"><div class="ProseMirror" contenteditable="true">正文</div><button>发布</button>';
      expect(() => checkPublish(document, command)).toThrow('图片尚未全部上传成功');
    }
  });
  it('两张缩略图就绪后无需后台定时器稳定期即可填写标题正文，提交检查使用同一证据', async () => {
    vi.useFakeTimers();
    document.body.innerHTML = account + '<input type="file" accept="image/*"><input placeholder="填写标题会有更多赞哦"><div class="ProseMirror" contenteditable="true"></div><button>发布</button>';
    const input = document.querySelector<HTMLInputElement>('input[type=file]')!;
    Object.defineProperty(input, 'files', { writable: true, value: null });
    vi.stubGlobal('DataTransfer', class { files: File[] = []; items = { add: (file: File) => this.files.push(file) }; });
    input.addEventListener('change', () => { document.body.insertAdjacentHTML('beforeend', '<div class="img-preview-area"><div class="pr"></div><div class="pr"></div></div>'); });
    const publish = vi.fn(); document.querySelector('button')!.addEventListener('click', publish);
    const twoImages = { ...command, images: [command.images[0], command.images[0]] };
    Object.defineProperty(document, 'execCommand', { configurable: true, value: (_name: string, _ui: boolean, html: string) => {
      document.querySelector('.ProseMirror')!.innerHTML = html; return true;
    } });
    const pending = fillPublish(document, twoImages, [new File(['a'], 'a.png'), new File(['b'], 'b.png')]);
    await vi.advanceTimersByTimeAsync(750); await pending;
    expect(document.querySelector<HTMLInputElement>('input[placeholder]')!.value).toBe(command.title);
    expect(document.querySelector('.ProseMirror')!.textContent).toBe(command.body);
    expect(checkPublish(document, twoImages).textContent).toBe('发布');
    expect(publish).not.toHaveBeenCalled();
  });
  it('填写后图片区短暂重绘时等待恢复，再允许提交前核对', async () => {
    vi.useFakeTimers();
    document.body.innerHTML = account + '<input type="file" accept=".jpg,.jpeg,.png,.webp"><input placeholder="填写标题会有更多赞哦"><div class="tiptap ProseMirror" contenteditable="true"></div><button>发布</button>';
    const input = document.querySelector<HTMLInputElement>('input[type=file]')!;
    Object.defineProperty(input, 'files', { writable: true, value: null });
    vi.stubGlobal('DataTransfer', class { files: File[] = []; items = { add: (file: File) => this.files.push(file) }; });
    input.addEventListener('change', () => {
      document.body.insertAdjacentHTML('beforeend', '<div class="img-preview-area"><div class="pr"></div><div class="pr"></div></div>');
      setTimeout(() => document.querySelector('.img-preview-area')!.setAttribute('aria-busy', 'true'), 200);
      setTimeout(() => document.querySelector('.img-preview-area')!.removeAttribute('aria-busy'), 800);
    });
    Object.defineProperty(document, 'execCommand', { configurable: true, value: (_name: string, _ui: boolean, html: string) => {
      document.querySelector('.ProseMirror')!.innerHTML = html; return true;
    } });
    const twoImages = { ...command, images: [command.images[0], command.images[0]] };
    const pending = fillPublish(document, twoImages, [new File(['a'], 'a.png'), new File(['b'], 'b.png')]);
    await vi.advanceTimersByTimeAsync(600);
    expect(document.querySelector('.img-preview-area')?.getAttribute('aria-busy')).toBe('true');
    await vi.advanceTimersByTimeAsync(300); await pending;
    expect(checkPublish(document, twoImages).textContent).toBe('发布');
  });
});
describe("小红书发布页面证据", () => {
  beforeEach(() => { document.body.innerHTML = account; });
  it('回执账号证据尚未加载时等待，加载后读取；账号冲突不伪装成加载', () => {
    document.body.innerHTML = card('已发布');
    let identity: string | null = null;
    // 身份没读到**就是**「等一下就好」,所以值仍是 identity —— 但把 `PublishPageLoading`
    // 那句能指出下一步的话一起带出去:原先这个 catch 把它丢了,编排层只剩一句通用的
    // 「当前账号身份尚未就绪」,用户不知道该刷新页面还是该重装插件。
    expect(inspectPublishWhenReady(document, command, () => identity)).toEqual({
      pending: 'identity',
      detail: '尚未读取到创作者当前账号 ID；请重新加载新版插件，并关闭此页后从 Gravity 重新发起发布',
    });
    identity = command.expectedAccountId;
    expect(inspectPublishWhenReady(document, command, () => identity)).toMatchObject({ phase: 'published' });
    identity = 'c'.repeat(24);
    expect(() => inspectPublishWhenReady(document, command, () => identity)).toThrow('不一致');
    document.body.innerHTML = '<p>安全验证</p>';
    expect(() => inspectPublishWhenReady(document, command, () => null)).toThrow('验证');
  });
  it("只接受匹配当前任务的单篇作品状态", () => {
    document.body.innerHTML += card("审核中");
    expect(inspectPublish(document, command)?.phase).toBe("reviewing");
    document.body.innerHTML = account + card("已发布");
    expect(inspectPublish(document, command)?.noteUrl).toContain("b".repeat(24));
  });
  it("不把全局页签、旧作品、重复标题卡片或提交成功当成发布成功", () => {
    for (const html of ['<nav>已发布</nav><p>提交成功</p>', card("已发布", command.submittedAt! - 86400000), card("已发布") + card("已发布"), card("提交成功")]) {
      document.body.innerHTML = account + html;
      expect(inspectPublish(document, command)).toBeNull();
    }
  });
  it("账号不明、账号切换或验证码时停止", () => {
    document.body.innerHTML = "<p>安全验证</p>";
    expect(() => verifyPublishAccount(document, command.expectedAccountId)).toThrow();
    document.body.innerHTML = account;
    expect(() => verifyPublishAccount(document, "c".repeat(24))).toThrow();
  });
  it("已确认作品ID可在长时间审核后继续核对，隐藏卡片不作为回执", () => {
    document.body.innerHTML = account + card("已发布", command.submittedAt! + 86400000);
    expect(inspectPublish(document, { ...command, noteUrl: `https://www.xiaohongshu.com/explore/${"b".repeat(24)}` })?.phase).toBe("published");
    document.body.innerHTML = account + `<div style="display:none">${card("已发布")}</div>`;
    expect(inspectPublish(document, command)).toBeNull();
  });
  it("上传未完成或正文未保存时不会取得发布按钮", () => {
    document.body.innerHTML += '<input placeholder="标题" value="测试标题"><div class="tiptap" contenteditable="true">正文</div><button>发布</button>';
    expect(() => checkPublish(document, command)).toThrow("图片");
    document.body.innerHTML += '<img data-testid="uploaded-image">';
    expect(checkPublish(document, command).textContent).toBe("发布");
    document.querySelector(".tiptap")!.textContent = "未保存正文";
    expect(() => checkPublish(document, command)).toThrow("编辑器");
  });
});


describe("发布页面延迟加载", () => {
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); Reflect.deleteProperty(document, 'elementFromPoint'); });
  function rect(element: Element, left: number, width = 80) {
    vi.spyOn(element, 'getClientRects').mockReturnValue([new DOMRect(left, 10, width, 30)] as unknown as DOMRectList);
  }
  function hitTest(fn: (x: number, y: number) => Element | null) {
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: fn });
  }
  it.each(['offscreen', 'zero', 'transparent', 'covered', 'inert'])("排除不可点击的同名副本：%s", async kind => {
    vi.useFakeTimers();
    document.body.innerHTML = account + '<div id="copy">上传图文</div><div id="real">上传图文</div><aside id="cover"></aside>';
    const copy = document.querySelector<HTMLElement>('#copy')!;
    const real = document.querySelector<HTMLElement>('#real')!;
    rect(copy, kind === 'offscreen' ? -1000 : 10, kind === 'zero' ? 0 : 80); rect(real, 200);
    if (kind === 'transparent') copy.style.opacity = '0';
    if (kind === 'inert') copy.setAttribute('inert', '');
    hitTest(x => x >= 200 ? real : kind === 'covered' ? document.querySelector('#cover') : copy);
    const copyClick = vi.fn(); copy.addEventListener('click', copyClick);
    const realClick = vi.fn(() => { document.body.innerHTML += '<input type="file" accept="image/*">'; });
    real.addEventListener('click', realClick);
    const pending = preparePublish(document, command);
    await vi.advanceTimersByTimeAsync(500); await pending;
    expect(realClick).toHaveBeenCalledTimes(1); expect(copyClick).not.toHaveBeenCalled();
  });
  it("无预设 class 的 div 页签及拆分文字可以切换，忽略隐藏副本", async () => {
    vi.useFakeTimers();
    document.body.innerHTML = account + '<input type="file" accept="video/*"><div hidden>上传图文</div><div class="new-layout"><strong>上传</strong> 图文</div>';
    const click = vi.fn(() => { document.body.innerHTML += '<input type="file" accept="image/*">'; });
    document.querySelector('.new-layout')!.addEventListener('click', click);
    const pending = preparePublish(document, command);
    await vi.advanceTimersByTimeAsync(500); await pending;
    expect(click).toHaveBeenCalledTimes(1);
  });
  it("真实页面的屏幕外图文副本与透明点击代理不遮蔽正常页签", async () => {
    document.body.innerHTML = account + '<div class="header-tabs">'
      + '<div class="creator-tab" style="position:absolute;left:-9999px"><span>上传图文</span></div>'
      + '<div class="creator-tab" button-hp-installed="1" data-hp-kind="creator-tab-上传图文" aria-hidden="true"><span>上传图文</span></div>'
      + '<div class="creator-tab" data-hp-bound="1"><span>上传图文</span></div></div>';
    const labels = [...document.querySelectorAll<HTMLElement>('.creator-tab span')];
    rect(labels[0], -9999); rect(labels[2], 100);
    const proxy = document.querySelector<HTMLElement>('[button-hp-installed]')!;
    hitTest(() => proxy);
    const click = vi.fn(() => { document.body.innerHTML += '<input type="file" accept="image/*">'; });
    labels[2].parentElement!.addEventListener('click', click);
    await preparePublish(document, command);
    expect(click).toHaveBeenCalledTimes(1);
  });
  it.each(["上传图片", "发布图文", "图文笔记", "图文"])("图文入口文案变化为 %s 时仍可切换", async label => {
    document.body.innerHTML = account + `<div role="tab">上传视频</div><div role="tab">${label}</div>`;
    const tab = [...document.querySelectorAll<HTMLElement>('[role="tab"]')][1];
    const click = vi.fn(() => { document.body.innerHTML += '<input type="file" accept="image/*">'; });
    tab.addEventListener("click", click);
    await preparePublish(document, command);
    expect(click).toHaveBeenCalledTimes(1);
  });
  it("只有侧栏文字叫图文笔记时不误点", async () => {
    vi.useFakeTimers();
    document.body.innerHTML = account + '<aside><div>图文笔记</div></aside>';
    const click = vi.fn(); document.querySelector('aside div')!.addEventListener('click', click);
    const pending = expect(preparePublish(document, command)).rejects.toThrow('未找到可点击的上传图文入口');
    await vi.advanceTimersByTimeAsync(15500); await pending;
    expect(click).not.toHaveBeenCalled();
  });
  it("发布控件位于唯一同源内嵌页时在内嵌页切换图文入口", async () => {
    document.body.innerHTML = account + '<iframe></iframe>';
    const inner = document.querySelector('iframe')!.contentDocument!;
    inner.body.innerHTML = '<button role="tab">上传视频</button><button role="tab">上传图文</button>';
    const tab = [...inner.querySelectorAll<HTMLButtonElement>('button')][1];
    const click = vi.fn(() => { inner.body.innerHTML += '<input type="file" accept="image/*">'; });
    tab.addEventListener('click', click);
    await preparePublish(document, command);
    expect(click).toHaveBeenCalledTimes(1);
    expect(imageFileInput(inner)).not.toBeNull();
    expect(imageFileInput(document)).toBeNull();
  });
  it("同源内嵌页的标题、正文、图片和发布按钮在提交前一起核对", () => {
    document.body.innerHTML = account + '<iframe></iframe>';
    const inner = document.querySelector('iframe')!.contentDocument!;
    inner.body.innerHTML = '<input type="file" accept="image/*"><div class="img-preview-area"><div class="pr"></div></div><input placeholder="标题" value="测试标题"><div class="tiptap" contenteditable="true">正文</div><button>发布</button>';
    expect(checkPublish(document, command).textContent).toBe('发布');
  });
  it("图片仍在内嵌页、上传后的标题正文出现在外层页面时重新定位表单", () => {
    document.body.innerHTML = account + '<iframe></iframe><input placeholder="标题" value="测试标题"><div class="tiptap" contenteditable="true">正文</div><button>发布</button>';
    const inner = document.querySelector('iframe')!.contentDocument!;
    inner.body.innerHTML = '<input type="file" accept="image/*"><div class="img-preview-area"><div class="pr"></div></div>';
    expect(checkPublish(document, command).textContent).toBe('发布');
  });
  it("同名入口有歧义时不点击，并给出实际诊断", async () => {
    vi.useFakeTimers();
    document.body.innerHTML = account + '<div>上传图文</div><div>上传图文</div>';
    const tabs = [...document.querySelectorAll('div')];
    rect(tabs[0], 10); rect(tabs[1], 200);
    hitTest(x => x >= 200 ? tabs[1] : tabs[0]);
    const click = vi.fn(); document.querySelectorAll('div').forEach(tab => tab.addEventListener('click', click));
    const pending = expect(preparePublish(document, command)).rejects.toThrow('发现 2 处上传图文入口');
    await vi.advanceTimersByTimeAsync(15500); await pending;
    expect(click).not.toHaveBeenCalled();
  });
  it("点击未生效不重复点击，提示与未找到页签区分", async () => {
    vi.useFakeTimers();
    document.body.innerHTML = account + '<div>上传图文</div><input type="file" accept="video/*">';
    const click = vi.fn(); document.querySelector('div')!.addEventListener('click', click);
    const pending = expect(preparePublish(document, command)).rejects.toThrow('已点击上传图文');
    await vi.advanceTimersByTimeAsync(15500); await pending;
    expect(click).toHaveBeenCalledTimes(1);
  });
  it("只有视频 input 时必须切换图文，支持隐藏的图片 input", async () => {
    vi.useFakeTimers();
    document.body.innerHTML = account + '<input type="file" accept="video/*"><button role="tab"><span>上传图文</span></button>';
    const click = vi.fn(() => { document.body.innerHTML += '<div><input type="file" style="display:none" accept=".jpg,.png,.webp"></div>'; });
    document.querySelector("button")!.addEventListener("click", click);
    const pending = preparePublish(document, command);
    await vi.advanceTimersByTimeAsync(500); await pending;
    expect(click).toHaveBeenCalledTimes(1);
    expect(imageFileInput(document)?.accept).toBe(".jpg,.png,.webp");
  });
  it("不选择隐藏面板、多义或未声明类型的上传控件", () => {
    for (const html of ['<div hidden><input type="file" accept="image/*"></div>', '<input type="file">', '<input type="file" accept="image/*"><input type="file" accept="image/png">', '<input type="file" accept="video/*,image/*">']) {
      document.body.innerHTML = html; expect(imageFileInput(document)).toBeNull();
    }
  });
  it("没有主页链接时使用当前创作者 ID，变化后停止", async () => {
    document.body.innerHTML = '<header>凯子在扫街</header><input type="file" accept="image/*">';
    let currentId: string | null = command.expectedAccountId;
    await expect(preparePublish(document, command, () => currentId)).resolves.toBeUndefined();
    currentId = "c".repeat(24);
    expect(() => verifyPublishAccount(document, command.expectedAccountId, () => currentId)).toThrow("不一致");
    currentId = null;
    expect(() => verifyPublishAccount(document, command.expectedAccountId, () => currentId)).toThrow("当前账号 ID");
  });
  it("接口 ID 与可见主页证据冲突时不授权", () => {
    document.body.innerHTML = account;
    expect(() => verifyPublishAccount(document, "c".repeat(24), () => "c".repeat(24))).toThrow("冲突");
  });
  it("脚本已连接而账号尚未渲染时等待，加载后继续", async () => {
    vi.useFakeTimers(); document.body.innerHTML = "<div>加载中</div>";
    const pending = preparePublish(document, command);
    setTimeout(() => { document.body.innerHTML = account + '<input type="file" accept="image/png">'; }, 1000);
    await vi.advanceTimersByTimeAsync(1250);
    await expect(pending).resolves.toBeUndefined();
  });
  it("图文入口延迟出现时只切换一次页签", async () => {
    vi.useFakeTimers(); document.body.innerHTML = account + '<button role="tab">上传图文</button>';
    const click = vi.fn(() => setTimeout(() => { document.body.innerHTML += '<input type="file" accept="image/png">'; }, 1000));
    document.querySelector("button")!.addEventListener("click", click);
    const pending = preparePublish(document, command);
    await vi.advanceTimersByTimeAsync(1500); await pending;
    expect(click).toHaveBeenCalledTimes(1);
  });
  it("已渲染账号不匹配立即停止，不继续等待或上传", async () => {
    document.body.innerHTML = account;
    await expect(preparePublish(document, { ...command, expectedAccountId: "c".repeat(24) })).rejects.toThrow("不一致");
  });
});

describe('创作者可见列表回执', () => {
  const publishedTitle = '3个废片原因 我用AI一张张救回来';
  const submitted = { ...command, title: publishedTitle, submittedAt: Date.parse('2026-09-16T10:01:45+08:00') };
  const item = (status = '审核中', date = '2026-09-16 10:01', title = publishedTitle) => `<section><img src="cover.png"><div><span>${status}</span><strong>${title}</strong><p>${date}</p></div></section>`;
  it('无 ID、无日期属性也可回传精确匹配的审核状态', () => {
    document.body.innerHTML = account + '<nav>已发布 审核中 未通过</nav>' + item() + item('', '2026-09-12 17:28', '另一篇作品');
    expect(inspectPublish(document, submitted)).toEqual({ phase: 'reviewing', message: '审核中' });
    expect(inspectPublish(document, { ...submitted, title: '新手修图3个废片原因：AI一键拯救前后对比' })).toBeNull();
  });
  it.each([
    item() + item(), item('', '2026-09-16 10:01'), item('已发布'), item('审核中', '2026-09-15 10:01'),
    item('审核中', '2026-02-30 10:01'), item('审核中</span><span>已发布'),
    `<nav>审核中</nav>${item('')}`,
  ])('不把缺失、过期、重复或冲突证据当成有效回执', html => {
    document.body.innerHTML = account + html;
    expect(inspectPublish(document, submitted)).toBeNull();
  });
  it('带 ID 卡片也支持可见日期，隐藏状态不作证据', () => {
    document.body.innerHTML = account + `<article data-note-id="${'b'.repeat(24)}">${item('已发布')}<span hidden>审核中</span></article>`;
    expect(inspectPublish(document, submitted)?.phase).toBe('published');
    expect(inspectPublish(document, submitted)?.noteUrl).toContain('b'.repeat(24));
  });
});
it('大页面只对匹配文字检查样式，不扫描无关叶节点的计算样式', () => {
  const submitted = { ...command, submittedAt: Date.parse('2026-09-16T10:01:26+08:00') };
  document.body.innerHTML = account + '<aside>' + '<span>无关文字</span>'.repeat(3000) + '</aside>' + `<section><img><span>审核中</span><strong>${command.title}</strong><p>2026-09-16 10:01</p></section>`;
  const styles = vi.spyOn(window, 'getComputedStyle');
  try {
    expect(inspectPublish(document, submitted)?.phase).toBe('reviewing');
    expect(styles.mock.calls.length).toBeLessThan(150);
  } finally { styles.mockRestore(); }
});
