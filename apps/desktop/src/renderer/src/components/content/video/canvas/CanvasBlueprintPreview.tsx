import { createNodeId } from '@gravity/core';

export interface BlueprintMeta {
  nodeCountLabel: string;
  ratioLabel: string;
  featureLabel: string;
  useCase: string;
}

export const BLUEPRINT_META: Record<string, BlueprintMeta> = {
  'builtin-short-drama': {
    nodeCountLabel: '10 节点',
    ratioLabel: '9:16 竖屏',
    featureLabel: '约 15s 成片',
    useCase: '适合剧情短片、人物故事与系列短剧',
  },
  'builtin-product-promo': {
    nodeCountLabel: '10 节点',
    ratioLabel: '9:16 竖屏',
    featureLabel: '尾帧接续链',
    useCase: '适合抖音 / 视频号 / 小红书产品种草',
  },
  'builtin-sequence-grid': {
    nodeCountLabel: '4 节点',
    ratioLabel: '2×2 四连镜',
    featureLabel: '一图出四镜',
    useCase: '适合角色一致性测试与快速分镜验证',
  },
  'builtin-photo-carousel': {
    nodeCountLabel: '5 节点',
    ratioLabel: '3:4 图文',
    featureLabel: '封面 + 3 内页',
    useCase: '适合小红书 / 抖音图文笔记与多图轮播',
  },
};

export function createScriptStarterGraph() {
  return {
    nodes: [
      {
        id: createNodeId('prompt'),
        type: 'PromptNode',
        position: { x: 180, y: 140 },
        data: {
          snapshot: { name: '分镜脚本' },
          params: {
            text: '',
            prompt: '',
          },
          versions: [],
        },
      },
    ],
    edges: [],
  };
}

interface CanvasBlueprintPreviewProps {
  blueprintId: string;
}

/**
 * 轻量纯 SVG 节点拓扑缩略图：
 * 直观呈现每套工作流蓝图的分区结构与连线形态，亮/暗双主题自动适配。
 */
export function CanvasBlueprintPreview({ blueprintId }: CanvasBlueprintPreviewProps) {
  if (blueprintId === 'builtin-short-drama') {
    return (
      <div className="gravity-hub-preview" aria-hidden="true">
        <svg viewBox="0 0 320 104" className="h-full w-full" fill="none">
          {/* 4 分区轻底框 */}
          <rect x="10" y="12" width="66" height="80" rx="8" fill="rgba(139,92,246,0.08)" stroke="rgba(139,92,246,0.34)" strokeDasharray="3 3" />
          <rect x="90" y="12" width="66" height="80" rx="8" fill="rgba(245,158,11,0.08)" stroke="rgba(245,158,11,0.34)" strokeDasharray="3 3" />
          <rect x="170" y="12" width="66" height="80" rx="8" fill="rgba(244,63,94,0.08)" stroke="rgba(244,63,94,0.34)" strokeDasharray="3 3" />
          <rect x="250" y="24" width="60" height="56" rx="8" fill="rgba(16,185,129,0.10)" stroke="rgba(16,185,129,0.42)" />

          {/* 连线 */}
          <path d="M68 38 C79 38 79 32 98 32" stroke="#8b5cf6" strokeWidth="1.6" strokeOpacity="0.7" />
          <path d="M68 68 C79 68 79 54 98 54" stroke="#8b5cf6" strokeWidth="1.6" strokeOpacity="0.55" />
          <path d="M68 68 C79 68 79 76 98 76" stroke="#8b5cf6" strokeWidth="1.6" strokeOpacity="0.45" />
          <path d="M148 32 L178 32" stroke="#f59e0b" strokeWidth="1.6" strokeOpacity="0.75" />
          <path d="M148 54 L178 54" stroke="#f59e0b" strokeWidth="1.6" strokeOpacity="0.75" />
          <path d="M148 76 L178 76" stroke="#f59e0b" strokeWidth="1.6" strokeOpacity="0.75" />
          <path d="M228 32 C240 32 240 46 258 46" stroke="#10b981" strokeWidth="1.6" strokeOpacity="0.75" />
          <path d="M228 54 L258 54" stroke="#10b981" strokeWidth="1.6" strokeOpacity="0.75" />
          <path d="M228 76 C240 76 240 62 258 62" stroke="#10b981" strokeWidth="1.6" strokeOpacity="0.75" />

          {/* 设定区节点 */}
          <rect x="18" y="26" width="50" height="22" rx="5" fill="var(--gc-card-bg)" stroke="#8b5cf6" strokeWidth="1.2" />
          <text x="43" y="40" textAnchor="middle" fontSize="8.5" fontWeight="600" fill="var(--gc-text)">角色定妆</text>
          <rect x="18" y="56" width="50" height="22" rx="5" fill="var(--gc-card-bg)" stroke="#8b5cf6" strokeWidth="1.2" />
          <text x="43" y="70" textAnchor="middle" fontSize="8.5" fontWeight="600" fill="var(--gc-text)">场景参考</text>

          {/* 3 镜分镜图 */}
          {[22, 44, 66].map((y, idx) => (
            <g key={y}>
              <rect x="98" y={y} width="50" height="18" rx="4.5" fill="var(--gc-card-bg)" stroke="#f59e0b" strokeWidth="1.15" />
              <text x="123" y={y + 12} textAnchor="middle" fontSize="8" fill="var(--gc-text)">分镜图 {idx + 1}</text>
            </g>
          ))}

          {/* 3 镜视频 */}
          {[22, 44, 66].map((y, idx) => (
            <g key={y}>
              <rect x="178" y={y} width="50" height="18" rx="4.5" fill="var(--gc-card-bg)" stroke="#f43f5e" strokeWidth="1.15" />
              <text x="203" y={y + 12} textAnchor="middle" fontSize="8" fill="var(--gc-text)">视频 {idx + 1}</text>
            </g>
          ))}

          {/* 最终成片 */}
          <rect x="258" y="37" width="44" height="30" rx="6" fill="rgba(16,185,129,0.16)" stroke="#10b981" strokeWidth="1.35" />
          <text x="280" y="55" textAnchor="middle" fontSize="8.5" fontWeight="700" fill="#10b981">成片</text>
        </svg>
      </div>
    );
  }

  if (blueprintId === 'builtin-product-promo') {
    return (
      <div className="gravity-hub-preview" aria-hidden="true">
        <svg viewBox="0 0 320 104" className="h-full w-full" fill="none">
          {/* 阶段连接弧（高亮尾帧接续链） */}
          <path d="M72 48 L104 48" stroke="#8b5cf6" strokeWidth="1.8" />
          <path d="M168 48 L194 48" stroke="#f43f5e" strokeWidth="2.2" />
          <path d="M168 53 L194 53" stroke="#f43f5e" strokeWidth="1.1" strokeDasharray="2.5 2.5" strokeOpacity="0.8" />
          <path d="M254 48 L272 48" stroke="#10b981" strokeWidth="1.8" />

          {/* 顶部尾帧接续标注 */}
          <rect x="114" y="12" width="130" height="16" rx="8" fill="rgba(244,63,94,0.12)" stroke="rgba(244,63,94,0.35)" />
          <text x="179" y="23" textAnchor="middle" fontSize="8" fontWeight="600" fill="#f43f5e">尾帧自动接续 · 丝滑转场</text>

          {/* 4 节点卡片 */}
          <rect x="14" y="34" width="58" height="34" rx="7" fill="var(--gc-card-bg)" stroke="#8b5cf6" strokeWidth="1.25" />
          <text x="43" y="49" textAnchor="middle" fontSize="8.5" fontWeight="600" fill="var(--gc-text)">产品设定</text>
          <text x="43" y="61" textAnchor="middle" fontSize="7.2" fill="var(--gc-muted)">痛点钩子</text>

          <rect x="104" y="34" width="64" height="34" rx="7" fill="var(--gc-card-bg)" stroke="#f59e0b" strokeWidth="1.25" />
          <text x="136" y="49" textAnchor="middle" fontSize="8.5" fontWeight="600" fill="var(--gc-text)">镜 1 · 吸睛</text>
          <text x="136" y="61" textAnchor="middle" fontSize="7.2" fill="var(--gc-muted)">首帧画面</text>

          <rect x="194" y="34" width="60" height="34" rx="7" fill="var(--gc-card-bg)" stroke="#f43f5e" strokeWidth="1.25" />
          <text x="224" y="49" textAnchor="middle" fontSize="8.5" fontWeight="600" fill="var(--gc-text)">镜 2 · 演示</text>
          <text x="224" y="61" textAnchor="middle" fontSize="7.2" fill="var(--gc-muted)">接续高光</text>

          <rect x="272" y="34" width="36" height="34" rx="7" fill="rgba(16,185,129,0.16)" stroke="#10b981" strokeWidth="1.35" />
          <text x="290" y="54" textAnchor="middle" fontSize="8.5" fontWeight="700" fill="#10b981">成片</text>

          {/* 底部进度节奏线 */}
          <rect x="20" y="82" width="280" height="4" rx="2" fill="var(--gc-border)" fillOpacity="0.6" />
          <rect x="20" y="82" width="84" height="4" rx="2" fill="#8b5cf6" fillOpacity="0.7" />
          <rect x="110" y="82" width="106" height="4" rx="2" fill="#f43f5e" fillOpacity="0.75" />
          <rect x="222" y="82" width="78" height="4" rx="2" fill="#10b981" fillOpacity="0.8" />
        </svg>
      </div>
    );
  }

  if (blueprintId === 'builtin-sequence-grid') {
    return (
      <div className="gravity-hub-preview" aria-hidden="true">
        <svg viewBox="0 0 320 104" className="h-full w-full" fill="none">
          <path d="M76 52 L106 52" stroke="#8b5cf6" strokeWidth="1.8" />
          <path d="M182 52 L208 52" stroke="#f59e0b" strokeWidth="1.8" />
          <path d="M262 52 L276 52" stroke="#10b981" strokeWidth="1.8" />

          {/* 主角参考 */}
          <rect x="14" y="32" width="62" height="40" rx="7" fill="var(--gc-card-bg)" stroke="#8b5cf6" strokeWidth="1.25" />
          <circle cx="45" cy="46" r="6" fill="rgba(139,92,246,0.22)" stroke="#8b5cf6" strokeWidth="1.1" />
          <text x="45" y="64" textAnchor="middle" fontSize="8" fontWeight="600" fill="var(--gc-text)">主角定妆</text>

          {/* 2×2 四宫格分镜板 */}
          <rect x="106" y="18" width="76" height="68" rx="8" fill="var(--gc-card-bg)" stroke="#f59e0b" strokeWidth="1.35" />
          <rect x="113" y="25" width="28" height="21" rx="3.5" fill="rgba(245,158,11,0.16)" stroke="rgba(245,158,11,0.55)" />
          <rect x="147" y="25" width="28" height="21" rx="3.5" fill="rgba(245,158,11,0.12)" stroke="rgba(245,158,11,0.4)" />
          <rect x="113" y="51" width="28" height="21" rx="3.5" fill="rgba(245,158,11,0.12)" stroke="rgba(245,158,11,0.4)" />
          <rect x="147" y="51" width="28" height="21" rx="3.5" fill="rgba(245,158,11,0.22)" stroke="#f59e0b" />
          <text x="144" y="81" textAnchor="middle" fontSize="7.2" fontWeight="600" fill="var(--gc-muted)">2×2 四宫格</text>

          {/* 精选生视频 */}
          <rect x="208" y="32" width="54" height="40" rx="7" fill="var(--gc-card-bg)" stroke="#f43f5e" strokeWidth="1.25" />
          <polygon points="231,44 231,55 241,49.5" fill="#f43f5e" fillOpacity="0.8" />
          <text x="235" y="65" textAnchor="middle" fontSize="7.8" fontWeight="600" fill="var(--gc-text)">精选生视频</text>

          {/* 成片 */}
          <rect x="276" y="34" width="34" height="36" rx="7" fill="rgba(16,185,129,0.16)" stroke="#10b981" strokeWidth="1.35" />
          <text x="293" y="55" textAnchor="middle" fontSize="8.5" fontWeight="700" fill="#10b981">成片</text>
        </svg>
      </div>
    );
  }

  if (blueprintId === 'builtin-photo-carousel') {
    return (
      <div className="gravity-hub-preview" aria-hidden="true">
        <svg viewBox="0 0 320 104" className="h-full w-full" fill="none">
          {/* 2 分区底框 */}
          <rect x="12" y="14" width="74" height="76" rx="8" fill="rgba(139,92,246,0.08)" stroke="rgba(139,92,246,0.34)" strokeDasharray="3 3" />
          <rect x="106" y="10" width="202" height="84" rx="8" fill="rgba(245,158,11,0.08)" stroke="rgba(245,158,11,0.34)" strokeDasharray="3 3" />

          {/* 风格基准连线到 4 张图文卡 */}
          <path d="M78 52 C94 52 94 34 118 34" stroke="#8b5cf6" strokeWidth="1.6" strokeOpacity="0.75" />
          <path d="M78 52 C94 52 94 70 118 70" stroke="#8b5cf6" strokeWidth="1.6" strokeOpacity="0.6" />
          <path d="M78 52 C110 52 170 34 214 34" stroke="#8b5cf6" strokeWidth="1.2" strokeOpacity="0.4" strokeDasharray="2.5 2.5" />
          <path d="M78 52 C110 52 170 70 214 70" stroke="#8b5cf6" strokeWidth="1.2" strokeOpacity="0.4" strokeDasharray="2.5 2.5" />

          {/* 风格基准卡 */}
          <rect x="20" y="31" width="58" height="42" rx="7" fill="var(--gc-card-bg)" stroke="#8b5cf6" strokeWidth="1.3" />
          <text x="49" y="49" textAnchor="middle" fontSize="8.5" fontWeight="600" fill="var(--gc-text)">风格基准</text>
          <text x="49" y="62" textAnchor="middle" fontSize="7.2" fill="var(--gc-muted)">统一光影色调</text>

          {/* 4 张 3:4 图文卡 */}
          <rect x="118" y="20" width="84" height="28" rx="6" fill="rgba(16,185,129,0.12)" stroke="#10b981" strokeWidth="1.3" />
          <text x="160" y="37" textAnchor="middle" fontSize="8.2" fontWeight="700" fill="#10b981">图 1 · 封面主图</text>

          <rect x="214" y="20" width="84" height="28" rx="6" fill="var(--gc-card-bg)" stroke="#f59e0b" strokeWidth="1.2" />
          <text x="256" y="37" textAnchor="middle" fontSize="8" fontWeight="600" fill="var(--gc-text)">图 2 · 场景痛点</text>

          <rect x="118" y="56" width="84" height="28" rx="6" fill="var(--gc-card-bg)" stroke="#f59e0b" strokeWidth="1.2" />
          <text x="160" y="73" textAnchor="middle" fontSize="8" fontWeight="600" fill="var(--gc-text)">图 3 · 核心亮点</text>

          <rect x="214" y="56" width="84" height="28" rx="6" fill="var(--gc-card-bg)" stroke="#f59e0b" strokeWidth="1.2" />
          <text x="256" y="73" textAnchor="middle" fontSize="8" fontWeight="600" fill="var(--gc-text)">图 4 · 总结收尾</text>
        </svg>
      </div>
    );
  }

  return (
    <div className="gravity-hub-preview" aria-hidden="true">
      <svg viewBox="0 0 320 104" className="h-full w-full" fill="none">
        <path d="M90 52 L134 52" stroke="#10b981" strokeWidth="1.8" />
        <path d="M196 52 L236 52" stroke="#10b981" strokeWidth="1.8" />
        <rect x="26" y="34" width="64" height="36" rx="7" fill="var(--gc-card-bg)" stroke="#10b981" strokeWidth="1.2" />
        <text x="58" y="55" textAnchor="middle" fontSize="8.5" fontWeight="600" fill="var(--gc-text)">起始节点</text>
        <rect x="134" y="34" width="62" height="36" rx="7" fill="var(--gc-card-bg)" stroke="#10b981" strokeWidth="1.2" />
        <text x="165" y="55" textAnchor="middle" fontSize="8.5" fontWeight="600" fill="var(--gc-text)">自定义链路</text>
        <rect x="236" y="34" width="58" height="36" rx="7" fill="rgba(16,185,129,0.15)" stroke="#10b981" strokeWidth="1.3" />
        <text x="265" y="55" textAnchor="middle" fontSize="8.5" fontWeight="700" fill="#10b981">交付输出</text>
      </svg>
    </div>
  );
}
