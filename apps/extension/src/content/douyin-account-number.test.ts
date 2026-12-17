// @vitest-environment jsdom
import { expect, it } from "vitest";
import { visibleDouyinAccountNumber } from "./douyin-account-number";

it("只接受页面上唯一的公开抖音号", () => {
  const doc = document.implementation.createHTMLDocument();
  doc.body.innerHTML = "<div>LAGST</div><div>抖音号： 22549545092</div>";
  expect(visibleDouyinAccountNumber(doc)).toBe("22549545092");
  doc.body.innerHTML += "<div>抖音号： another123</div>";
  expect(visibleDouyinAccountNumber(doc)).toBeNull();
});
