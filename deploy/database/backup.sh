#!/usr/bin/env bash
# libpq 凭据从 PGSERVICEFILE/PGPASSFILE 读取，禁止放进命令行。
set -euo pipefail
umask 077
: "${PGSERVICE:?配置只读备份连接 PGSERVICE}"
: "${BACKUP_DIR:?配置本地备份目录}"
: "${BACKUP_AGE_RECIPIENT:?配置 age 公钥，私钥应离线保管}"
: "${BACKUP_REMOTE:?配置 rclone 异地目标，例如 remote:gravity-backups}"
for binary in pg_dump age rclone; do command -v "$binary" >/dev/null; done
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"
work=$(mktemp -d "$BACKUP_DIR/.backup.XXXXXXXX")
trap 'rm -rf "$work"' EXIT
name="gravity-$(date -u +%Y%m%dT%H%M%SZ)-${work##*.}.dump.age"
pg_dump --no-password --format=custom | age -r "$BACKUP_AGE_RECIPIENT" -o "$work/$name"
test -s "$work/$name"
mv "$work/$name" "$BACKUP_DIR/$name"
# 加密完成才上传；上传失败让 systemd 标红，本地副本保留供排查/重试。
rclone copyto "$BACKUP_DIR/$name" "${BACKUP_REMOTE%/}/$name"
printf '加密备份已保存并上传: %s\n' "$name"
