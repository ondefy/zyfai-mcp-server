#!/usr/bin/env bash
# Release on the MCP host (checkout /apps/zyfai-mcp-server).
#
#   pnpm run release          # pull, build, restart from .env
#   pnpm run reload-env       # .env-only restart (no git pull)
#
# Git pull runs as deploy (that user has the GitHub SSH key). Install and
# build run as the current user: sudoers does not allow `sudo -u deploy pnpm`.
# PM2 is the deploy user's daemon (PM2_HOME=/home/deploy/.pm2).
#
# Nginx for mcp.zyf.ai is not changed.

set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

GIT_USER="${GIT_USER:-deploy}"
GIT_BRANCH="${GIT_BRANCH:-main}"
PM2_HOME="${PM2_HOME:-/home/deploy/.pm2}"
PM2_APP="${PM2_APP:-zyfai-mcp-server}"
ENV_FILE="${ENV_FILE:-$ROOT/.env}"
export MCP_PM2_HOME="$PM2_HOME"
export MCP_PM2_APP="$PM2_APP"
export MCP_PM2_ENV_FILE_PATH="$ENV_FILE"

# shellcheck source=pm2-dotenv-lib.sh
source "$ROOT/scripts/pm2-dotenv-lib.sh"

mcp_pm2_init
trap mcp_pm2_cleanup EXIT

git_as_deploy() {
  if [[ "$(id -un)" == "$GIT_USER" ]]; then
    git -C "$ROOT" "$@"
  else
    sudo -u "$GIT_USER" -H git -C "$ROOT" "$@"
  fi
}

dirty="$(git -C "$ROOT" status --porcelain)"
if [[ -n "$dirty" ]]; then
  echo "Checkout has local changes. Commit or stash them before releasing." >&2
  printf '%s\n' "$dirty" >&2
  exit 1
fi

if [[ "${GIT_SKIP_PULL:-}" == "1" ]]; then
  echo "Skipping git pull (GIT_SKIP_PULL=1)"
else
  echo "Pulling origin/${GIT_BRANCH} as ${GIT_USER}"
  if ! git_as_deploy pull --ff-only "origin" "$GIT_BRANCH"; then
    echo "Git pull failed. If sudo to ${GIT_USER} is not allowed, sync the tree as" >&2
    echo "${GIT_USER}, then run: GIT_SKIP_PULL=1 pnpm run release" >&2
    echo "For .env-only changes use: pnpm run reload-env" >&2
    exit 1
  fi
fi

echo "Installing from the lockfile"
pnpm install --frozen-lockfile

echo "Building"
pnpm run build

mcp_pm2_restart_from_dotenv

echo "Release is up."