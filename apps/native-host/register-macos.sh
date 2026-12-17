#!/bin/bash
set -euo pipefail
host_root="$(cd "$(dirname "$0")" && pwd)"
if [[ "$(uname -s)" != "Darwin" ]]; then echo '此脚本需在 macOS 上运行。' >&2; exit 1; fi
if [[ ! -x "$host_root/dist/gravity-collector-macos" ]]; then bash "$host_root/build-macos.sh"; fi
exec "$host_root/dist/gravity-collector-macos" --register "$@"
