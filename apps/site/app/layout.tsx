import type { Metadata, Viewport } from "next";
import "./site.css";
import "./final.css";
import "./studio.css";

export const metadata: Metadata = {
  title: "引力场 Gravity · AI 推广运营合伙人",
  description:
    "不是替你发更多内容,而是找到更准确的增长。产品诊断、跨平台策略、内容生产、用户审核、自动发布与数据优化的增长操作系统。",
};

export const viewport: Viewport = { width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
