#!/bin/bash
# 部署 brianinchrist/ + Functions → Pages 项目 brianinchrist-site（同域 API，见 ADR-011）
set -euo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
WORK="${TMPDIR:-/tmp}/cfdeploy-blog"
# 守卫：不把未提交的后端改动随内容发布带上线
if [ -n "$(git -C "$REPO" status --porcelain -- functions migrations migrations-analytics wrangler-blog.toml brianinchrist/_routes.json)" ]; then
  echo "functions/ migrations/ migrations-analytics/ 或部署配置有未提交改动，拒绝部署"; exit 1
fi
# 守卫：brianinchrist/ 整棵树按工作区原样发布，未提交的内容改动默认拒绝（_routes.json 已由上一条守卫覆盖）
# 有意带上这些改动发布时用 ALLOW_DIRTY_CONTENT=1 重跑
DIRTY_CONTENT="$(git -C "$REPO" status --porcelain --untracked-files=all -- brianinchrist ':(exclude)brianinchrist/_routes.json')"
DIRTY_N=0
if [ -n "$DIRTY_CONTENT" ]; then
  DIRTY_N="$(awk 'END { print NR }' <<< "$DIRTY_CONTENT")"
  if [ "${ALLOW_DIRTY_CONTENT:-}" = "1" ]; then
    echo "⚠️⚠️⚠️  ALLOW_DIRTY_CONTENT=1：以下 $DIRTY_N 个未提交的内容改动将随本次部署上线（线上将与 git 历史不一致）"
  else
    echo "brianinchrist/ 有 $DIRTY_N 个未提交的内容改动，拒绝部署（它们会按工作区原样上线）："
  fi
  sed -n '1,40p' <<< "$DIRTY_CONTENT"
  if [ "$DIRTY_N" -gt 40 ]; then echo "…（共 $DIRTY_N 个，只列前 40 个）"; fi
  if [ "${ALLOW_DIRTY_CONTENT:-}" != "1" ]; then
    echo "先提交或还原这些改动；确认要一起发布时用：ALLOW_DIRTY_CONTENT=1 $0"; exit 1
  fi
fi
rm -rf "$WORK" && mkdir -p "$WORK"
sed "s#^pages_build_output_dir *=.*#pages_build_output_dir = \"$REPO/brianinchrist\"#" "$REPO/wrangler-blog.toml" > "$WORK/wrangler.toml"
cp -R "$REPO/functions" "$WORK/functions"          # wrangler 只认 cwd/functions（cli.js:370549）
cd "$WORK"
# 部署溯源：部署 ID ↔ commit 对照
echo "DEPLOY brianinchrist-site @ $(git -C "$REPO" rev-parse --short HEAD) dirty-content=$DIRTY_N"
npx wrangler pages deploy --branch=main --commit-dirty=true
# 自检：API 必须返回 JSON 且 ok——这正是 P0 事故的检测点
curl -fsS https://jiadongli.online/api/health | grep -q '"status":"ok"' || { echo "❌ /api/health 不是 ok JSON"; exit 1; }
