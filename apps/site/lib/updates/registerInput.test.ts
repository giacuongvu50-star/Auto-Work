import { resolve } from "node:path";
import { expect, it } from "vitest";
import { parseReleaseInput, releasePackagePath } from "./registerInput";
const input = { version: "1.2.3", platform: "win", arch: "x64", filename: "setup.exe", filePath: "/releases/1.2.3/win/setup.exe" };
it("rejects malformed JSON values and path/version injection", () => {
  for (const value of [null, [], 1, { ...input, filename: 123 }, { ...input, version: "1.2.3/../other" }, { ...input, filename: ".." }, { ...input, arch: {} }]) expect(() => parseReleaseInput(value)).toThrow();
});
it("binds inspected bytes to the advertised URL path", () => {
  expect(releasePackagePath("/releases", parseReleaseInput(input))).toBe(resolve(input.filePath));
  expect(() => releasePackagePath("/releases", { ...input, filePath: "/releases/another.exe" })).toThrow("下载路径");
});

it.each(["1.2.3-01", "1.2.3-beta.01", "9007199254740992.1.1", "1.2.3-" + "a".repeat(256)])("拒绝更新器无法解析的版本 %s", version => {
  expect(() => parseReleaseInput({ ...input, version })).toThrow("semver");
});
it.each(["1.2.3-beta.0", "1.2.3-beta-01", "1.2.3+001"])("保留合法版本 %s", version => {
  expect(parseReleaseInput({ ...input, version }).version).toBe(version);
});
