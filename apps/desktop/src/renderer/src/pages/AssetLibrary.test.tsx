// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import AssetLibrary from "./AssetLibrary";

/**
 * §3 M2 段(Plan F Phase 3 PR2):AssetLibrary mount 测试。
 *
 * 沿 CommentsCenter / ContentWorkshop test 模式(@vitest-environment jsdom
 * + 自包含 setupGravityMock)。覆盖 3 tab(真实素材 / 生成内容 / 回收站)+
 * 添加 / 归档关键 case。
 *
 * 设计:
 * - AssetLibrary 无 props,默认 tab="real" mount 后立即调 assets.list("real")
 * - 切 tab 调对应 list 端点(generate / trash)
 * - window.confirm 默 false;归档测试前 spyOn 返 true
 */

function setupGravityMock() {
  const assetsList = vi.fn();
  const assetsAdd = vi.fn();
  const assetsAddFile = vi.fn();
  const importDocuments = vi.fn();
  const assetsRemove = vi.fn();
  const assetsRestore = vi.fn();
  const assetsPurge = vi.fn();
  const assetsTrash = vi.fn();
  const contentList = vi.fn();

  (window as unknown as { gravity: unknown }).gravity = {
    assets: {
      list: assetsList,
      page: vi.fn(async (options: {kind?:string}) => { const assets = await assetsList(options.kind); return {assets,total:assets.length,nextCursor:null}; }),
      add: assetsAdd,
      addFile: assetsAddFile,
      importDocuments,
      remove: assetsRemove,
      restore: assetsRestore,
      purge: assetsPurge,
      trash: assetsTrash,
    },
    content: {
      list: contentList,
      page: vi.fn(async () => {const contents = await contentList(); return {contents,total:contents.length,nextCursor:null};}),
    },
  };
  return {
    assetsList, assetsAdd, assetsAddFile, importDocuments, assetsRemove,
    assetsRestore, assetsPurge, assetsTrash, contentList,
  };
}

describe("AssetLibrary mount(评审 §3 M2 段)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("mount 默认「真实素材」tab + 调 assets.list('real')", async () => {
    const m = setupGravityMock();
    m.assetsList.mockResolvedValue([]);
    render(<AssetLibrary />);
    // 三个 tab 标题
    expect(await screen.findByRole("button", { name: /^真实素材/ })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("生成内容")).toBeInTheDocument();
    expect(screen.getByText("回收站")).toBeInTheDocument();
    // 默认 tab 触发 list("real")
    await waitFor(() => expect(m.assetsList).toHaveBeenCalledWith("real"));
  });

  it("切到「生成内容」tab → 调 content.list", async () => {
    const m = setupGravityMock();
    m.assetsList.mockResolvedValue([]);
    m.contentList.mockResolvedValue([]);
    render(<AssetLibrary />);
    await waitFor(() => expect(m.assetsList).toHaveBeenCalled());
    // 切 tab
    const tab = screen.getByText("生成内容");
    fireEvent.click(tab);
    await waitFor(() => expect(m.contentList).toHaveBeenCalled());
  });

  it("切到「回收站」tab → 调 assets.trash", async () => {
    const m = setupGravityMock();
    m.assetsList.mockResolvedValue([]);
    m.assetsTrash.mockResolvedValue([]);
    render(<AssetLibrary />);
    await waitFor(() => expect(m.assetsList).toHaveBeenCalled());
    // 切 tab
    const tab = screen.getByText("回收站");
    fireEvent.click(tab);
    await waitFor(() => expect(m.assetsTrash).toHaveBeenCalled());
  });

  it("真实素材 tab 添加 metadata(填 title + 点「添加」)→ 调 assets.add", async () => {
    const m = setupGravityMock();
    m.assetsList.mockResolvedValue([]);
    m.assetsAdd.mockResolvedValue(undefined);
    render(<AssetLibrary />);
    // 等真实素材 tab 加载
    await waitFor(() => expect(m.assetsList).toHaveBeenCalledWith("real"));
    // 填 title + 点「添加」
    const titleInput = screen.getByPlaceholderText(/标题/);
    fireEvent.change(titleInput, { target: { value: "测试素材" } });
    const addBtn = screen.getByRole("button", { name: /^添加$/ });
    fireEvent.click(addBtn);
    await waitFor(() => expect(m.assetsAdd).toHaveBeenCalled());
    // 验证调用载荷
    expect(m.assetsAdd).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "测试素材",
      }),
    );
  });

  it("真实素材 tab 归档(点删除 icon + 确认)→ 调 assets.remove", async () => {
    const m = setupGravityMock();
    // list 返 1 条带 id 资产(才能点删除)
    m.assetsList.mockResolvedValue([
      {
        id: "asset-1",
        kind: "real",
        type: "story",
        title: "待删除素材",
        tags: [],
        createdAt: Date.now(),
      },
    ]);
    m.assetsRemove.mockResolvedValue(undefined);
    // jsdom window.confirm 默认 false;spy 返 true 让归档走通
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<AssetLibrary />);
    // 等 list 渲染
    await screen.findByText("待删除素材");
    // 找删除 button(title="删除" 是唯一的归档按钮)
    const deleteBtn = screen.getByTitle("删除");
    fireEvent.click(deleteBtn);
    await waitFor(() => expect(m.assetsRemove).toHaveBeenCalledWith("asset-1"));
  });
});

/**
 * 「生成内容」页签的产出清单 + 分类筛选(2026-09-21 实机反馈)。
 *
 * 两件事:
 * 1. 图片 / 视频产出落在 `assets(kind="generated")`,而页签原先只读 `content.list()` ——
 *    于是它们在素材库里**哪都看不到**(真实素材 tab 只看 kind="real");
 * 2. 分类按最初的设计:**全部 / 文案 / 图片 / 视频** 四个筛选,而不是分成上下两段。
 */
describe("AssetLibrary · 生成内容页签", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  const media = (over: Record<string, unknown> = {}) => ({
    id: "a1",
    kind: "generated",
    type: "image",
    title: "秋季新品 的写实风格产品图",
    filePath: "/tmp/assets/a1.png",
    tags: [],
    shared: false,
    createdAt: Date.now(),
    ...over,
  });

  const content = (over: Record<string, unknown> = {}) => ({
    id: "c1",
    channel: "xiaohongshu",
    format: "note",
    variants: [{ id: "v1", title: "做个小程序多少钱", body: "正文", hashtags: [] }],
    usedAssetIds: [],
    createdAt: Date.now(),
    ...over,
  });

  /** 切到「生成内容」页签,并让两个数据源各返各的 */
  async function openGeneratedTab(assets: unknown[], contents: unknown[]) {
    const m = setupGravityMock();
    m.assetsList.mockImplementation(async (kind?: string) => (kind === "generated" ? assets : []));
    m.contentList.mockResolvedValue(contents);
    render(<AssetLibrary />);
    (await screen.findByRole("button", { name: /生成内容/ })).click();
    return m;
  }

  const filterBtn = (label: string) => screen.getByRole("button", { name: new RegExp(`^${label}`) });

  it("独立创作的旧视频根据已保存的成品关联找到任务与方案",async()=>{
    const m=setupGravityMock();
    Object.assign(window.gravity,{creations:{tasks:async()=>[{id:'life',topic:'备用钥匙放哪了'}]}});
    m.assetsList.mockResolvedValue([media({type:'video',taskId:'life'})]);
    m.contentList.mockResolvedValue([content({taskId:'life',usedAssetIds:['a1']})]);
    render(<AssetLibrary/>);
    (await screen.findByRole('button',{name:/生成内容/})).click();
    expect(await screen.findByText('备用钥匙放哪了 · 方案 1')).toBeInTheDocument();
  });

  it("四个分类(全部 / 文案 / 图片 / 视频)都在", async () => {
    await openGeneratedTab([media()], [content()]);
    await waitFor(() => expect(screen.getByTestId("generated-media-a1")).toBeInTheDocument());

    for (const label of ["全部", "文案", "图片", "视频"]) {
      expect(filterBtn(label)).toBeInTheDocument();
    }
    // 默认是「全部」
    expect(filterBtn("全部")).toHaveAttribute("aria-pressed", "true");
  });

  it("图片产出**出现在**生成内容里,标成「图片」而不是「图文笔记」", async () => {
    await openGeneratedTab([media()], []);
    const card = await screen.findByTestId("generated-media-a1");
    // 「图片」在筛选按钮上也出现,所以限定在这张卡内断言
    expect(within(card).getByText("图片")).toBeInTheDocument();
    expect(within(card).queryByText("图文笔记")).toBeNull();
  });

  it("点「图片」→ 只剩图片产出(文案与视频都筛掉)", async () => {
    await openGeneratedTab(
      [media({ id: "img" }), media({ id: "vid", type: "video", title: "开箱视频" })],
      [content({ id: "c1", variants: [{ id: "v1", title: "文案标题", body: "正文", hashtags: [] }] })],
    );
    await waitFor(() => expect(screen.getByTestId("generated-media-img")).toBeInTheDocument());

    filterBtn("图片").click();

    await waitFor(() => expect(screen.queryByTestId("generated-media-vid")).toBeNull());
    expect(screen.getByTestId("generated-media-img")).toBeInTheDocument();
    expect(screen.queryByText("文案标题")).toBeNull(); // 文案产出也筛掉了
  });

  /**
   * 素材预览(2026-09-22 实机反馈)。
   *
   * 原先生成内容的图 / 视频在素材库里**只有一行灰色路径** —— 素材库的用途就是
   * 「看一眼,挑一个用」,看不见内容等于没有。这组用例把预览钉住。
   */
  it("图片产出渲染成 <img> 预览,而不是一行路径", async () => {
    await openGeneratedTab([media({ filePath: "/Users/x/Application Support/@gravity/a b.png" })], []);

    const img = await screen.findByTestId("media-preview-a1");
    expect(img.tagName).toBe("IMG");
    // 空格必须逐段编码:裸拼的 file:// 是非法 URL,Chromium 会**静默**加载失败(空框)
    expect(img.getAttribute("src")).toBe(
      "file:///Users/x/Application%20Support/%40gravity/a%20b.png",
    );
  });

  it("占位产物不摆预览,而是说明它是什么(1×1 的图摆上去就是个点)", async () => {
    await openGeneratedTab([media({ tags: ["generated", "placeholder"] })], []);

    expect(await screen.findByTestId("media-placeholder-a1")).toBeInTheDocument();
    expect(screen.queryByTestId("media-preview-a1")).toBeNull();
  });

  it("视频产出给「用系统播放器打开」,不再摆内嵌播放器(占位视频仍走说明文案)", async () => {
    await openGeneratedTab(
      [
        media({ id: "v1", type: "video", filePath: "/tmp/v1.mp4" }),
        media({ id: "v2", type: "video", filePath: "/tmp/v2.mp4", tags: ["generated", "placeholder"] }),
      ],
      [],
    );

    const box = await screen.findByTestId("media-preview-v1");
    // Electron 的 Chromium 不含 H.264 解码:摆 <video> 出来只会黑屏 + onError
    expect(box.querySelector("video")).toBeNull();
    expect(within(box).getByTestId("open-in-player")).toBeInTheDocument();
    expect(screen.getByTestId("media-placeholder-v2")).toBeInTheDocument();
  });

  it("点「文案」→ 只剩文案产出", async () => {
    await openGeneratedTab([media()], [content({ variants: [{ id: "v1", title: "文案标题", body: "正文", hashtags: [] }] })]);
    await waitFor(() => expect(screen.getByTestId("generated-media-a1")).toBeInTheDocument());

    filterBtn("文案").click();

    await waitFor(() => expect(screen.queryByTestId("generated-media-a1")).toBeNull());
    expect(screen.getByText("文案标题")).toBeInTheDocument();
  });

  it("点「视频」→ 只剩视频产出", async () => {
    await openGeneratedTab([media({ id: "vid", type: "video", title: "开箱视频" }), media({ id: "img" })], []);
    await waitFor(() => expect(screen.getByTestId("generated-media-vid")).toBeInTheDocument());

    filterBtn("视频").click();

    await waitFor(() => expect(screen.queryByTestId("generated-media-img")).toBeNull());
    expect(screen.getByTestId("generated-media-vid")).toBeInTheDocument();
  });

  it("两类都空 → 空态提示", async () => {
    await openGeneratedTab([], []);
    await waitFor(() => expect(screen.getByText(/暂无新的生成内容/)).toBeInTheDocument());
  });
});

describe("AssetLibrary · 真实素材里的图片也要能看", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("上传的截图渲染 <img>(assets.addFile 存的就是 type='screenshot')", async () => {
    // 原先真实素材只渲染标题与正文 —— 截图传进来等于看不见
    const m = setupGravityMock();
    m.assetsList.mockResolvedValue([
      {
        id: "s1",
        kind: "real",
        type: "screenshot",
        title: "后台截图.png",
        filePath: "/tmp/s1.png",
        tags: [],
        createdAt: Date.now(),
      },
    ]);
    render(<AssetLibrary />);

    const img = await screen.findByTestId("media-preview-s1");
    expect(img.tagName).toBe("IMG");
    expect(img).toHaveAttribute("alt", "后台截图.png");
  });

  it("点缩略图 → 打开大图预览;Esc 关闭", async () => {
    const m = setupGravityMock();
    m.assetsList.mockResolvedValue([
      {
        id: "s1",
        kind: "generated",
        type: "image",
        title: "封面图",
        filePath: "/Users/x/Application Support/@gravity/a b.png",
        tags: [],
        createdAt: Date.now(),
      },
    ]);
    render(<AssetLibrary />);

    fireEvent.click(await screen.findByTestId("media-open-s1"));

    // 大图用的是同一套 file:// 编码(路径里有空格,裸拼会静默加载失败)
    const big = await screen.findByTestId("asset-preview-image");
    expect(big).toHaveAttribute("src", "file:///Users/x/Application%20Support/%40gravity/a%20b.png");

    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("asset-preview-modal")).toBeNull());
  });

  it("相册预览限制键盘焦点，关闭后恢复缩略图，列表继续显示详情入口", async () => {
    const m = setupGravityMock();
    m.assetsList.mockResolvedValue([{ id: "focus-photo", kind: "real", type: "image", title: "共享图片", profileId: null, filePath: "C:\\Users\\Test User\\图片.png", tags: [], createdAt: 1 }]);
    render(<AssetLibrary />);
    const tile = await screen.findByRole("button", { name: "预览 共享图片" });
    expect(within(tile).getByText("共享")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "真实素材相册" })).toContainElement(tile);
    tile.focus(); fireEvent.click(tile);
    const modal = await screen.findByRole("dialog", { name: "预览:共享图片" });
    const close = within(modal).getByRole("button", { name: "关闭预览" });
    const download = within(modal).getByRole("button", { name: "下载原图" });
    expect(download).toHaveFocus();
    expect(screen.getByTestId("asset-preview-image")).toHaveAttribute("src", "file:///C:/Users/Test%20User/%E5%9B%BE%E7%89%87.png");
    expect(fireEvent.keyDown(download, { key: "Tab", shiftKey: true })).toBe(false);
    expect(close).toHaveFocus();
    expect(fireEvent.keyDown(close, { key: "Tab" })).toBe(false);
    expect(download).toHaveFocus();
    expect(document.body.style.overflow).toBe("hidden");
    fireEvent.keyDown(close, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(tile).toHaveFocus();
    expect(document.body.style.overflow).not.toBe("hidden");
    fireEvent.click(screen.getByRole("button", { name: "列表视图" }));
    expect(screen.queryByRole("region", { name: "真实素材相册" })).toBeNull();
    expect(screen.getByRole("button", { name: "查看详情：共享图片" })).toBeInTheDocument();
  });

  it("点遮罩关闭弹层(点图本身不关)", async () => {
    const m = setupGravityMock();
    m.assetsList.mockResolvedValue([
      { id: "s1", kind: "generated", type: "image", title: "封面图", filePath: "/tmp/s1.png", tags: [], createdAt: Date.now() },
    ]);
    render(<AssetLibrary />);

    fireEvent.click(await screen.findByTestId("media-open-s1"));
    const modal = await screen.findByTestId("asset-preview-modal");

    // 点图本身:不该关
    fireEvent.click(screen.getByTestId("asset-preview-image"));
    expect(screen.queryByTestId("asset-preview-modal")).toBeInTheDocument();

    // 点遮罩:关
    fireEvent.click(modal);
    await waitFor(() => expect(screen.queryByTestId("asset-preview-modal")).toBeNull());
  });

  it("占位产物**不可点开**(它本来就没有可看的内容,给个能点的入口只会让人白点)", async () => {
    const m = setupGravityMock();
    m.assetsList.mockResolvedValue([
      {
        id: "p1",
        kind: "generated",
        type: "image",
        title: "占位图",
        filePath: "/tmp/p1.png",
        tags: ["generated", "placeholder"],
        createdAt: Date.now(),
      },
    ]);
    render(<AssetLibrary />);

    expect(await screen.findByTestId("media-placeholder-p1")).toBeInTheDocument();
    expect(screen.queryByTestId("media-open-p1")).toBeNull();
  });

  it("纯文字素材(没有 filePath)不渲染任何预览,也不留空壳", async () => {
    const m = setupGravityMock();
    m.assetsList.mockResolvedValue([
      { id: "t1", kind: "real", type: "story", title: "真实故事", body: "正文", tags: [], createdAt: Date.now() },
    ]);
    render(<AssetLibrary />);

    expect(await screen.findByText("真实故事")).toBeInTheDocument();
    expect(screen.queryByTestId("media-preview-t1")).toBeNull();
    expect(screen.queryByTestId("media-placeholder-t1")).toBeNull();
  });
});

describe("素材库 · 搜索与画廊分类", () => {
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });
  it("搜索正文并叠加图片分类，清空搜索恢复当前分类", async () => {
    const mock = setupGravityMock();
    mock.assetsList.mockResolvedValue([
      {id:"picture",type:"screenshot",title:"项目界面",body:"上线前的关键证据",tags:[],createdAt:Date.now(),filePath:"/tmp/preview.png"},
      {id:"story",type:"story",title:"开发记录",body:"客户反馈",tags:[],createdAt:Date.now()},
    ]);
    render(<AssetLibrary />);
    await screen.findByRole('button', { name: '预览 项目界面' });
    fireEvent.change(screen.getByRole("textbox",{name:"搜索素材"}),{target:{value:"关键证据"}});
    expect(screen.queryByText("开发记录")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button",{name:/^图片/}));
    expect(screen.getByRole('button', { name: '预览 项目界面' })).toBeInTheDocument();
    fireEvent.change(screen.getByRole("textbox",{name:"搜索素材"}),{target:{value:"不匹配"}});
    expect(await screen.findByText("没有找到匹配的素材")).toBeInTheDocument();
    fireEvent.change(screen.getByRole("textbox",{name:"搜索素材"}),{target:{value:""}});
    expect(screen.getByRole('button', { name: '预览 项目界面' })).toBeInTheDocument();
    expect(screen.queryByText("开发记录")).not.toBeInTheDocument();
  });
  it("顶部添加入口展开表单；读取失败不会冒充空素材库", async () => {
    const mock = setupGravityMock();
    mock.assetsList.mockRejectedValue(new Error("服务连接失败"));
    render(<AssetLibrary />);
    expect(await screen.findByRole("alert")).toHaveTextContent("服务连接失败");
    expect(screen.queryByText("从一份真实素材开始")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button",{name:"添加素材"}));
    await waitFor(() => expect(screen.getByText("添加真实素材 · 文档、图片与参考内容").closest("details")).toHaveAttribute("open"));
  });
});


describe("素材库 · 三栏工作区", () => {
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });
  it("选择素材在详情区展示全文；搜索和分类切换清除旧选择", async () => {
    const mock = setupGravityMock();
    mock.assetsList.mockResolvedValue([{id:"story",type:"story",title:"交付记录",body:"完整的客户交付说明",tags:["案例"],profileId:null,createdAt:Date.now()}]);
    render(<AssetLibrary />);
    fireEvent.click(await screen.findByRole("button",{name:"查看详情：交付记录"}));
    const inspector = screen.getByRole("complementary",{name:"素材详情"});
    expect(within(inspector).getByText("完整的客户交付说明")).toBeInTheDocument();
    expect(within(inspector).getByText("所有档案共享")).toBeInTheDocument();
    fireEvent.change(screen.getByRole("textbox",{name:"搜索素材"}),{target:{value:"交付"}});
    expect(within(inspector).queryByText("完整的客户交付说明")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button",{name:"查看详情：交付记录"}));
    fireEvent.click(screen.getByRole("button",{name:/^图片/}));
    expect(within(inspector).queryByText("完整的客户交付说明")).not.toBeInTheDocument();
  });
  it("列表切换保留搜索结果及选中的详情", async () => {
    const mock = setupGravityMock();
    mock.assetsList.mockResolvedValue([{id:"story",type:"story",title:"交付记录",body:"客户说明",tags:[],createdAt:Date.now()}]);
    const {container}=render(<AssetLibrary />);
    fireEvent.click(await screen.findByRole("button",{name:"查看详情：交付记录"}));
    fireEvent.click(screen.getByRole("button",{name:"列表视图"}));
    expect(container.querySelector(".gravity-library-manager")).toHaveAttribute("data-view","list");
    expect(within(screen.getByRole("complementary",{name:"素材详情"})).getByText("客户说明")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button",{name:"关闭素材详情"}));
    expect(screen.getByRole("button",{name:"查看详情：交付记录"})).toHaveAttribute("aria-pressed","false");
  });
});


describe("回收站批量操作", () => {
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });
  async function openTrash() {
    const m = setupGravityMock();
    m.assetsList.mockResolvedValue([]);
    m.assetsRestore.mockResolvedValue([]);
    m.assetsPurge.mockResolvedValue([]);
    m.assetsTrash.mockResolvedValue([
      { id: "trash-a", kind: "real", type: "text", title: "待恢复文案", tags: [], deletedAt: Date.now(), createdAt: Date.now() },
      { id: "trash-b", kind: "real", type: "text", title: "旧案例资料", tags: [], deletedAt: Date.now(), createdAt: Date.now() },
    ]);
    render(<AssetLibrary />);
    fireEvent.click(screen.getByRole("button", { name: /回收站/ }));
    await screen.findByRole("button", { name: "预览 待恢复文案" });
    fireEvent.click(screen.getByRole("button", { name: "选择" }));
    return m;
  }
  it("全选后批量恢复，清除选择并更新回收站", async () => {
    const m = await openTrash();
    fireEvent.click(screen.getByLabelText("全选当前结果"));
    fireEvent.click(screen.getByRole("button", { name: "恢复所选" }));
    await screen.findByText("已恢复 2 项素材。");
    expect(m.assetsRestore.mock.calls.map(call => call[0])).toEqual(["trash-a", "trash-b"]);
    expect(screen.queryByLabelText("选择 待恢复文案")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "恢复所选" })).toBeDisabled();
  });
  it("取消批量删除确认不会删除任何素材", async () => {
    const m = await openTrash();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    fireEvent.click(screen.getByLabelText("全选当前结果"));
    fireEvent.click(screen.getByRole("button", { name: "永久删除所选" }));
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("选中的 2 项素材"));
    expect(m.assetsPurge).not.toHaveBeenCalled();
  });
  it("批量删除仅处理勾选项", async () => {
    const m = await openTrash();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    fireEvent.click(screen.getByLabelText("选择 待恢复文案"));
    fireEvent.click(screen.getByRole("button", { name: "永久删除所选" }));
    await screen.findByText("已永久删除 1 项素材。");
    expect(m.assetsPurge.mock.calls.map(call => call[0])).toEqual(["trash-a"]);
    expect(screen.getByLabelText("选择 旧案例资料")).toBeInTheDocument();
  });
  it("搜索后的全选仅选结果，清空仍包含全部回收站素材", async () => {
    const m = await openTrash();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    fireEvent.change(screen.getByPlaceholderText("搜索素材名称或内容"), { target: { value: "文案" } });
    fireEvent.click(screen.getByLabelText("全选当前结果"));
    expect(screen.getByText("已选 1 项")).toBeInTheDocument();
    expect(screen.getByText("1 个搜索结果 · 共 2 个项目")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "清空回收站" }));
    await screen.findByText("已永久删除 2 项素材。");
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("包括搜索结果之外的素材"));
    expect(m.assetsPurge.mock.calls.map(call => call[0])).toEqual(["trash-a", "trash-b"]);
  });
  it("部分失败保留失败项与选择，重试不会重复处理成功项", async () => {
    const m = await openTrash();
    m.assetsRestore.mockRejectedValueOnce(new Error("服务暂不可用"));
    fireEvent.click(screen.getByLabelText("全选当前结果"));
    fireEvent.click(screen.getByRole("button", { name: "恢复所选" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("1 项操作失败");
    expect(screen.getByLabelText("选择 待恢复文案")).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByLabelText("选择 旧案例资料")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "恢复所选" }));
    await waitFor(() => expect(screen.queryByLabelText("选择 待恢复文案")).not.toBeInTheDocument());
    expect(m.assetsRestore.mock.calls.map(call => call[0])).toEqual(["trash-a", "trash-b", "trash-a"]);
  });
});

describe("素材库工作空间与旧数据", () => {
  afterEach(cleanup);
  it("切换工作空间清空列表及详情，重新读取并忽略旧空间的晚到分页", async () => {
    setupGravityMock();
    let finishOld!: (page: unknown) => void;
    const asset = (id: string) => ({id,kind:"real",type:"story",title:id,tags:[],createdAt:0});
    const page = vi.fn().mockResolvedValueOnce({assets:[asset("空间甲素材")],total:2,nextCursor:"old-cursor"})
      .mockImplementationOnce(()=>new Promise(resolve=>{finishOld=resolve;}))
      .mockResolvedValueOnce({assets:[asset("空间乙素材")],total:1,nextCursor:null});
    window.gravity.assets.page=page;
    const view=render(<AssetLibrary workspaceId="a"/>);
    fireEvent.click(await screen.findByRole("button",{name:"查看详情：空间甲素材"}));
    fireEvent.click(screen.getByRole("button",{name:/加载更多/}));
    await waitFor(()=>expect(page).toHaveBeenCalledTimes(2));
    view.rerender(<AssetLibrary workspaceId="b"/>);
    expect(screen.queryByText("空间甲素材")).toBeNull();
    await screen.findByText("空间乙素材");
    await act(async()=>finishOld({assets:[asset("旧分页")],total:2,nextCursor:null}));
    expect(screen.queryByText("旧分页")).toBeNull();
    expect(screen.getByText("空间乙素材")).toBeTruthy();
    expect(page.mock.calls[2][0]).not.toHaveProperty("cursor");
  });
  it("旧异常方案仍可浏览和打开详情，不导致页面崩溃", async () => {
    const m=setupGravityMock();m.assetsList.mockResolvedValue([]);
    m.contentList.mockResolvedValue([{id:"legacy",channel:"xiaohongshu",format:"note",createdAt:0,variants:[{},null,{id:"readable",title:"保留标题",body:"保留原文",hashtags:null}]}]);
    render(<AssetLibrary/>);
    fireEvent.click(screen.getByRole("button",{name:/生成内容/}));
    fireEvent.click(await screen.findByRole("button",{name:"查看详情：未命名生成内容"}));
    expect(screen.getAllByText("保留原文").length).toBeGreaterThan(0);
  });
});

describe("素材校验与参考来源",()=>{
  afterEach(cleanup);
  it("旧异常标签安全显示，网页参考只提供原文入口",async()=>{
    const m=setupGravityMock();
    m.assetsList.mockResolvedValue([{id:"r",kind:"real",type:"video",title:"参考标题",tags:{invalid:true},filePath:"https://example.com/cover.jpg",source:"reference",createdAt:1,sourceMeta:{platformNoteId:"a",platformUrl:"https://www.xiaohongshu.com/explore/a",authorName:"原作者",collectedAt:1}}]);
    render(<AssetLibrary/>);
    fireEvent.click(await screen.findByRole("button",{name:"查看详情：参考标题"}));
    const link=screen.getByRole("link",{name:"打开原文（浏览器）"});
    expect(link).toHaveAttribute("href","https://www.xiaohongshu.com/explore/a");
    expect(link).toHaveAttribute("target","_blank");
    expect(screen.getByText("作者：原作者")).toBeInTheDocument();
    expect(screen.queryByTestId("open-in-player")).toBeNull();
  });
  it("非法来源链接不能触发系统协议",async()=>{
    const m=setupGravityMock();
    m.assetsList.mockResolvedValue([{id:"r",kind:"real",type:"video",title:"旧参考",tags:[],createdAt:1,sourceMeta:{platformNoteId:"a",platformUrl:"search-ms:query=secret",collectedAt:1}}]);
    render(<AssetLibrary/>);
    fireEvent.click(await screen.findByRole("button",{name:"查看详情：旧参考"}));
    expect(screen.queryByRole("link",{name:"打开原文（浏览器）"})).toBeNull();
  });
});


describe("导入文档反馈", () => {
  afterEach(cleanup);
  it("读取期间禁止重复导入，并显示部分成功和失败", async () => {
    const m = setupGravityMock(); m.assetsList.mockResolvedValue([]);
    let finish!: (value: unknown) => void;
    m.importDocuments.mockReturnValue(new Promise(resolve => { finish = resolve; }));
    render(<AssetLibrary />);
    fireEvent.click(await screen.findByText("添加真实素材 · 文档、图片与参考内容"));
    fireEvent.click(screen.getByRole("button", { name: "导入文档" }));
    expect(screen.getByRole("button", { name: "导入文档" })).toBeDisabled();
    expect(screen.getByText("正在导入素材，请稍候…")).toBeInTheDocument();
    await act(async () => finish([{ name: "产品.pptx", id: "doc1", warnings: ["第 3 页未提取到文字"] }, { name: "损坏.pdf", error: "无法读取文档" }]));
    expect(screen.getByText(/已导入 1 个文档，1 个失败/)).toBeInTheDocument();
    expect(screen.getByText("第 3 页未提取到文字")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "导入文档" })).toBeEnabled();
  });
  it("取消不显示成功，异常可见且可以重试", async () => {
    const m = setupGravityMock(); m.assetsList.mockResolvedValue([]); m.importDocuments.mockResolvedValueOnce([]).mockRejectedValueOnce(Error("文件超过 30 MB"));
    render(<AssetLibrary />);
    fireEvent.click(await screen.findByText("添加真实素材 · 文档、图片与参考内容"));
    fireEvent.click(screen.getByRole("button", { name: "导入文档" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "导入文档" })).toBeEnabled());
    expect(screen.queryByText(/已导入/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "导入文档" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("文件超过 30 MB");
  });
});

describe('真实图片批量移到回收站',()=>{
  afterEach(()=>{cleanup();vi.restoreAllMocks();});
  function setup(){
    const m=setupGravityMock();
    let photos=['a','b'].map(id=>({id,kind:'real',type:'image',title:`图片${id}`,filePath:`/tmp/${id}.png`,profileId:'p',tags:[],createdAt:1}));
    m.assetsList.mockImplementation(async()=>photos);
    m.assetsRemove.mockImplementation(async(id:string)=>{photos=photos.filter(a=>a.id!==id);});
    render(<AssetLibrary/>);return m;
  }
  async function select(){fireEvent.click(await screen.findByRole('button',{name:'批量选择'}));fireEvent.click(screen.getByRole('button',{name:'选择 图片a'}));fireEvent.click(screen.getByRole('button',{name:'选择 图片b'}));}
  it('取消确认不删除；部分失败仅重试失败图片',async()=>{
    const m=setup();const confirm=vi.spyOn(window,'confirm').mockReturnValue(false);await select();
    fireEvent.click(screen.getByRole('button',{name:'移到回收站'}));expect(m.assetsRemove).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);m.assetsRemove.mockRejectedValueOnce(Error('离线'));
    fireEvent.click(screen.getByRole('button',{name:'移到回收站'}));
    await screen.findByText('1 张图片未能移到回收站，请重试。');
    expect(screen.getByText('已将 1 张图片移到回收站。')).toBeInTheDocument();
    expect(screen.getByText('已选 1 张')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:'移到回收站'}));
    await screen.findByText('已将 1 张图片移到回收站。');
    await waitFor(()=>expect(m.assetsRemove.mock.calls.map(c=>c[0])).toEqual(['a','b','a']));
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('15 天'));
  });
  it('处理中锁住选择和重复提交，搜索切换后不恢复旧选择',async()=>{
    const m=setup();vi.spyOn(window,'confirm').mockReturnValue(true);let reject!:(e:Error)=>void;
    m.assetsRemove.mockImplementation(()=>new Promise((_r,j)=>{reject=j;}));
    fireEvent.click(await screen.findByRole('button',{name:'批量选择'}));fireEvent.click(screen.getByRole('button',{name:'选择 图片a'}));
    fireEvent.click(screen.getByRole('button',{name:'移到回收站'}));
    await waitFor(()=>expect(screen.getByRole('button',{name:'选择 图片b'})).toBeDisabled());
    const busy=screen.getByRole('button',{name:'正在移入…'});expect(busy).toBeDisabled();fireEvent.click(busy);expect(m.assetsRemove).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getByRole('textbox',{name:'搜索素材'}),{target:{value:'图片b'}});
    await act(async()=>reject(Error('离线')));
    expect(screen.queryByText('1 张图片未能移到回收站，请重试。')).toBeNull();
    expect(screen.queryByText('已选 1 张')).toBeNull();
    expect(await screen.findByRole('button',{name:'预览 图片b'})).toBeEnabled();
  });
});
