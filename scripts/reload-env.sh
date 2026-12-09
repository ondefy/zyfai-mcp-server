#!/usr/bin/env bash
# Reload PM2 env for zyfai-mcp-server from .env without git pull or build.
#
#   pnpm run reload-env
#
# Use after editing /apps/zyfai-mcp-server/.env. Do not use bare
# `pm2 restart --update-env`; it can leave stale secrets in PM2 that override
# dotenv at runtime. Full code deploy: pnpm run release.

set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

# shellcheck source=pm2-dotenv-lib.sh
source "$ROOT/scripts/pm2-dotenv-lib.sh"

mcp_pm2_init
trap mcp_pm2_cleanup EXIT

mcp_pm2_restart_from_dotenv