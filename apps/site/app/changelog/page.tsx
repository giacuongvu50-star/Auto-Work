import { Calendar, CircleAlert, Sparkles, Wrench } from "lucide-react";
import { CHANGELOG } from "@/lib/changelog/data";

export const metadata = {
  title: "更新日志 · 引力场 Gravity",
  description: "每次发版的「新增 / 修复 / 已知问题」三段透明记录,产品透明性 + 内部 dogfooding 反馈循环。",
};

// 静态内容(不在管理后台编辑,owner 手写 + PR 入 commit)
// M3 升级:接 site content 管理后台(force-dynamic)
export const dynamic = "force-static";

function formatDate(iso: string): string {
  // 2026-09-10 → 2026 年 9 月 10 日
  const [y, m, d] = iso.split("-").map(Number);
  return `${y} 年 ${m} 月 ${d} 日`;
}

export default function ChangelogPage() {
  return (
    <div className="gravity-final-site">
      <header className="gravity-final-nav">
        <a className="gravity-final-brand" href="/"><span>◇</span> Gravity</a>
        <nav aria-label="官网导航">
          <a href="/">首页</a>
          <a href="/download">下载</a>
          <a href="/tutorial">使用教程</a>
          <a aria-current="page" href="/changelog">更新日志</a>
          <a href="/privacy-policy">隐私政策</a>
        </nav>
      </header>

      <main style={{ width: "min(880px, calc(100% - 56px))", margin: "60px auto 80px" }}>
        <div style={{ marginBottom: 32 }}>
          <span className="gravity-eyebrow">
            <Calendar className="size-3" /> 更新日志
          </span>
          <h1 style={{ fontSize: 40, margin: "16px 0 12px", letterSpacing: "-0.03em" }}>每次发版的来龙去脉</h1>
          <p style={{ color: "var(--ge-muted)", lineHeight: 1.7 }}>
            按倒序排列。重大变更放 highlights,M3 起会从 PR 自动抓首版(M1 owner 手写)。
          </p>
        </div>

        {CHANGELOG.map((entry) => (
          <article
            key={entry.version}
            data-testid={`changelog-entry-${entry.version}`}
            style={{
              padding: "28px 32px",
              marginBottom: 18,
              border: "1px solid var(--ge-line)",
              borderRadius: 18,
              background: "#ffffff",
              boxShadow: "0 6px 22px rgba(26, 36, 30, 0.04)",
            }}
          >
            <header
              style={{
                display: "flex",
                alignItems: "baseline",
                gap: 14,
                marginBottom: 16,
                paddingBottom: 14,
                borderBottom: "1px solid var(--ge-line)",
              }}
            >
              <h2 style={{ margin: 0, fontSize: 26, letterSpacing: "-0.02em" }}>v{entry.version}</h2>
              <time style={{ color: "var(--ge-muted)", fontSize: 13 }}>{formatDate(entry.date)}</time>
            </header>

            {entry.highlights && entry.highlights.length > 0 && (
              <section style={{ marginBottom: 16 }}>
                <h3
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                    fontSize: 11,
                    letterSpacing: "0.13em",
                    color: "var(--ge-lime)",
                    textTransform: "uppercase",
                    marginBottom: 8,
                  }}
                >
                  <Sparkles className="size-3" /> 亮点
                </h3>
                <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
                  {entry.highlights.map((h, i) => (
                    <li
                      key={i}
                      style={{
                        padding: "10px 0",
                        paddingLeft: 16,
                        position: "relative",
                        color: "var(--ge-text)",
                        lineHeight: 1.7,
                        fontSize: 14,
                      }}
                    >
                      <span
                        style={{
                          position: "absolute",
                          left: 0,
                          top: 18,
                          width: 6,
                          height: 6,
                          borderRadius: "50%",
                          background: "var(--ge-lime)",
                        }}
                      />
                      {h}
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <ChangelogSection
              icon={<Wrench className="size-3" />}
              title="新增"
              items={entry.added}
              bulletColor="#10b981"
            />
            {entry.fixed && entry.fixed.length > 0 && (
              <ChangelogSection
                icon={<Wrench className="size-3" />}
                title="修复"
                items={entry.fixed}
                bulletColor="#f59e0b"
              />
            )}
            {entry.known && entry.known.length > 0 && (
              <ChangelogSection
                icon={<CircleAlert className="size-3" />}
                title="已知问题"
                items={entry.known}
                bulletColor="#dc2626"
              />
            )}
          </article>
        ))}

        <p style={{ marginTop: 32, color: "var(--ge-muted)", fontSize: 13, lineHeight: 1.7 }}>
          更早版本(M0 之前)的变更记录,见 GitHub{" "}
          <a
            href="https://github.com/giacuongvu50-star/Auto-Work/commits/main"
            target="_blank"
            rel="noreferrer"
            style={{ color: "var(--ge-lime)" }}
          >
            提交历史
          </a>
          。
        </p>
      </main>

      <footer className="gravity-final-footer">
        <span>◇ Gravity</span>
        <p>© 引力场 Gravity</p>
        {/* 取最新一条 entry 自动渲染版本号,新发版加 entry 时不用手动改 footer */}
        <p>v{CHANGELOG[0].version} · {CHANGELOG[0].date}</p>
      </footer>
    </div>
  );
}

function ChangelogSection({
  icon,
  title,
  items,
  bulletColor,
}: {
  icon: React.ReactNode;
  title: string;
  items: string[];
  bulletColor: string;
}) {
  return (
    <section style={{ marginBottom: 14 }}>
      <h3
        style={{
          display: "flex",
          alignItems: "center",
          gap: 6,
          fontSize: 11,
          letterSpacing: "0.13em",
          color: "var(--ge-muted)",
          textTransform: "uppercase",
          marginBottom: 6,
        }}
      >
        {icon} {title}
      </h3>
      <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
        {items.map((item, i) => (
          <li
            key={i}
            style={{
              padding: "6px 0",
              paddingLeft: 16,
              position: "relative",
              color: "var(--ge-text)",
              lineHeight: 1.6,
              fontSize: 13,
            }}
          >
            <span
              style={{
                position: "absolute",
                left: 0,
                top: 14,
                width: 5,
                height: 5,
                borderRadius: "50%",
                background: bulletColor,
              }}
            />
            {item}
          </li>
        ))}
      </ul>
    </section>
  );
}
