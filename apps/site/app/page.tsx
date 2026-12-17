import MarketingHome from "@/components/MarketingHome";
import { getSiteContent } from "@/lib/content";

export const metadata = {
  title: "引力场 Gravity · 好想法，值得认真做成作品",
  description: "把选题、创作、素材、发布与复盘，放进一个顺手的桌面工作空间。",
};

export const dynamic = "force-dynamic";

export default async function Home() {
  const content = await getSiteContent();
  return <MarketingHome content={content} />;
}
