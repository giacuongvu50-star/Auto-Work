import { randomUUID } from "node:crypto";
/**
 * 桌面端更新分发:数据层与状态流转(配套 docs/29-desktop-update-distribution.md)。
 *
 * 状态机:`draft`(CI 登记,待下发)→ `active`(已下发,客户端能看到)→ `paused`
 * (暂停,客户端看不到这个版本)→ `superseded`(被新版本取代)。
 *
 * 为什么「下发 / 暂停 / 回滚」都是改状态而不是改文件:客户端只问我们自己的
 * `/updates/<platform>/latest*.yml`,清单由这里按状态实时渲染 —— 所以暂停是**立即生效**的,
 * 不需要去动磁盘上的任何文件,也不会和数据库状态分叉。
 */

import { parseReleaseInput, releasePackagePath } from "./registerInput";
import { inspectPackageFile } from "./packageFile";
import { and, desc, eq, ne, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { desktopReleases, desktopUpdatePolicy } from "@/lib/db/schema";
import type { UpdateManifestFile } from "./manifest";

/** 包体根目录。CI 把产物 rsync 到这里,登记接口只允许登记这个目录下的文件 */
export function releasesRoot(): string {
  return process.env.UPDATE_RELEASES_DIR ?? "/var/gravity/releases";
}

export type ReleaseStatus = "draft" | "active" | "paused" | "superseded";

export interface ReleaseRow {
  id: string;
  version: string;
  platform: string;
  arch: string;
  channel: string;
  filename: string;
  filePath: string;
  sizeBytes: number;
  sha512: string;
  status: ReleaseStatus;
  createdAt: Date;
  releasedAt: Date | null;
  releasedBy: string | null;
}

/** 管理页用:全部发布记录(版本倒序) */
export async function listReleases(): Promise<ReleaseRow[]> {
  const rows = await getDb().select().from(desktopReleases).orderBy(
    desc(desktopReleases.createdAt),
  );
  return rows as ReleaseRow[];
}

/** 客户端清单用:某平台 + 渠道的 active 行(同一版本可能多架构多文件) */
export async function getActiveReleaseRows(
  platform: string,
  channel = "latest",
): Promise<ReleaseRow[]> {
  const rows = await getDb()
    .select()
    .from(desktopReleases)
    .where(
      and(
        eq(desktopReleases.platform, platform),
        eq(desktopReleases.channel, channel),
        eq(desktopReleases.status, "active"),
      ),
    )
    .orderBy(desktopReleases.arch);
  return rows as ReleaseRow[];
}

/**
 * 把 active 行转成清单里的 files[]。
 *
 * **url 写绝对地址**:electron-updater 对相对 url 是按**清单所在目录**解析的,而包体
 * 放在 `/downloads/<版本>/<平台>/`(Caddy 直接托管,见 deploy/caddy/Caddyfile)—— 两者
 * 路径不同,相对 url 会解析成 `/updates/<平台>/xxx.zip` 而 404。
 * 绝对地址还有个好处:将来包体从磁盘换到对象存储 / CDN 时,只改这里,客户端不动。
 */
export function toManifestFiles(rows: ReleaseRow[], downloadBaseUrl: string): UpdateManifestFile[] {
  return rows.map((r) => ({
    url: `${downloadBaseUrl}/${r.version}/${r.platform}/${encodeURIComponent(r.filename)}`,
    sha512: r.sha512,
    size: r.sizeBytes,
  }));
}

/** 包体在 `/downloads` 下的相对路径(与 UPDATE_RELEASES_DIR 的目录结构一致) */
export function downloadRelativePath(row: ReleaseRow): string {
  return `${row.version}/${row.platform}/${row.filename}`;
}

// ---------------- 策略(强制更新的最低可用版本) ----------------

export interface UpdatePolicy {
  minimumSupportedVersion: string;
  enforce: "hard" | "soft";
  message: string;
  updatedAt: Date | null;
}

export async function getUpdatePolicy(): Promise<UpdatePolicy> {
  const rows = await getDb().select().from(desktopUpdatePolicy).limit(1);
  const row = rows[0];
  return {
    minimumSupportedVersion: row?.minimumSupportedVersion ?? "0.0.0",
    enforce: (row?.enforce as "hard" | "soft") ?? "hard",
    message: row?.message ?? "",
    updatedAt: row?.updatedAt ?? null,
  };
}

export async function setUpdatePolicy(input: {
  minimumSupportedVersion: string;
  enforce: "hard" | "soft";
  message?: string;
}): Promise<void> {
  await getDb()
    .insert(desktopUpdatePolicy)
    .values({
      id: 1,
      minimumSupportedVersion: input.minimumSupportedVersion,
      enforce: input.enforce,
      message: input.message ?? "",
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: desktopUpdatePolicy.id,
      set: {
        minimumSupportedVersion: input.minimumSupportedVersion,
        enforce: input.enforce,
        message: input.message ?? "",
        updatedAt: new Date(),
      },
    });
}

// ---------------- 登记(CI 调用) ----------------

export interface RegisterReleaseInput {
  version: string;
  platform: string;
  arch: string;
  /** 包体文件名(要作为清单里的 url) */
  filename: string;
  /** 服务器磁盘上的绝对路径,必须落在 releasesRoot() 之内 */
  filePath: string;
  channel?: string;
}

export type RegisterResult =
  | { ok: true; id: string; sizeBytes: number; sha512Prefix: string }
  | { ok: false; error: string };

/**
 * 登记一个待下发的包。
 *
 * `size` 与 `sha512` **由服务端读文件实测**,不采信调用方自报 —— 这两个值是
 * electron-updater 校验包体完整性的唯一依据,让 CI 自己报等于把校验交给被校验方。
 */
export async function registerRelease(input: RegisterReleaseInput): Promise<RegisterResult> {
  try { input = parseReleaseInput(input); releasePackagePath(releasesRoot(), input); }
  catch (error) { return { ok: false, error: error instanceof Error ? error.message : "登记参数无效" }; }

  let full: string;
  let sizeBytes: number;
  let sha512: string;
  try {
    const inspected = await inspectPackageFile(releasesRoot(), input.filePath);
    full = inspected.filePath;
    sizeBytes = inspected.sizeBytes;
    sha512 = inspected.sha512;
  } catch (err) {
    return { ok: false, error: `读取包体失败:${err instanceof Error ? err.message : String(err)}` };
  }

  return getDb().transaction(async (db): Promise<RegisterResult> => {
    await db.execute(sql`SELECT pg_advisory_xact_lock(731209, 1)`);
    const existing = await db
      .select({ id: desktopReleases.id, sha512: desktopReleases.sha512, sizeBytes: desktopReleases.sizeBytes, filePath: desktopReleases.filePath, channel: desktopReleases.channel })
      .from(desktopReleases)
      .where(
        and(
          eq(desktopReleases.version, input.version),
          eq(desktopReleases.platform, input.platform),
          eq(desktopReleases.arch, input.arch),
          eq(desktopReleases.filename, input.filename),
        ),
      )
      .limit(1);
    if (existing[0]) {
      // A versioned artifact is immutable, including draft/paused records.
      if (existing[0].sha512 !== sha512 || existing[0].sizeBytes !== sizeBytes || existing[0].filePath !== full || existing[0].channel !== (input.channel ?? "latest")) {
        return { ok: false, error: "该版本包体已登记，不能替换内容或渠道，请使用新版本号" };
      }
      return { ok: true, id: existing[0].id, sizeBytes, sha512Prefix: sha512.slice(0, 12) };
    }

    const id = `rel_${randomUUID()}`;
    await db.insert(desktopReleases).values({
      id,
      version: input.version,
      platform: input.platform,
      arch: input.arch,
      channel: input.channel ?? "latest",
      filename: input.filename,
      filePath: full,
      sizeBytes,
      sha512,
      status: "draft",
    });
    return { ok: true, id, sizeBytes, sha512Prefix: sha512.slice(0, 12) };
  });
}

// ---------------- 下发 / 暂停 / 回滚 ----------------

/** 失败带稳定 code:Server Action 只往 URL 里放 code,页面按白名单给文案(不透传 error 文本) */
export type ReleaseActionResult = { ok: true; message: string } | { ok: false; error: string; code: string };

type ReleaseTarget = { platform: string; arch: string; channel: string };
export function missingReleaseTargets(active: ReleaseTarget[], candidates: ReleaseTarget[]): string[] {
  const key = (row: ReleaseTarget) => `${row.platform}/${row.arch}/${row.channel}`;
  const available = new Set(candidates.map(key));
  return [...new Set(active.filter(row => !available.has(key(row)) &&
    !(row.platform === "mac" && available.has(key({ ...row, arch: "universal" })))).map(key))];
}

/** 下发某个版本:同版本的行置 active,其余 active 置 superseded(一个事务) */
export async function publishRelease(
  version: string,
  releasedBy: string,
): Promise<ReleaseActionResult> {
  return getDb().transaction(async (tx): Promise<ReleaseActionResult> => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(731209, 1)`);
    const candidates = await tx.select().from(desktopReleases).where(eq(desktopReleases.version, version));
    if (!candidates.some(row => row.status !== "superseded")) return { ok: false, error: "没有可下发的记录", code: "not_found" };
    const active = await tx.select().from(desktopReleases).where(eq(desktopReleases.status, "active"));
    const missing = missingReleaseTargets(active, candidates);
    if (missing.length) return { ok: false, error: `新版本缺少包体：${missing.join("、")}，已保留当前版本`, code: "incomplete_release" };
    const now = new Date();
    await tx.update(desktopReleases).set({ status: "superseded" })
      .where(and(eq(desktopReleases.status, "active"), ne(desktopReleases.version, version)));
    await tx.update(desktopReleases).set({ status: "active", releasedAt: now, releasedBy })
      .where(eq(desktopReleases.version, version));
    return { ok: true, message: `已下发 ${version};客户端下次检查更新即可看到` };
  });
}

/** 暂停:让客户端看不到这个版本(已经装上的收不回来 —— 页面上必须写清楚) */
export async function pauseRelease(version: string): Promise<ReleaseActionResult> {
  return getDb().transaction(async (tx): Promise<ReleaseActionResult> => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(731209, 1)`);
    const updated = await tx
      .update(desktopReleases)
      .set({ status: "paused" })
      .where(and(eq(desktopReleases.version, version), eq(desktopReleases.status, "active")))
      .returning({ id: desktopReleases.id });
    if (updated.length === 0) return { ok: false, error: `${version} 当前不是已下发状态`, code: "not_active" };
    return { ok: true, message: `已暂停 ${version}(未升级的客户端看不到它了)` };
  });
}

/**
 * 回滚:把 active 指回上一个发布过的版本。
 *
 * **只能止血**:已经升级到当前版本的客户端不会自动降级 —— 页面上必须写明这一点,
 * 别让操作者以为点了就能退回去。
 */
export async function rollbackRelease(releasedBy: string): Promise<ReleaseActionResult> {
  return getDb().transaction(async (db): Promise<ReleaseActionResult> => {
    await db.execute(sql`SELECT pg_advisory_xact_lock(731209, 1)`);
    const current = await db
      .select({ version: desktopReleases.version })
      .from(desktopReleases)
      .where(eq(desktopReleases.status, "active"))
      .orderBy(desc(desktopReleases.releasedAt))
      .limit(1);
    const currentVersion = current[0]?.version;
    if (!currentVersion) return { ok: false, error: "当前没有已下发的版本,无从回滚", code: "no_active" };

    const previous = await db
      .select({ version: desktopReleases.version, releasedAt: desktopReleases.releasedAt })
      .from(desktopReleases)
      .where(
        and(
          eq(desktopReleases.status, "superseded"),
          sql`${desktopReleases.releasedAt} IS NOT NULL`,
          ne(desktopReleases.version, currentVersion),
        ),
      )
      .orderBy(desc(desktopReleases.releasedAt))
      .limit(1);
    const prevVersion = previous[0]?.version;
    if (!prevVersion) {
      return { ok: false, error: `没有可回退的历史版本(当前 ${currentVersion})`, code: "no_previous" };
    }

    const now = new Date();
    {
      const tx = db;
      await tx
        .update(desktopReleases)
        .set({ status: "superseded", releasedAt: now })
        .where(eq(desktopReleases.version, currentVersion));
      await tx
        .update(desktopReleases)
        .set({ status: "active", releasedAt: now, releasedBy })
        .where(eq(desktopReleases.version, prevVersion));
    }
    return {
      ok: true,
      message: `已把下发版本从 ${currentVersion} 退回 ${prevVersion}(已升级的客户端不会自动降级)`,
    };
  });
}
