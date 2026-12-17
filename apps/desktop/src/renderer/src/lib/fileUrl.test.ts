import { expect, it } from "vitest";
import { fileUrl } from "./fileUrl";

it.each([
  [String.raw`C:\Users\用户\My Pictures\参考 #1%.png`, "file:///C:/Users/%E7%94%A8%E6%88%B7/My%20Pictures/%E5%8F%82%E8%80%83%20%231%25.png"],
  ["D:/素材/a.png", "file:///D:/%E7%B4%A0%E6%9D%90/a.png"],
  [String.raw`\\server\share\图片 a.jpg`, "file://server/share/%E5%9B%BE%E7%89%87%20a.jpg"],
  [String.raw`\\?\C:\images\a.png`, "file:///C:/images/a.png"],
  [String.raw`\\?\UNC\server\share\a.png`, "file://server/share/a.png"],
  ["/Users/test/Application Support/a.png", "file:///Users/test/Application%20Support/a.png"],
  [String.raw`/tmp/a\b.png`, "file:///tmp/a%5Cb.png"],
])("本地图片路径 %s", (path, expected) => { expect(fileUrl(path)).toBe(expected); });
