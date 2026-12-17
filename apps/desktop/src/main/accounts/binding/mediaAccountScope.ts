import { sql } from "drizzle-orm";
import { mediaAccounts } from "@gravity/core/db";

/** SQL 范围仍在已认证用户的租户内；只有明确关联的档案可发布/采集。 */
export function accountInProfile(profileId: string) {
  return sql`coalesce((select not l.detached from media_account_links l
    where l.account_id = ${mediaAccounts.id} and l.profile_id = ${profileId}), ${mediaAccounts.profileId} = ${profileId})`;
}
