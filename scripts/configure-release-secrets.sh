#!/usr/bin/env bash
# configure-release-secrets.sh
# Owner 在自己机器上跑,把 cert / Apple ID 凭据写入 GitHub Repository Secrets。
# 用 gh CLI(已登录 admin 角色),敏感值从本地文件 / 环境变量读,不经 Claude 对话。
#
# 前置:
# 1. 你是 giacuongvu50-star/Auto-Work 仓库 admin(@giacuongvu50-star 是 admin)
# 2. 本机已 `gh auth login` 且 auth 账号是 @giacuongvu50-star
# 3. macOS:Apple Developer 账号已买,已在钥匙串里装好 "Developer ID Application" 证书
#    (制作步骤见 docs/34-发布流程.md「一次性:Owner 配置」)
# 4. Apple ID 已生成 App-Specific Password
# 5. (可选)Windows Authenticode 证书 .pfx 在本地某路径
#
# ⚠️ macOS 与 Windows 用的是**两张不同的证书**,所以 secret 也是两套:
#    MAC_CSC_LINK / MAC_CSC_KEY_PASSWORD  ← Apple Developer ID(.p12)
#    WIN_CSC_LINK / WIN_CSC_KEY_PASSWORD  ← Authenticode(.pfx)
#    早期版本只配一个通用 CSC_LINK,那装不下两张证书,已废弃。
#
# 跑法:
#   ./scripts/configure-release-secrets.sh

set -euo pipefail

REPO="giacuongvu50-star/Auto-Work"

echo "=== Gravity · release secrets 配置 ==="
echo "目标仓库: $REPO"
gh repo view "$REPO" --json name,viewerPermission --jq '"登录账号: \(.name)\n角色: \(.viewerPermission)"'

# ── 1. MAC_CSC_LINK(macOS:Developer ID Application 证书 .p12) ──
echo ""
echo "── 1/4 MAC_CSC_LINK(macOS .p12 证书 base64)──"
echo "导出方法:钥匙串访问 → 我的证书 → 右键「Developer ID Application: ...」→ 导出 → 存为 .p12(必须带私钥)"
echo ".p12 文件路径(默认 ./developer-id.p12,可直接回车):"
read -r P12_PATH
P12_PATH="${P12_PATH:-./developer-id.p12}"
if [[ ! -f "$P12_PATH" ]]; then
  echo "❌ 文件不存在: $P12_PATH"
  exit 1
fi
MAC_CSC_LINK=$(base64 -i "$P12_PATH" | tr -d '\n')
gh secret set MAC_CSC_LINK --repo "$REPO" --body "$MAC_CSC_LINK"
echo "✅ MAC_CSC_LINK 已写入(长度: ${#MAC_CSC_LINK} 字符)"

# ── 2. MAC_CSC_KEY_PASSWORD(.p12 导出时设的密码) ──
echo ""
echo "── 2/4 MAC_CSC_KEY_PASSWORD(.p12 密码)──"
echo "密码(不回显;导出 .p12 时你自己设的那个):"
read -r -s MAC_CSC_KEY_PASSWORD
echo ""
if [[ -z "$MAC_CSC_KEY_PASSWORD" ]]; then
  echo "❌ 密码不能为空"
  exit 1
fi
gh secret set MAC_CSC_KEY_PASSWORD --repo "$REPO" --body "$MAC_CSC_KEY_PASSWORD"
echo "✅ MAC_CSC_KEY_PASSWORD 已写入"

# ── 3. Apple notarize 三件套 ──
echo ""
echo "── 3/4 Apple notarize 凭据 ──"
read -r -p "APPLE_ID(Apple 账号邮箱):" APPLE_ID
if [[ -z "$APPLE_ID" ]]; then
  echo "❌ 不能为空"
  exit 1
fi
gh secret set APPLE_ID --repo "$REPO" --body "$APPLE_ID"

echo "App-Specific Password(不回显;在 https://appleid.apple.com 生成):"
read -r -s APPLE_APP_SPECIFIC_PASSWORD
echo ""
if [[ -z "$APPLE_APP_SPECIFIC_PASSWORD" ]]; then
  echo "❌ 不能为空"
  exit 1
fi
gh secret set APPLE_APP_SPECIFIC_PASSWORD --repo "$REPO" --body "$APPLE_APP_SPECIFIC_PASSWORD"

read -r -p "APPLE_TEAM_ID(Apple Developer → Membership → Team ID,10 位):" APPLE_TEAM_ID
if [[ ! "$APPLE_TEAM_ID" =~ ^[A-Z0-9]{10}$ ]]; then
  echo "⚠️  Team ID 通常是 10 位大写字母数字,实际是 '$APPLE_TEAM_ID',确认是 10 位吗?(y/N)"
  read -r CONFIRM
  if [[ "$CONFIRM" != "y" ]]; then
    exit 1
  fi
fi
gh secret set APPLE_TEAM_ID --repo "$REPO" --body "$APPLE_TEAM_ID"
echo "✅ APPLE_ID / APPLE_APP_SPECIFIC_PASSWORD / APPLE_TEAM_ID 已写入"

# ── 4. WIN_CSC_LINK / WIN_CSC_KEY_PASSWORD(可选)──
echo ""
echo "── 4/4 Windows Authenticode 证书(可选,现在没有就回车跳过)──"
echo "注意:Apple 的 .p12 不能拿来签 Windows,必须是单独的 Authenticode 证书(.pfx)"
read -r -p "PFX 文件路径(直接回车跳过):" PFX_PATH
if [[ -n "$PFX_PATH" ]]; then
  if [[ ! -f "$PFX_PATH" ]]; then
    echo "❌ 文件不存在: $PFX_PATH"
    exit 1
  fi
  WIN_CSC_LINK=$(base64 -i "$PFX_PATH" | tr -d '\n')
  gh secret set WIN_CSC_LINK --repo "$REPO" --body "$WIN_CSC_LINK"
  echo "PFX 密码(不回显):"
  read -r -s WIN_CSC_KEY_PASSWORD
  echo ""
  gh secret set WIN_CSC_KEY_PASSWORD --repo "$REPO" --body "$WIN_CSC_KEY_PASSWORD"
  echo "✅ WIN_CSC_LINK / WIN_CSC_KEY_PASSWORD 已写入"
else
  echo "⏭  跳过 —— Windows 产出将不签名(SmartScreen 会拦)"
fi

echo ""
echo "=== 已写入的 secret ==="
gh secret list --repo "$REPO"

echo ""
echo "下一步:"
echo "  1. 跑一次 dry-run 验证签名链路:gh workflow run release.yml -f version=<当前版本>"
echo "  2. mac 侧看日志里应出现 signing + notarize;产物用 codesign -dv 和 spctl -a -vv 复核"
echo "  3. 确认无误后再打 tag 真发版"
