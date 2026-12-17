/**
 * plans 档位种子数据(24-A §6.1 决策矩阵 + §6.1.4 推荐价格)
 *
 * 档位阶梯见下方 PLANS_SEED 的注释(2026-09-18 Owner 定为 5 档)。
 * 后续调整价格 / 配额,直接改本文件,启动 hook 走 ON CONFLICT DO UPDATE 自动 upsert
 * (见 seedPlans.ts)。
 *
 * 配额档 `monthly_quota` 形如 `{ llm_flash_tokens: 1_000_000, llm_pro_tokens: 200_000 }`,
 * 单位是 token 数(非 RMB)。客户端按此判断 quota.exhausted 阈值(80% / 100%)。
 */

export interface PlanSeed {
  /** 档位 id。**不写死联合类型**:档位增减只改 PLANS_SEED,这里跟着它的字面量走 */
  id: string;
  displayName: string;
  priceCents: number;
  currency: "CNY";
  monthlyQuota: {
    llm_flash_tokens: number;
    llm_pro_tokens: number;
  };
  /**
   * 档位权益(2026-09-21,见 docs/30-plan-entitlements.md)。
   *
   * 这是**基线值** —— 管理员可以在后台覆写(写入 `plan_overrides`,读取时覆写优先,
   * 见 `lib/billing/entitlements.ts`)。
   *
   * 与 `monthlyQuota` 并存、不互相替代:token 配额是**成本护栏**(防滥用),
   * 权益是**产品边界**(用户买的是能跑多少活,不是多少 token),用户侧只展示后者。
   */
  entitlements: {
    /** 可建档案数(一个产品 / 一个号 = 一个档案) */
    maxProfiles: number;
    /** 可绑定平台账号数(只算账号中心的 media_accounts) */
    maxAccounts: number;
    /** 每个自然月的发布条数上限 */
    monthlyPublishLimit: number;
    /**
     * 每天的图片生成张数上限(2026-09-22 加,见 docs/30 §5.4)。
     *
     * **与上面三项性质不同**:上面三项由服务端在创建入口拦,这一项**只能由客户端拦** ——
     * 图片走 BYOK(用户自己的 MiniMax Key 直连海螺),请求不经过服务端,服务端无从拒绝。
     * 这里下发的是**额度的数值**,拦不拦得住取决于客户端自觉。改之前先读 docs/30 §5.4
     * 的代价说明,别把它当防滥用手段。
     */
    imageDailyQuota: number;
    /**
     * 每天的**视频**生成条数上限(2026-09-23 加,见 docs/30 §5.5)。
     *
     * 与 `imageDailyQuota` 完全同构:值由这里下发,**拦在客户端**(BYOK,请求不经过我们)。
     * 单条视频的成本比单张图片高一个量级(H3 走按量计费),所以额度定得更紧。
     */
    videoDailyQuota: number;
    taskImageRequestLimit?: number;
    taskImageRepairLimit?: number;
    taskVideoStartLimit?: number;
  };
  overagePolicy: "hard_limit" | "soft_limit" | "queue";
  active: boolean;
}

/**
 * 档位阶梯(2026-09-18 由 Owner 定 5 档)。
 *
 * | 档位 | 价格 | Flash | Pro |
 * | --- | --- | --- | --- |
 * | Free | ¥0 | 100 万 | 10 万 |
 * | Pro | ¥39 | 1 亿 | 2000 万 |
 * | Plus | ¥99 | 2.5 亿 | 5000 万 |
 * | Business | ¥199 | 5 亿 | 1 亿 |
 * | ~~Studio~~ | ~~¥599~~ | ~~20 亿~~ | ~~4 亿~~ | ← 2026-09-21 下架
 *
 * Plus 的数值是补齐阶梯时按「相邻档位取中」定的(Pro 与 Business 之间,2.5 亿 / 5000 万)。
 * 要调直接改这里 —— `seedPlans()` 是 upsert,下次启动即同步到库
 * (但**已付费用户的额度会随之变**,上线前定下来最好)。
 *
 * **Studio 为什么下架**:它是补齐五档时按「Business 的 4 倍配额、3 倍价格」硬凑出来的,
 * 定位与前四档没有区别(各档功能完全一致,只有量差),也没有任何真实用户落到那一档 ——
 * 价格缺依据。
 *
 * > 注意「各档功能完全一致」是 **Studio 下架当时(2026-09-21)的判断依据,不是现状** ——
 * > 同日落地的档位权益(档案数 / 账号数 / 每月发布条数)已经在服务端真会拦,
 * > 各档从此有用户能感知的差异。见 `docs/30-plan-entitlements.md`。
 *
 * 下架走 `active: false` **软关,不是删条目**:删条目 upsert 不会动库里
 * 已有的行,而 `active: false` 会被 `/billing/plans` 的 `where(active = true)` 挡掉,
 * 前端自动不再展示。条目留着,将来要恢复改回 `true` 即可。
 */
export const PLANS_SEED: readonly PlanSeed[] = [
  {
    id: "free",
    displayName: "Free",
    priceCents: 0,
    currency: "CNY",
    monthlyQuota: { llm_flash_tokens: 1_000_000, llm_pro_tokens: 100_000 },
    // imageDailyQuota 取与 monthlyPublishLimit 同一阶梯形状(1 : 4 : 10 : ~33),
    // 数值是拍的 —— 管理员可随时在 /admin/plans 改,上线后按真实用量校准
    entitlements: {
      maxProfiles: 1,
      maxAccounts: 2,
      monthlyPublishLimit: 15,
      imageDailyQuota: 3,
      videoDailyQuota: 1,
      taskImageRequestLimit: 18, taskImageRepairLimit: 9,
    },
    overagePolicy: "hard_limit",
    active: true,
  },
  {
    id: "pro",
    displayName: "Pro",
    priceCents: 3_900, // ¥39
    currency: "CNY",
    monthlyQuota: { llm_flash_tokens: 100_000_000, llm_pro_tokens: 20_000_000 },
    entitlements: {
      maxProfiles: 3,
      maxAccounts: 5,
      monthlyPublishLimit: 60,
      imageDailyQuota: 12,
      videoDailyQuota: 4,
      taskImageRequestLimit: 18, taskImageRepairLimit: 9,
    },
    overagePolicy: "hard_limit",
    active: true,
  },
  {
    id: "plus",
    displayName: "Plus",
    priceCents: 9_900, // ¥99
    currency: "CNY",
    monthlyQuota: { llm_flash_tokens: 250_000_000, llm_pro_tokens: 50_000_000 },
    entitlements: {
      maxProfiles: 5,
      maxAccounts: 10,
      monthlyPublishLimit: 150,
      imageDailyQuota: 30,
      videoDailyQuota: 10,
      taskImageRequestLimit: 18, taskImageRepairLimit: 9,
    },
    overagePolicy: "hard_limit",
    active: true,
  },
  {
    id: "business",
    displayName: "Business",
    priceCents: 19_900, // ¥199
    currency: "CNY",
    monthlyQuota: { llm_flash_tokens: 500_000_000, llm_pro_tokens: 100_000_000 },
    entitlements: {
      maxProfiles: 10,
      maxAccounts: 25,
      monthlyPublishLimit: 500,
      imageDailyQuota: 100,
      videoDailyQuota: 30,
      taskImageRequestLimit: 18, taskImageRepairLimit: 9,
    },
    overagePolicy: "hard_limit",
    active: true,
  },
  // 2026-09-21 下架(见文件头注释)。条目保留:`seedPlans()` 会把 active 同步成 false,
  // 之后 `/billing/plans` 不再返回它,用户侧订阅页自动少一档。
  {
    id: "studio",
    displayName: "Studio",
    priceCents: 59_900, // ¥599
    currency: "CNY",
    monthlyQuota: { llm_flash_tokens: 2_000_000_000, llm_pro_tokens: 400_000_000 },
    // 已下架,数值只保持一致(沿用它的 4 倍配额设定),不对外展示
    entitlements: {
      maxProfiles: 40,
      maxAccounts: 100,
      monthlyPublishLimit: 2_000,
      imageDailyQuota: 400,
      videoDailyQuota: 120,
      taskImageRequestLimit: 18, taskImageRepairLimit: 9,
    },
    overagePolicy: "hard_limit",
    active: false,
  },
] as const;

/**
 * 业务常量,供其他模块直接引用(避免硬编码 'pro' / 'business' 等字符串)。
 *
 * 档位会增减,**不要在调用处再手写一份 id 白名单** —— 用下面的 `ACTIVE_PLAN_IDS` /
 * `PAID_PLAN_IDS`,它们从 PLANS_SEED 派生。这个仓库已经被「手抄枚举过期」咬过好几次:
 * 2026-09-18 数出三处(admin 改档位 / admin API / checkout),2026-09-21 又抓到一处
 * —— admin 用户列表的筛选下拉,加 Plus 时没跟上,于是管理员根本筛不到 Plus 用户。
 */
export const PLAN_IDS = {
  FREE: "free",
  PRO: "pro",
  PLUS: "plus",
  BUSINESS: "business",
  STUDIO: "studio",
} as const;

/**
 * **在售**档位 id(`active: true`)。
 *
 * 「让用户切到某个档位」的入口一律用这个,不要用"全部档位" —— 下架走的是 `active: false`
 * 软关,条目仍然躺在 PLANS_SEED 里,放行下架档位就等于允许把用户设成一个已不再提供的档位。
 * 这不是假设:Studio 下架之后,管理员照样能把它设给用户,直到这次收紧。
 *
 * (原先这里是个 `ALL_PLAN_IDS = PLANS_SEED.map(...)`。删掉它而不是留着:它没有别的
 * 调用方,而一个"全部档位"的导出迟早又会被当成合法性白名单用 —— 上面那个坑就是这么来的。)
 */
export const ACTIVE_PLAN_IDS: readonly string[] = PLANS_SEED.filter((p) => p.active).map(
  (p) => p.id,
);

/**
 * 可下单的档位 id(**在售**且价格 > 0;下单 / 升级入口只允许这些)。
 *
 * `p.active` 这一层不能省:下架走的是 `active: false` 软关,条目仍在 PLANS_SEED 里,
 * 只看价格的话下架档位照样能下单 —— 那「下架」就只剩前端不显示了,后端照单全收。
 */
export const PAID_PLAN_IDS: readonly string[] = PLANS_SEED.filter(
  (p) => p.active && p.priceCents > 0,
).map((p) => p.id);

/** 当前周期(自然月)的起止 epoch ms,供 tenant_quotas 初始化。 */
export function currentPeriodRange(now: Date = new Date()): {
  periodStart: number;
  periodEnd: number;
  resetAt: number;
} {
  const periodStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0));
  const periodEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1, 0, 0, 0, 0));
  const resetAt = periodEnd;
  return {
    periodStart: periodStart.getTime(),
    periodEnd: periodEnd.getTime(),
    resetAt: resetAt.getTime(),
  };
}
