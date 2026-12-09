# Shared PM2 restart helpers: load .env into a clean environment, then restart.
# Sourced by scripts/release.sh and scripts/reload-env.sh.
#
# Plain `pm2 restart --update-env` copies the caller shell onto the app. Node
# dotenv does not override variables PM2 already injected, so a stale secret in
# PM2 can survive edits to .env on disk. These helpers parse .env and restart
# with env -i plus the file contents so .env wins for every key it defines.

mcp_pm2_init() {
  MCP_PM2_ROOT="${MCP_PM2_ROOT:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
  MCP_PM2_HOME="${MCP_PM2_HOME:-/home/deploy/.pm2}"
  MCP_PM2_APP="${MCP_PM2_APP:-zyfai-mcp-server}"
  MCP_PM2_ENV_FILE_PATH="${MCP_PM2_ENV_FILE_PATH:-$MCP_PM2_ROOT/.env}"

  if [[ ! -f "$MCP_PM2_ENV_FILE_PATH" ]]; then
    echo "Missing $MCP_PM2_ENV_FILE_PATH" >&2
    return 1
  fi

  if ! MCP_PM2_BIN="$(command -v pm2)"; then
    echo "pm2 is not on PATH" >&2
    return 1
  fi

  if [[ ! -d "$MCP_PM2_HOME" ]]; then
    echo "PM2 home not found: $MCP_PM2_HOME" >&2
    return 1
  fi

  MCP_PM2_QUOTED_ENV="$(mktemp)"
  chmod 600 "$MCP_PM2_QUOTED_ENV"
}

mcp_pm2_cleanup() {
  [[ -n "${MCP_PM2_QUOTED_ENV:-}" ]] && rm -f "$MCP_PM2_QUOTED_ENV"
}

mcp_pm2_write_env_file() {
  local src="$1" dest="$2"
  local line key value
  : > "$dest"
  while IFS= read -r line || [[ -n "$line" ]]; do
    line="${line%$'\r'}"
    line="${line#"${line%%[![:space:]]*}"}"
    [[ -z "$line" || "$line" == \#* ]] && continue
    if [[ "$line" == export[[:space:]]* ]]; then
      line="${line#export}"
      line="${line#"${line%%[![:space:]]*}"}"
    fi
    [[ "$line" == *=* ]] || continue
    key="${line%%=*}"
    value="${line#*=}"
    key="${key%"${key##*[![:space:]]}"}"
    [[ "$key" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || continue
    if [[ ${#value} -ge 2 && "$value" == \"*\" && "$value" == *\" ]]; then
      value="${value:1:$((${#value} - 2))}"
    elif [[ ${#value} -ge 2 && "$value" == \'*\' && "$value" == *\' ]]; then
      value="${value:1:$((${#value} - 2))}"
    fi
    value="${value#"${value%%[![:space:]]*}"}"
    value="${value%"${value##*[![:space:]]}"}"
    printf '%s=%q\n' "$key" "$value" >> "$dest"
  done < "$src"
}

mcp_pm2_read_env_key() {
  local key="$1"
  [[ "$key" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || return 1
  bash --noprofile --norc -c '
    set -a
    # shellcheck disable=SC1090
    . "$1"
    name=$2
    printf %s "${!name-}"
  ' _ "$MCP_PM2_QUOTED_ENV" "$key"
}

mcp_pm2_as_app() {
  local -a prefix
  prefix=(
    env -i
    "PATH=${PATH}"
    "HOME=${HOME}"
    "PM2_HOME=${MCP_PM2_HOME}"
    "USER=${USER:-$(id -un)}"
    "LOGNAME=${LOGNAME:-$(id -un)}"
  )
  if [[ -n "${LANG:-}" ]]; then
    prefix+=("LANG=${LANG}")
  fi
  if [[ -n "${TMPDIR:-}" ]]; then
    prefix+=("TMPDIR=${TMPDIR}")
  fi
  "${prefix[@]}" bash --noprofile --norc -c '
    set -a
    # shellcheck disable=SC1090
    . "$1"
    set +a
    export PATH="$2"
    export HOME="$3"
    export PM2_HOME="$4"
    export USER="$5"
    export LOGNAME="$6"
    shift 6
    exec "$@"
  ' _ "$MCP_PM2_QUOTED_ENV" "$PATH" "$HOME" "$MCP_PM2_HOME" "${USER:-$(id -un)}" "${LOGNAME:-$(id -un)}" "$@"
}

mcp_pm2_require_api_key() {
  local key
  key="$(mcp_pm2_read_env_key ZYFAI_API_KEY)"
  if [[ -z "$key" ]]; then
    echo "ZYFAI_API_KEY is empty in $MCP_PM2_ENV_FILE_PATH. Refusing to restart." >&2
    return 1
  fi
}

mcp_pm2_assert_app_running() {
  local pid
  pid="$(mcp_pm2_as_app "$MCP_PM2_BIN" pid "$MCP_PM2_APP" | tr -d '[:space:]')"
  if [[ -z "$pid" || "$pid" == "0" ]]; then
    echo "No PM2 process named ${MCP_PM2_APP} under PM2_HOME=${MCP_PM2_HOME}" >&2
    echo "Check: PM2_HOME=${MCP_PM2_HOME} pm2 ls" >&2
    return 1
  fi
}

mcp_pm2_restart_from_dotenv() {
  mcp_pm2_write_env_file "$MCP_PM2_ENV_FILE_PATH" "$MCP_PM2_QUOTED_ENV"
  mcp_pm2_require_api_key
  mcp_pm2_assert_app_running

  local port
  port="$(mcp_pm2_read_env_key PORT)"
  port="${port:-3005}"

  echo "Restarting PM2 app ${MCP_PM2_APP} from ${MCP_PM2_ENV_FILE_PATH}"
  mcp_pm2_as_app "$MCP_PM2_BIN" restart "$MCP_PM2_APP" --update-env
  mcp_pm2_as_app "$MCP_PM2_BIN" save

  local health_url="http://127.0.0.1:${port}/health"
  echo "Waiting for ${health_url}"
  local ok=0
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    if curl -fsS -o /dev/null "$health_url"; then
      ok=1
      break
    fi
    sleep 1
  done

  if [[ "$ok" != "1" ]]; then
    echo "Health check failed: ${health_url}" >&2
    echo "Logs: PM2_HOME=${MCP_PM2_HOME} pm2 logs ${MCP_PM2_APP} --lines 50 --nostream" >&2
    return 1
  fi

  echo "PM2 app is up. ${health_url} returned 200."
}