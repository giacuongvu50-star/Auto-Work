#!/usr/bin/env python3
"""只读生产审计。不会输出密码、令牌、连接 URL 或用户记录。以 root 在站点服务器执行。"""
import json
import os
import pathlib
import platform
import shutil
import stat
import subprocess
from urllib.parse import urlsplit, unquote


def command(args, env=None):
    return subprocess.run(args, env=env, capture_output=True, text=True, timeout=30)


def env_file(path):
    result = {}
    try:
        for line in pathlib.Path(path).read_text().splitlines():
            if not line.strip() or line.lstrip().startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            result[key.strip()] = value.strip().strip("\"'")
    except (OSError, UnicodeError):
        pass
    return result


def file_mode(path):
    try:
        return oct(stat.S_IMODE(pathlib.Path(path).stat().st_mode))
    except OSError:
        return None


def main():
    if platform.system() != "Linux":
        raise SystemExit("此审计脚本需在 Linux 生产服务器运行")
    result = {"readOnly": True, "host": platform.node()}
    state = command(["systemctl", "show", "gravity-site", "-p", "MainPID", "-p", "ActiveState", "-p", "User", "-p", "WorkingDirectory", "-p", "EnvironmentFiles"])
    service = dict(line.split("=", 1) for line in state.stdout.splitlines() if "=" in line)
    result["service"] = service
    environment = env_file("/etc/gravity/database.env")
    pid = service.get("MainPID", "0")
    if pid.isdigit() and pid != "0":
        try:
            for item in pathlib.Path(f"/proc/{pid}/environ").read_bytes().split(b"\0"):
                if b"=" in item:
                    key, value = item.split(b"=", 1)
                    environment[key.decode()] = value.decode()
        except (OSError, UnicodeError):
            result["runningEnvironmentReadable"] = False
    url = urlsplit(environment.get("DATABASE_URL", ""))
    role = unquote(url.username or "")
    dbname = unquote(url.path.lstrip("/"))
    result["databaseConnection"] = {"host": url.hostname, "port": url.port or 5432, "database": dbname, "role": role,
                                    "separateMigrationConfigured": bool(environment.get("MIGRATION_DATABASE_URL")),
                                    "separationRequired": environment.get("DB_REQUIRE_SEPARATE_MIGRATIONS") == "true"}
    result["securityConfiguration"] = {
        "nodeEnvironment": environment.get("NODE_ENV", "unknown"),
        "adminTotpConfigured": bool(environment.get("ADMIN_TOTP_SECRET")),
    }
    literal = lambda text: "'" + text.replace("'", "''") + "'"
    if role and dbname:
        query = f"""SELECT json_build_object(
          'serverVersion',current_setting('server_version'),
          'listenAddresses',current_setting('listen_addresses'),
          'databaseOwner',(SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname=current_database()),
          'tenantSchemas',(SELECT count(*) FROM pg_namespace WHERE nspname LIKE 'tenant\\_%' ESCAPE '\\'),
          'roles',(SELECT json_agg(json_build_object('role',rolname,'superuser',rolsuper,'createDatabase',rolcreatedb,'createRole',rolcreaterole,'bypassRls',rolbypassrls)) FROM pg_roles WHERE rolname NOT LIKE 'pg\\_%' ESCAPE '\\'),
          'runtimeCreate',has_database_privilege({literal(role)},current_database(),'CREATE'),
          'runtimeTemp',has_database_privilege({literal(role)},current_database(),'TEMP'),
          'runtimeOwnsTables',(SELECT count(*) FROM pg_class c JOIN pg_roles r ON r.oid=c.relowner JOIN pg_namespace n ON n.oid=c.relnamespace WHERE r.rolname={literal(role)} AND c.relkind IN ('r','p') AND (n.nspname='public' OR n.nspname LIKE 'tenant\\_%' ESCAPE '\\'))
        );"""
        query_command = None
        query_env = None
        if shutil.which("psql"):
            audit_url = urlsplit(environment.get("MIGRATION_DATABASE_URL") or environment["DATABASE_URL"])
            query_command = ["psql", "--no-password", "-X", "-t", "-A", "-v", "ON_ERROR_STOP=1"]
            query_env = {**os.environ, "PGHOST": audit_url.hostname or "localhost", "PGPORT": str(audit_url.port or 5432),
                         "PGDATABASE": dbname, "PGUSER": unquote(audit_url.username or role), "PGPASSWORD": unquote(audit_url.password or "")}
        elif shutil.which("docker"):
            listing = command(["docker", "ps", "--format", "{{.Names}}"])
            for name in listing.stdout.splitlines():
                inspected = command(["docker", "inspect", name])
                try:
                    config = json.loads(inspected.stdout)[0]
                    config_env = dict(entry.split("=", 1) for entry in config["Config"].get("Env", []) if "=" in entry)
                    if "postgres" not in config["Config"]["Image"].lower():
                        continue
                    owner = config_env.get("POSTGRES_USER", "postgres")
                    query_command = ["docker", "exec", "-i", name, "psql", "--no-password", "-U", owner, "-d", dbname, "-X", "-t", "-A", "-v", "ON_ERROR_STOP=1"]
                    result["databaseContainer"] = {"name": name, "image": config["Config"]["Image"], "ports": config["NetworkSettings"].get("Ports", {})}
                    break
                except (ValueError, KeyError, IndexError):
                    continue
        if query_command:
            response = subprocess.run(query_command, input=query, env=query_env, capture_output=True, text=True, timeout=30)
            if response.returncode == 0:
                try:
                    result["databaseAudit"] = json.loads(response.stdout.strip())
                    hba = subprocess.run(query_command, input="SELECT coalesce(json_agg(json_build_object('type',type,'address',address,'authMethod',auth_method)), '[]') FROM pg_hba_file_rules WHERE error IS NULL;", env=query_env, capture_output=True, text=True, timeout=30)
                    result["hbaAuditAvailable"] = hba.returncode == 0
                    if hba.returncode == 0:
                        result["hba"] = json.loads(hba.stdout.strip())
                except ValueError:
                    result["databaseAuditError"] = "数据库未返回有效审计 JSON"
            else:
                result["databaseAuditError"] = "数据库审计查询失败；请使用具有审计权限的连接（未输出连接错误详情）"
        else:
            result["databaseAuditError"] = "未发现可用的 PostgreSQL 客户端或容器"
    backup = env_file("/etc/gravity/backup.env")
    result["backup"] = {"configuredKeys": sorted(backup), "hasRecipient": bool(backup.get("BACKUP_AGE_RECIPIENT")),
                        "hasRemote": bool(backup.get("BACKUP_REMOTE")), "ageInstalled": bool(shutil.which("age")), "rcloneInstalled": bool(shutil.which("rclone"))}
    result["configModes"] = {path: file_mode(path) for path in ("/etc/gravity/database.env", "/etc/gravity/backup.env", "/etc/gravity/backup-pgpass")}
    timer = command(["systemctl", "show", "gravity-db-backup.timer", "-p", "ActiveState", "-p", "LastTriggerUSec", "-p", "NextElapseUSecRealtime"])
    result["backupTimer"] = dict(line.split("=", 1) for line in timer.stdout.splitlines() if "=" in line)
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, subprocess.SubprocessError):
        raise SystemExit("生产审计未完成；请检查本机权限和工具，不会输出环境变量或凭据")
