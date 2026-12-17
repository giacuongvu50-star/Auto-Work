#!/bin/bash
set -euo pipefail
host_root="$(cd "$(dirname "$0")" && pwd)"
if [[ "$(uname -s)" != "Darwin" ]]; then echo '此脚本需在 macOS 上运行。' >&2; exit 1; fi
if [[ ! -x "$host_root/dist/gravity-collector-macos" ]]; then echo '宿主文件不存在，请从原安装目录运行卸载。' >&2; exit 1; fi
exec "$host_root/dist/gravity-collector-macos" --unregister
