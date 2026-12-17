# PostgreSQL 上线加固

## 角色切换

先备份并验证恢复。现有表所有者继续作为迁移角色，不要直接把它降权，否则已有表仍受所有权控制。

1. DBA 创建全新的 `gravity_runtime`：`LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS`，不加入其他角色。用 `psql` 的 `\password gravity_runtime` 设置随机密码，不写进命令行或仓库。
2. 用现有数据库/表所有者运行 `runtime-role.sql`，传 `-v runtime_role=gravity_runtime`。脚本收紧 PUBLIC 的 CREATE 和 TEMPORARY，若同库还有其他应用需先核验影响。
3. 在权限 0600 的 `/etc/gravity/database.env` 配置：

   ```dotenv
   DATABASE_URL=postgresql://gravity_runtime:<URL编码后的密码>@127.0.0.1:5432/gravity
   MIGRATION_DATABASE_URL=postgresql://<现有对象所有者>:<URL编码后的密码>@127.0.0.1:5432/gravity
   DB_REQUIRE_SEPARATE_MIGRATIONS=true
   ```

4. systemd 单元使用 `EnvironmentFile=/etc/gravity/database.env`，移除旧的内联数据库密码。先在预发布启动，验证注册、登录、已有用户与新用户的读写、计费和定时任务，再重启生产服务。
5. 业务角色必须无法 CREATE（包括临时表）/DROP/TRUNCATE、修改迁移记录；实际访问的租户会由迁移连接补授 DML。生产缺少独立迁移 URL 时拒绝启动；开发与测试可兼容原模式。

连接只允许回环或私网；跨机器使用校验证书的 TLS（例如 `sslmode=verify-full`），禁止 `rejectUnauthorized:false`。上线核验 `listen_addresses`、`pg_hba.conf`、Docker 端口映射、防火墙及受支持的 PostgreSQL 版本。不要把数据库 5432 暴露到公网。

当前分离限制业务 SQL 的权限，不是进程隔离：同一站点进程仍持有迁移凭据，所有租户也共用业务角色。需要更强隔离时，另行实现独立租户配置服务/数据库权限模型，不能把 schema 或 search_path 当作访问控制。

回滚：停止新版本，恢复原版本与原数据库连接配置后启动。不要删 schema、迁移记录或缓存数据来回滚。

## 每日加密异地备份

安装与服务端主版本匹配的 PostgreSQL 客户端、`age`、`rclone`。创建无交互登录的系统用户 `gravity-backup`，给它专用只读 PG 备份角色（现有及未来 public、tenant 表的 SELECT 和 schema USAGE；不要授予业务写权限）。新租户 schema 权限也必须自动供给，否则备份会失败；配置方式取决于生产角色治理，可在专用单应用集群使用经审核的 `pg_read_all_data`，其权限覆盖整个集群，不能用于共享集群的最小权限备份账号。

创建 `/var/lib/gravity-backups`，所有者 `gravity-backup`，0700；建立该用户可读的 0600 连接服务文件、密码文件、rclone 配置。`/etc/gravity/backup.env` 示例：

```dotenv
PGSERVICE=gravity_backup
PGSERVICEFILE=/etc/gravity/backup-pg-service.conf
PGPASSFILE=/etc/gravity/backup-pgpass
BACKUP_DIR=/var/lib/gravity-backups
BACKUP_AGE_RECIPIENT=age1<替换公钥>
BACKUP_REMOTE=<rclone远端名>:gravity-backups
RCLONE_CONFIG=/var/lib/gravity-backups/.config/rclone.conf
```

只将 age 公钥留在生产服务器；解密私钥离线保存。先手动执行 `bash deploy/database/backup.sh`，确认异地存在加密文件，再安装并启用 `gravity-db-backup.service/.timer`。首次备份失败或上传失败都会返回非零；必须把 unit 失败及超过 26 小时无新备份接入实际告警，仓库模板本身不提供告警渠道。

每日备份最坏可损失约一天数据，无法满足分钟级计费数据恢复目标。收费上线如要求分钟级恢复，还需部署 WAL 归档/PITR 或选用提供该能力的托管 PG；不能把日备份当成 PITR。脚本不自动删除备份；在异地存储配置保留期和不可变策略，并监控本地磁盘容量。

## 恢复演练

从异地下载一份备份，在隔离的演练服务器配置 `PGSERVICE`，运行：

```bash
BACKUP_AGE_IDENTITY=/安全路径/age-key.txt \
RESTORE_DB=gravity_restore_check_20261012 \
bash deploy/database/verify-restore.sh /备份路径/backup.dump.age
```

脚本只创建尚不存在的 `gravity_restore_check_*` 库；解密、还原任一步失败即退出，失败库留作排查，不覆盖已有库。成功后核对用户、租户、订单和聊天样本，记录恢复耗时与备份时间；审核通过后手动删除演练库。每天的 dump 不包含数据库角色、连接认证和服务器配置，这些应另外安全备份。至少每月演练一次以及每次重大 schema 变更后演练。

## 本地数据保护范围

新聊天镜像按服务地址和账号分库，正文加密。旧 `gravity.db` 不自动归属任何云账号，也不删除用户原有本地数据；旧本地模式数据和 Chromium 自己管理的 profile 不因此变成整库加密。`cookies.json` 使用系统加密，旧明文在成功读取时升级。Windows 的 POSIX mode 不等同 NTFS ACL，客户端分发仍需核验用户目录 ACL。

## 只读生产核验

在生产主机以 root 执行 `python3 /opt/gravity/deploy/database/audit-production.py`。脚本从正在运行的进程读取连接参数，只输出角色权限、监听地址、容器端口、配置文件权限及备份定时器状态，不输出密码、令牌或用户数据。若审计连接权限不足会明确报告未完成；不能把缺失字段当成通过。

使用官方摘要验证过的 age/rclone 工具和合成数据完成了本机真实演练：44 张表、43 行，备份经加密、复制、恢复后逐表行数与内容摘要一致。此演练验证脚本实际链路，复制目标是本机独立目录，不是异地，不能替代生产恢复验收。


## 首个管理 API Owner 与第二因素

旧 GRAVITY_OWNER_EMAILS / GRAVITY_ADMIN_EMAILS 不再授予权限。先独立核验账号身份与固定 ID，不能只按邮箱搜索结果判断账号归属。受信 DBA 在既有账号上运行 `bootstrap-owner.sql`，以 psql 变量传 `user_id` 和 `expected_email`；邮箱字段只是第二项核对，不承担邮箱验证。账号必须已存在、仍是普通用户且当前无 Owner；脚本事务和 advisory lock 防止并发初始授权。脚本不会创建账号，不会读取或设置用户密码。

在私有环境文件配置 `GRAVITY_ADMIN_API_TOTP_SECRETS`（JSON，固定 user ID → 该用户独立 Base32 密钥，至少 32 字符）。不用控制台的 ADMIN_TOTP_SECRET 自动替代 API 用户的密钥。部署时给每位管理员配置自己的验证器，保存密钥的环境文件权限 0600。

1. 带当前 Bearer 会话向 `POST /api/v1/admin/mfa/verify` 提交 `{ "code": "六位验证码" }`。
2. 服务返回 `proof` 和 `expiresAt`；后续管理 API 请求同时带 Bearer 与 `X-Gravity-Admin-Proof`。证明不能移给另一个用户或会话，有效期由数据库计时，5 分钟后重新验证。
3. 注销/密码重置会级联删除证明；角色撤销立即禁止访问；TOTP 密钥轮换立即使原证明失效。只读管理员获得证明也不能写。
4. CI 的 `/admin/releases/register` 继续只接受独立的 X-Release-Token，用于登记待下发包；它不是用户 Bearer 管理接口，不能用来访问其他管理 API。

验证器密钥和原始证明不写数据库、不写日志、不发到聊天。无法配置或验证时 API 拒绝放行。控制台已有的账号密码 + TOTP 流程仍独立运行。

## 浏览器控制台会话

`0015_admin_console_sessions.sql` 增加独立的浏览器会话表，记录签名令牌的哈希、账号、创建/到期/最近验证时间。迁移执行器会给业务角色授予日常 DML；升级后旧 Cookie 必须重新登录。后台写操作与会话撤销要求最近 5 分钟内验证密码和 TOTP。重新验证轮换令牌，原令牌失效且原到期时间保持不变。撤销与退出即时删除记录，无签名令牌绕过或数据库不可用时的授权回退。
