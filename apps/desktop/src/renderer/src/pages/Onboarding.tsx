import { useRef, useState } from "react";
import { ArrowRight, Check, MessageCircle, Rocket, Sprout, Workflow } from "lucide-react";
import type { Line } from "@gravity/core";
import './onboarding.css';

interface OnboardingProps {
  onSelect: (line: Line) => void | Promise<void>;
  onOpenCanvas?: () => void;
}

const routes = [
  {
    line: 'product' as const,
    badge: '适合已有产品 / 服务',
    title: '推广我的产品',
    description: '已经有产品或服务，想让合适的人看见。',
    examples: '工具、App、小程序、网站，或你提供的服务',
    Icon: Rocket,
    question: '你的产品想帮人解决什么具体麻烦？',
    hint: '可以从一个真实使用场景开始，不需要准备商业计划。',
  },
  {
    line: 'personal' as const,
    badge: '适合个人 IP / 内容起号',
    title: '从零起一个号',
    description: '想分享经验或兴趣，还没想好第一篇发什么。',
    examples: '工作经验、生活记录、兴趣分享，都可以开始',
    Icon: Sprout,
    question: '最近，你主要把时间花在哪件事情上？',
    hint: '工作、学习、生活或爱好，说一件熟悉的事就好。',
  },
];

const steps = [
  { title: '先定方向', detail: '你说实际情况，我帮你缩小方向。' },
  { title: '完成第一篇作品', detail: '确定选题，再准备文案和需要的素材。' },
  { title: '发布并看反馈', detail: '你确认内容、账号与时间再提交；发出后一起看真实反馈。' },
];

export default function Onboarding({ onSelect, onOpenCanvas }: OnboardingProps) {
  const [line, setLine] = useState<Line>('product');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const locked = useRef(false);
  const selected = routes.find(route => route.line === line)!;

  async function begin() {
    if (locked.current) return;
    locked.current = true;
    setPending(true);
    setError('');
    try {
      await onSelect(line);
    } catch (e) {
      setError(e instanceof Error ? e.message : '连接暂时不可用，请重试。');
    } finally {
      locked.current = false;
      setPending(false);
    }
  }

  return (
    <main className="starter-page">
      <div className="starter-card">
        <header className="starter-heading">
          <span className="starter-eyebrow">选择起步方式</span>
          <h1>先做出你的第一篇内容</h1>
          <p>不用先学会运营。告诉我你想做什么，我们从一个问题开始。</p>
        </header>

        <div className="starter-layout">
          <section className="starter-choice" aria-labelledby="starter-choice-title">
            <h2 id="starter-choice-title">你现在更接近哪种情况？</h2>
            <fieldset disabled={pending}>
              <legend className="sr-only">选择开始方向</legend>
              {routes.map(({ line: value, badge, title, description, examples, Icon }) => (
                <label key={value} className="starter-route" data-selected={line === value}>
                  <input
                    type="radio"
                    name="starter-route"
                    value={value}
                    checked={line === value}
                    onChange={() => {
                      setLine(value);
                      setError('');
                    }}
                  />
                  <span className="starter-route-icon" aria-hidden="true">
                    <Icon size={20} />
                  </span>
                  <span className="starter-route-body">
                    <em className="starter-route-badge">{badge}</em>
                    <strong>{title}</strong>
                    <span>{description}</span>
                    <small>{examples}</small>
                  </span>
                  <Check className="starter-selected" size={18} aria-hidden="true" />
                </label>
              ))}
            </fieldset>
            <details className="starter-help">
              <summary>还不确定选哪个？</summary>
              <p>
                想让人了解或使用你已有的产品，选「推广我的产品」；想围绕自己的经验或兴趣持续分享，选「从零起一个号」。两者都有时，先选你这次最想完成的目标。
              </p>
            </details>
          </section>

          <section className="starter-preview" aria-labelledby="starter-preview-title">
            <h2 id="starter-preview-title">
              <MessageCircle size={18} aria-hidden="true" />
              接下来，我们会这样开始
            </h2>
            <p className="starter-question">{selected.question}</p>
            <p className="starter-hint">{selected.hint}</p>

            <details className="starter-help">
              <summary>查看从选题到发布的三个步骤</summary>
              <ol className="starter-path">
              {steps.map((step, index) => (
                <li key={step.title}>
                  <span className="starter-step-index" aria-hidden="true">
                    {index + 1}
                  </span>
                  <div>
                    <strong>{step.title}</strong>
                    <span>{step.detail}</span>
                  </div>
                </li>
              ))}
              </ol>
            </details>

            <button
              className="starter-start"
              type="button"
              disabled={pending}
              onClick={() => void begin()}
            >
              <span>{pending ? '正在进入对话…' : `开始${line === 'product' ? '聊产品' : '聊我的想法'}`}</span>
              <ArrowRight size={18} aria-hidden="true" />
            </button>
            <p className="starter-note">先聊想法，不会自动生成图片、视频或发布内容。</p>

            {error && (
              <div className="starter-error" role="alert">
                <strong>暂时没能进入对话</strong>
                <p>{error}</p>
                <button type="button" disabled={pending} onClick={() => void begin()}>
                  重试进入对话
                </button>
              </div>
            )}
          </section>
        </div>

        <footer className="starter-footer">
          <span>后续随时可以在左上角切换工作空间或修改创作方向</span>
          {onOpenCanvas && (
            <button
              type="button"
              className="starter-canvas-shortcut"
              disabled={pending}
              onClick={onOpenCanvas}
            >
              <Workflow size={15} aria-hidden="true" />
              <span>先直接做视频？进入创作画布</span>
              <ArrowRight size={14} aria-hidden="true" />
            </button>
          )}
        </footer>
      </div>
    </main>
  );
}
