#!/usr/bin/env bash
# 独立产物部署；不在运行目录安装依赖或构建。仅适用于 Linux/systemd 服务端。
set -euo pipefail
SOURCE=$(cd "$(dirname "$0")/.." && pwd)
SERVICE="${GRAVITY_SITE_SERVICE:-gravity-site}"
ROOT="${GRAVITY_RELEASE_ROOT:-/opt/gravity-deploy}"
BASE_URL="${GRAVITY_HEALTH_URL:-http://127.0.0.1:3000}"
MODE="${1:-deploy}"
[[ "$MODE" == deploy || "$MODE" == --prepare-only ]] || { echo '用法: deploy-site.sh [--prepare-only]' >&2; exit 1; }
[[ "$ROOT" == /* && "$ROOT" != / && "$ROOT" != "$SOURCE" ]] || { echo '发布目录须为独立绝对路径' >&2; exit 1; }
mkdir -p "$ROOT/releases"
exec 9>"$ROOT/deploy.lock"
flock -n 9 || { echo '已有部署正在进行' >&2; exit 1; }
if [[ "$MODE" == deploy ]]; then
  [[ -L "$ROOT/current" ]] || { echo '首次迁移请先 --prepare-only，再按部署手册建立 current 与安装服务单元' >&2; exit 1; }
  [[ "$(systemctl show "$SERVICE" -p WorkingDirectory --value)" == "$ROOT/current/apps/site" ]] || { echo '服务工作目录未指向 current，拒绝切换' >&2; exit 1; }
fi
cd "$SOURCE"
git fetch origin main
COMMIT=$(git rev-parse 'origin/main^{commit}')
RELEASE=$(mktemp -d "$ROOT/releases/$COMMIT.XXXXXXXX")
git archive "$COMMIT" | tar -x -C "$RELEASE"
cd "$RELEASE"
CI=true pnpm install --frozen-lockfile
pnpm --filter @gravity/site build
printf '%s\n' "$COMMIT" > "$RELEASE/COMMIT"
if [[ "$MODE" == --prepare-only ]]; then
  printf '已构建，未切换服务: %s\n' "$RELEASE"
  exit 0
fi
PREVIOUS=$(readlink -f "$ROOT/current")
[[ -d "$PREVIOUS/apps/site/.next" ]] || { echo '旧产物不存在，无法保证回退' >&2; exit 1; }
switch_to() {
  local target="$1" link="$ROOT/current.$$.next"
  ln -s "$target" "$link"
  mv -Tf "$link" "$ROOT/current"
}
check_ready() {
  local attempt code
  for attempt in {1..20}; do
    if curl --fail --silent --show-error --max-time 5 "$BASE_URL/api/health" >/dev/null &&
       curl --fail --silent --show-error --max-time 5 "$BASE_URL/download" >/dev/null; then
      code=$(curl --silent --max-time 5 --output /dev/null --write-out '%{http_code}' "$BASE_URL/api/v1/auth/session") || code=000
      [[ "$code" == 401 ]] && return 0
    fi
    sleep 2
  done
  return 1
}
rollback() {
  local status=$?
  trap - EXIT INT TERM
  echo '部署未通过，恢复上一份代码产物；数据库迁移不会自动撤销。' >&2
  switch_to "$PREVIOUS"
  if sudo systemctl restart "$SERVICE" && check_ready; then
    echo '旧版本已恢复就绪' >&2
  else
    echo '旧版本就绪检查也失败，需要人工排查数据库/服务配置' >&2
  fi
  exit "$status"
}
trap rollback EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
switch_to "$RELEASE"
sudo systemctl restart "$SERVICE"
check_ready
trap - EXIT INT TERM
printf '部署完成: %s；上一版本保留于 %s\n' "$COMMIT" "$PREVIOUS"
