-- 对话消息带上「发这句话时用户在看什么」(2026-09-24,docs/43 §2.2)
--
-- 与客户端 SQLite 的同构加列迁移成对出现(三端 schema 必须一致,见 CLAUDE.md):
-- - packages/core/src/db/schema.ts 的 chatMessages
-- - apps/desktop/src/main/migrations.ts 的 MIGRATIONS 末位块
-- - apps/site/lib/db/tenantSchema.ts 的 chatMessages
--
-- 为什么要落库而不是只在内存里显示:就地对话(右侧抽屉)发出的每一句都可能带着一个
-- 对象(「这篇稿子」「这条作品」)。不存的话,关掉应用再打开,历史里那句「第二段太硬」
-- 就再也看不出改的是哪一篇 —— 而事后查「AI 怎么把我另一篇改了」时,这是唯一的证据。
--
-- 存 JSON 字符串而不是拆成几列:形状小且可能长(将来加字段),而它**不参与查询**
-- —— 没有任何地方按 page / 选中对象筛消息,拆列只会换来一次次迁移。
--
-- nullable 且不回填:历史消息这列是 NULL,语义是「当时没有上下文这回事」。
-- 读端 `parseViewContext` 对 NULL / 坏数据一律当没有,行为与从前一致。
--
-- 幂等:ADD COLUMN IF NOT EXISTS 对已是目标形态的列是空操作。

ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS view_context text;
