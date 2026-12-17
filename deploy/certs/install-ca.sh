#!/usr/bin/env bash
# 客户端:安装服务端 CA 根证书(自签证书内部联调阶段,见 docs/04-部署手册.md)
# 用法:./install-ca.sh <服务端导出的 root.crt>
# 服务端导出:Caddy internal CA 位于服务器
#   ~/.local/share/caddy/pki/authorities/local/root.crt
#   (以 caddy 用户运行时在 /var/lib/caddy/.local/share/...)
#   scp root.crt 到本机后执行本脚本
set -euo pipefail

SRC="${1:?用法: install-ca.sh <服务端导出的 root.crt>}"

# 打包应用 userData 目录以打包后 appName 为准(当前约定 gravity);
# dev 模式(appName 为 Electron)对应 "$HOME/Library/Application Support/Electron/certs"
DEST="$HOME/Library/Application Support/gravity/certs"
mkdir -p "$DEST"
cp "$SRC" "$DEST/ca.pem"

echo "已安装 CA 到 $DEST/ca.pem"
echo "重启引力场应用后生效(应用启动时经 NODE_EXTRA_CA_CERTS 自动加载,见主进程 index.ts)"
