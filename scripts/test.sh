#!/usr/bin/env bash
# =============================================================================
# 固定测试脚本（LOCKED）
#
# 本脚本是仓库的唯一验收入口，由 opencode 在 codex 连续 3 次审核 PASS 后运行。
# 任何代理不得修改本文件。只有用户本人明确要求时才可修改，
# 修改后必须重新生成 scripts/test.sh.sha256 校验和。
#
# 用法: bash scripts/test.sh
# =============================================================================
set -euo pipefail

cd "$(dirname "$0")/.."
ROOT="$(pwd)"

echo "==> [0/4] 校验测试脚本自身完整性"
if [ -f scripts/test.sh.sha256 ]; then
  shasum -a 256 -c scripts/test.sh.sha256
else
  echo "!! 缺少 scripts/test.sh.sha256，无法确认脚本未被篡改，终止" >&2
  exit 1
fi

FAILED=0

run_node_suite() {
  local dir="$1"
  echo "==> 检测 Node 项目: $dir"
  if [ ! -f "$dir/package.json" ]; then
    echo "    跳过（无 package.json）"
    return 0
  fi
  (cd "$dir"
   if grep -q '"ci"' package.json; then
     npm run ci
   else
     if grep -q '"lint"' package.json; then npm run lint; fi
     if grep -q '"typecheck"' package.json; then npm run typecheck; fi
     if grep -q '"test"' package.json; then npm test -- --watch=false 2>/dev/null || npm test; fi
     if grep -q '"build"' package.json; then npm run build; fi
   fi)
}

echo "==> [1/4] 后端测试 (backend/)"
run_node_suite backend || FAILED=1
if [ -f backend/pytest.ini ] || [ -f backend/pyproject.toml ] || [ -f backend/requirements.txt ]; then
  (cd backend && python -m pytest) || FAILED=1
fi
if [ -f backend/go.mod ]; then
  (cd backend && go vet ./... && go test ./...) || FAILED=1
fi

echo "==> [2/4] 前端测试 (frontend/)"
run_node_suite frontend || FAILED=1

echo "==> [3/4] 根级测试（若存在）"
run_node_suite . || FAILED=1

echo "==> [4/4] 汇总"
if [ "$FAILED" -ne 0 ]; then
  echo "RESULT: FAIL"
  exit 1
fi
echo "RESULT: PASS"
