#!/usr/bin/env bash
# v2 样品身份映射验收：迁移 / 重开 / 旧版本并发写回 / 双标签并发迁移
set -euo pipefail
cd "$(dirname "$0")/../.."

WORK_DIR="$(mktemp -d)"
trap 'rm -rf "$WORK_DIR"' EXIT

./node_modules/.bin/esbuild scripts/v2-check/main.mjs --bundle --platform=node \
  --format=esm --alias:@=./src --outfile="$WORK_DIR/bundle.mjs" --log-level=warning

export V2_SNAPSHOT="$WORK_DIR/snapshot.json"

# 场景一：空存储上两个进程并发首迁（模拟两个标签/两个版本同时打开）
export V2_STORAGE="$WORK_DIR/concurrent.json"
node "$WORK_DIR/bundle.mjs" migrate-only &
node "$WORK_DIR/bundle.mjs" migrate-only &
wait
node "$WORK_DIR/bundle.mjs" check

# 场景二：完整迁移验收 + 重新打开 + 旧版本写回自愈
export V2_STORAGE="$WORK_DIR/storage.json"
node "$WORK_DIR/bundle.mjs" migrate
node "$WORK_DIR/bundle.mjs" reopen
node "$WORK_DIR/bundle.mjs" clobber
node "$WORK_DIR/bundle.mjs" reopen

echo "v2 样品身份映射验收全部通过"
