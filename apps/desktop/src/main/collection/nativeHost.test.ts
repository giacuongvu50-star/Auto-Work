import { describe, expect, it } from "vitest";
import { COLLECTION_EXTENSION_NAME, COLLECTION_HOST_NAME } from "@gravity/core";
import {
  discoverExtensionIds,
  extensionIdsFrom,
  hostExecutablePath,
  hostManifest,
  hostManifestPath,
  nativeHostStatus,
  parseRegQuery,
  registerNativeHost,
  unregisterNativeHost,
  type NativeHostContext,
  type NativeHostIo,
} from "./nativeHost";

/**
 * 这一套在 macOS 上也要能跑 —— 所以所有 Windows 专属的东西(注册表、`%LOCALAPPDATA%`、
 * 浏览器档案文件)都走注入的 `io`,真机只负责验最后那一哆嗦(见 docs/collection/windows.md)。
 */

const ID_A = "a".repeat(32);
const ID_B = "b".repeat(32);

function makeIo(state: {
  files?: Record<string, unknown>;
  dirs?: Record<string, string[]>;
  registry?: Record<string, string>;
}) {
  const files = { ...(state.files ?? {}) };
  const registry = { ...(state.registry ?? {}) };
  const written: Record<string, string> = {};
  const regCalls: string[][] = [];
  const io: NativeHostIo = {
    exists: (path) => path in files || path in (state.dirs ?? {}),
    listDirs: (path) => state.dirs?.[path] ?? [],
    readJson: (path) => files[path] ?? null,
    writeFile: (path, content) => { written[path] = content; files[path] = JSON.parse(content) as unknown; },
    reg: async (args) => {
      regCalls.push(args);
      const [verb, key] = args;
      if (verb === "query") {
        return key in registry
          ? { code: 0, stdout: `\r\n${key}\r\n    (默认)    REG_SZ    ${registry[key]}\r\n\r\n` }
          : { code: 1, stdout: "" };
      }
      if (verb === "add") { registry[key] = args[args.indexOf("/d") + 1]; return { code: 0, stdout: "" }; }
      if (verb === "delete") { delete registry[key]; return { code: 0, stdout: "" }; }
      return { code: 1, stdout: "" };
    },
  };
  return { io, files, registry, written, regCalls };
}

const CHROME_KEY = `HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\${COLLECTION_HOST_NAME}`;
const EDGE_KEY = `HKCU\\Software\\Microsoft\\Edge\\NativeMessagingHosts\\${COLLECTION_HOST_NAME}`;
const CHROME_DATA = "C:\\Users\\me\\AppData\\Local\\Google\\Chrome\\User Data";
const EDGE_DATA = "C:\\Users\\me\\AppData\\Local\\Microsoft\\Edge\\User Data";
const HOST_EXE = "C:\\app\\resources\\native-host\\gravity-collector.exe";
const HOST_JSON = `C:\\app\\resources\\native-host\\${COLLECTION_HOST_NAME}.json`;

function ctxWith(io: NativeHostIo): NativeHostContext {
  return {
    platform: "win32",
    packaged: true,
    resourcesPath: "C:\\app\\resources",
    appPath: "C:\\app\\resources\\app",
    env: { LOCALAPPDATA: "C:\\Users\\me\\AppData\\Local", SystemRoot: "C:\\Windows" },
    home: "C:\\Users\\me",
    io,
  };
}

/** 一台「Chrome 里装着插件、宿主已随包装好、还没注册过」的机器 */
function freshMachine(extra: Record<string, unknown> = {}) {
  return makeIo({
    files: {
      [HOST_EXE]: true,
      [`${CHROME_DATA}\\Default\\Preferences`]: { extensions: { settings: { [ID_A]: { manifest: { name: COLLECTION_EXTENSION_NAME } } } } },
      ...extra,
    },
    dirs: { [CHROME_DATA]: ["Default"], [EDGE_DATA]: ["Default"] },
  });
}

describe("扩展 ID 探测", () => {
  it("按插件显示名认出 ID,忽略别的扩展与不合法的 ID", () => {
    const ids = extensionIdsFrom({
      extensions: { settings: {
        [ID_A]: { manifest: { name: COLLECTION_EXTENSION_NAME } },
        [ID_B]: { manifest: { name: "某个广告拦截器" } },
        "NOT-AN-ID": { manifest: { name: COLLECTION_EXTENSION_NAME } },
      } },
    });
    expect(ids).toEqual([ID_A]);
  });

  it("配置读不出来时返回空数组,不抛", () => {
    expect(extensionIdsFrom(null)).toEqual([]);
    expect(extensionIdsFrom({ extensions: {} })).toEqual([]);
  });

  /**
   * 商店装的扩展记在 `Secure Preferences`,「加载已解压」的记在 `Preferences`。
   * 只读一个的表现是「插件明明装着却说找不到」——而 Windows 上最常见的恰恰是后者。
   */
  it("Preferences 与 Secure Preferences 都读,多档案合并去重", () => {
    const { io } = makeIo({
      dirs: { [CHROME_DATA]: ["Default", "Profile 1"] },
      files: {
        [`${CHROME_DATA}\\Default\\Preferences`]: { extensions: { settings: { [ID_A]: { manifest: { name: COLLECTION_EXTENSION_NAME } } } } },
        [`${CHROME_DATA}\\Profile 1\\Secure Preferences`]: { extensions: { settings: {
          [ID_A]: { manifest: { name: COLLECTION_EXTENSION_NAME } },
          [ID_B]: { manifest: { name: COLLECTION_EXTENSION_NAME } },
        } } },
      },
    });
    expect(discoverExtensionIds(CHROME_DATA, io)).toEqual([ID_A, ID_B]);
  });
});

describe("宿主位置与 manifest", () => {
  it("打包后在 resources/native-host 下,开发期回到仓库的 apps/native-host/dist", () => {
    const io = makeIo({}).io;
    expect(hostExecutablePath(ctxWith(io))).toBe(HOST_EXE);
    expect(hostExecutablePath({ ...ctxWith(io), packaged: false, appPath: "D:\\repo\\apps\\desktop" }))
      .toBe("D:\\repo\\apps\\native-host\\dist\\gravity-collector.exe");
  });

  it("非 Windows 没有宿主路径,状态直接是「不支持」", async () => {
    const { io } = makeIo({});
    const status = await nativeHostStatus({ ...ctxWith(io), platform: "darwin" });
    expect(status.supported).toBe(false);
    expect(status.browsers).toEqual([]);
  });

  it("manifest 与可执行文件同目录(宿主按 BaseDirectory 找它)", () => {
    expect(hostManifestPath(HOST_EXE)).toBe(HOST_JSON);
  });

  it("白名单是 chrome-extension 来源,去重且排序", () => {
    expect(hostManifest(HOST_EXE, [ID_B, ID_A, ID_B]).allowed_origins)
      .toEqual([`chrome-extension://${ID_A}/`, `chrome-extension://${ID_B}/`]);
  });
});

describe("reg query 的输出解析", () => {
  /** 默认值那一行的标签是本地化的(中文系统是「(默认)」),所以只能锚 REG_SZ */
  it("中文与英文系统的默认值都读得出", () => {
    expect(parseRegQuery(`\r\n${CHROME_KEY}\r\n    (默认)    REG_SZ    ${HOST_JSON}\r\n`)).toBe(HOST_JSON);
    expect(parseRegQuery(`\r\n${CHROME_KEY}\r\n    (Default)    REG_SZ    ${HOST_JSON}\r\n`)).toBe(HOST_JSON);
  });

  it("键不存在时的空输出读成空串", () => {
    expect(parseRegQuery("")).toBe("");
  });
});

describe("一键注册", () => {
  it("探测到插件就写 manifest 并注册该浏览器,没装插件的浏览器不碰", async () => {
    const machine = freshMachine();
    const result = await registerNativeHost({}, ctxWith(machine.io));
    expect(result.ids).toEqual([ID_A]);
    expect(result.browsers).toEqual(["chrome"]);
    expect(machine.registry[CHROME_KEY]).toBe(HOST_JSON);
    // Edge 里没有 Gravity 插件 —— 给它注册等于往一个用不上的地方写注册表
    expect(machine.registry[EDGE_KEY]).toBeUndefined();
    expect(JSON.parse(machine.written[HOST_JSON])).toMatchObject({
      name: COLLECTION_HOST_NAME,
      path: HOST_EXE,
      type: "stdio",
      allowed_origins: [`chrome-extension://${ID_A}/`],
    });
  });

  it("手填的 ID 与探测到的合并,并写进已安装浏览器的白名单", async () => {
    const machine = freshMachine();
    const result = await registerNativeHost({ ids: [ID_B.toUpperCase()] }, ctxWith(machine.io));
    expect(result.ids).toEqual([ID_A, ID_B]);
    expect(result.browsers).toEqual(["chrome", "edge"]);
  });

  it("ID 不合法当场拒绝,不写任何东西", async () => {
    const machine = freshMachine();
    await expect(registerNativeHost({ ids: ["不是ID"] }, ctxWith(machine.io))).rejects.toThrow("扩展 ID 不合法");
    expect(machine.written).toEqual({});
    expect(machine.regCalls).toEqual([]);
  });

  it("宿主文件缺失时报「重新安装」,而不是去写一个指向空气的注册", async () => {
    const { io } = makeIo({ dirs: { [CHROME_DATA]: ["Default"] } });
    await expect(registerNativeHost({}, ctxWith(io))).rejects.toThrow("没找到通信宿主");
  });

  it("浏览器装了但没有插件时,提示去装插件(而不是含糊的失败)", async () => {
    const { io, written } = makeIo({ files: { [HOST_EXE]: true }, dirs: { [CHROME_DATA]: ["Default"] } });
    await expect(registerNativeHost({}, ctxWith(io))).rejects.toThrow("没在 Chrome / Edge 里找到 Gravity 插件");
    expect(written).toEqual({});
  });

  /**
   * 别人(或旧安装)的宿主注册不能被默默顶掉 —— 与 `register.ps1` 同一个分寸。
   * 但**指向的文件已经不在了**就是残留,那种情况不该还要用户确认。
   */
  it("指向别处且文件还在 → 报冲突;勾了覆盖才写", async () => {
    const other = "D:\\old\\com.gravity.collector.json";
    const machine = freshMachine({ [other]: true });
    machine.registry[CHROME_KEY] = other;
    await expect(registerNativeHost({}, ctxWith(machine.io))).rejects.toThrow("覆盖现有注册");
    expect(machine.registry[CHROME_KEY]).toBe(other);

    await registerNativeHost({ force: true }, ctxWith(machine.io));
    expect(machine.registry[CHROME_KEY]).toBe(HOST_JSON);
  });

  it("指向的文件已经不存在(旧安装残留)→ 直接覆盖,不打扰用户", async () => {
    const machine = freshMachine();
    machine.registry[CHROME_KEY] = "D:\\uninstalled\\com.gravity.collector.json";
    await registerNativeHost({}, ctxWith(machine.io));
    expect(machine.registry[CHROME_KEY]).toBe(HOST_JSON);
  });
});

describe("状态与移除", () => {
  it("注册后状态显示已连接,并读回白名单里的 ID", async () => {
    const machine = freshMachine();
    await registerNativeHost({}, ctxWith(machine.io));
    const status = await nativeHostStatus(ctxWith(machine.io));
    expect(status).toMatchObject({ supported: true, hostReady: true, allowedIds: [ID_A] });
    expect(status.browsers.find((b) => b.browser === "chrome")).toMatchObject({ installed: true, registered: true });
    expect(status.browsers.find((b) => b.browser === "edge")).toMatchObject({ installed: true, registered: false });
  });

  it("移除只删指向本机这份的注册,别人的原样留着", async () => {
    const machine = freshMachine();
    await registerNativeHost({}, ctxWith(machine.io));
    machine.registry[EDGE_KEY] = "D:\\someone-else\\com.gravity.collector.json";
    await unregisterNativeHost(ctxWith(machine.io));
    expect(machine.registry[CHROME_KEY]).toBeUndefined();
    expect(machine.registry[EDGE_KEY]).toBe("D:\\someone-else\\com.gravity.collector.json");
  });
});
