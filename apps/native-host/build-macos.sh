#!/bin/bash
set -euo pipefail
if [[ "$(uname -s)" != "Darwin" ]]; then
  echo '此脚本需在 macOS 上运行。' >&2
  exit 1
fi
host_root="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$host_root/dist"
# 同时支持 Apple Silicon 和 Intel；仅依赖系统 Foundation。
xcrun clang -fobjc-arc -Wall -Wextra -Wno-unused-parameter \
  -arch arm64 -arch x86_64 -mmacosx-version-min=11.0 \
  -framework Foundation "$host_root/src/macos-host.m" \
  -o "$host_root/dist/gravity-collector-macos"
chmod 755 "$host_root/dist/gravity-collector-macos"
# 本地开发签名；正式分发需另行使用 Developer ID 签名并公证。
codesign --force --sign - "$host_root/dist/gravity-collector-macos"
lipo "$host_root/dist/gravity-collector-macos" -verify_arch arm64 x86_64
echo "macOS 通信宿主已生成：$host_root/dist/gravity-collector-macos"
