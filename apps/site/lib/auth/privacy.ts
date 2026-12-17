import { sql } from "drizzle-orm";
import { withTenant } from "@/lib/db/tenantDb";

// 系统凭据、会话、设备态 KV、管理审计与渠道令牌不进入导出。
const EXPORT_TABLES = ["profiles","diagnoses","strategies","plans","plan_tasks","contents","assets","publish_records",
  "metric_entries","weekly_reviews","chat_sessions","chat_messages","chat_memory","note_comments","comment_clusters",
  "account_stat_snapshots","usage_records_mirror","tenant_quotas"] as const;
export class ExportTooLargeError extends Error {}
export async function exportUserData(user: {id:string;email:string}) {
  return withTenant(user.id, db => db.transaction(async tx => {
    await tx.execute(sql`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY`);
    const tables: Record<string,unknown[]> = {};
    let bytes = 0;
    for (const table of EXPORT_TABLES) {
      // 名称来自固定清单；事务快照保证尺寸预检与读取一致。超量明确失败，不截断数据。
      const target=sql.identifier(table);
      const size = await tx.execute(sql`SELECT count(*)::integer AS count, coalesce(sum(octet_length(to_jsonb(t)::text)),0)::bigint AS bytes FROM ${target} t`);
      const info=size.rows[0] as {count:number;bytes:string};
      bytes += Number(info.bytes);
      if (info.count > 10000 || bytes > 20 * 1024 * 1024) throw new ExportTooLargeError("数据量较大，请联系支持人员安排完整导出；本次未生成截断文件");
      const rows=await tx.execute(sql`SELECT to_jsonb(t) AS data FROM ${target} t`);
      tables[table]=rows.rows.map(row=>row.data);
    }
    return {format:"gravity-business-data-v1",exportedAt:new Date().toISOString(),user,tables,
      scope:"云端档案、内容、计划、对话、素材元数据、发布和指标。正文中的用户输入原样保留。",
      excluded:["本机素材文件本体","系统保存的密码、会话令牌、API 密钥及平台凭据","订阅账单和支付记录（可联系支持人员申请）","备份与管理审计"]};
  }));
}
