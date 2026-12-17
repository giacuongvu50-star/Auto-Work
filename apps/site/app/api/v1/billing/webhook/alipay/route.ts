import { NextResponse } from "next/server";

export const runtime = "nodejs";

/** 支付宝 webhook 占位 — 真接 SDK 留 PR-A7b(不在本批范围) */
export async function POST(_req: Request) {
  return NextResponse.json(
    { error: "Alipay 尚未接入,见 docs/24- §10 开放决策 #5" },
    { status: 501 },
  );
}
