#!/bin/bash
# Frees the disk space T4 builds leave behind (build checkouts, node_modules, pnpm stores) on the
# M4, omarchy and mac-m2-pro, only when deploy-all.sh has nothing left to deploy to any of them.
# Installed apps and server versions are never touched. Run it on the M4 from the main checkout.
#
# Usage: scripts/t4-remote/clean-builds.sh [--dry-run]
# Exit status: 0 everything cleaned, 1 nothing removed or something skipped or failed.
# See docs/operations/t4-machines.md#3-clean-up.
set -euo pipefail
unset ELECTRON_RUN_AS_NODE

DRY_RUN=false
for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=true ;;
    *) echo "Unknown argument $arg" >&2; exit 2 ;;
  esac
done

REPO=$(git rev-parse --show-toplevel)
cd "$REPO"
SCRIPTS="$REPO/scripts/t4-remote"
BUILD="$HOME/.local/share/t4code-build"
SERVERS=(omarchy mac-m2-pro)
NODE=$(mise where node@24)/bin/node
say() { printf '\n== %s\n' "$*"; }

say "Checking that every T4 machine has the latest t4-code"
status=0
report=$("$SCRIPTS/deploy-all.sh" --dry-run --skip-tests m4 "${SERVERS[@]}" 2>&1) || status=$?
printf '%s\n' "$report"
# Exit 0 alone also covers "Dry run: would deploy ...".
if [ "$status" -ne 0 ] || ! grep -qxF '== Nothing to deploy.' <<<"$report"; then
  echo "Not every machine is current, so nothing was removed. Deploy first, then run this again." >&2
  exit 1
fi
# Our own working directory must not count as a user of the checkout.
cd /

# Also sent to the servers: Bash 3.2 (macOS) and Linux.
IFS= read -r -d '' HELPERS <<'FN' || true
remove_paths() { # <dry-run>, paths on stdin
  local path kb total=0 count=0
  while IFS= read -r path; do
    [ -n "$path" ] && [ -e "$path" ] || continue
    kb=$(du -sk "$path" 2>/dev/null | cut -f1)
    total=$((total + ${kb:-0})) count=$((count + 1))
    [ "${kb:-0}" -lt 1024 ] || printf '  %6s MB  %s\n' "$((kb / 1024))" "$path"
    [ "$1" = true ] || rm -rf "$path"
  done
  printf '  %s %s MB in %s folders\n' "$([ "$1" = true ] && echo "would free" || echo "freed")" \
    "$((total / 1024))" "$count"
}
# Status 2 when the processes cannot be listed, which a guard before rm must not read as idle.
users_of() { # <physical dir>: processes of this user working inside it, except this script's callers
  local dir=$1 self=" " pid=$$ uid list p cwd info
  uid=$(id -u) || return 2
  while [ "$pid" -gt 1 ]; do
    self="$self$pid "
    pid=$(ps -o ppid= -p "$pid" | tr -d ' ')
    [ -n "$pid" ] || return 2
  done
  if [ -d /proc/self ]; then
    list=$(pgrep -u "$uid") || return 2
    # Unreadable cwds are skipped: on omarchy zombies and session processes (systemd --user,
    # sshd-session) always have one, so failing on them would block every clean-up.
    list=$(for p in $list; do cwd=$(readlink "/proc/$p/cwd" 2>/dev/null) && echo "$p $cwd"; done)
  else
    list=$(lsof -nP -w -a -u "$uid" -d cwd -Fpn) || return 2
    list=$(awk '/^p/ { p = substr($0, 2) } /^n/ { print p " " substr($0, 2) }' <<<"$list")
  fi
  while read -r pid cwd; do
    case "$cwd" in "$dir" | "$dir"/*) ;; *) continue ;; esac
    case "$self" in *" $pid "*) continue ;; esac
    info=$(ps -o pid=,command= -p "$pid" | cut -c1-160)
    echo "${info:-$pid (working in $cwd)}"
  done <<<"$list"
}
in_use() { # <dir> <label>: status 0 (reported) when busy or not inspectable, 1 when free to remove
  local dir users
  [ -e "$1" ] || return 1
  if ! dir=$(cd -- "$1" && pwd -P); then
    echo "  $2: cannot resolve $1, skipped" >&2
    return 0
  fi
  if ! users=$(cd / && users_of "$dir"); then
    echo "  $2: cannot list processes, skipped" >&2
    return 0
  fi
  [ -n "$users" ] || return 1
  echo "  $2 in use, skipped:" >&2
  printf '%s\n' "$users" | sed 's/^/    /' >&2
}
FN
eval "$HELPERS"
quote() { printf "'%s'" "$(printf '%s' "$1" | sed "s/'/'\\\\''/g")"; }

FAILURES=0

say "m4"
if pgrep -f 'build-t4-local\.ts' >/dev/null; then
  echo "  a T4 build is running, skipped" >&2
  FAILURES=$((FAILURES + 1))
elif in_use "$BUILD" "$BUILD"; then
  FAILURES=$((FAILURES + 1))
else
  if [ "$DRY_RUN" = false ]; then
    # These launchers run scripts from the newest source-* worktree, which is about to go.
    for pair in t4-sync:sync-t4-local.ts t4-replace:replace-t4-local.ts; do
      launcher="$HOME/.local/bin/${pair%%:*}"
      if [ -f "$launcher" ] && grep -qF "$BUILD/source-" "$launcher"; then
        printf '#!/bin/sh\nexec %s %s "$@"\n' "$(quote "$NODE")" "$(quote "$REPO/scripts/${pair#*:}")" >"$launcher"
      fi
    done
  fi
  for path in "$BUILD"/source-* "$BUILD/upstream-check" "$BUILD/tmp"; do echo "$path"; done |
    remove_paths "$DRY_RUN"
  [ "$DRY_RUN" = true ] || git -C "$REPO" worktree prune
fi
if in_use "$REPO" "$REPO (its node_modules)"; then
  FAILURES=$((FAILURES + 1))
else
  find "$REPO" \( -path "$REPO/.git" -o -path "$REPO/.repos" \) -prune -o \
    -type d -name node_modules -prune -print | remove_paths "$DRY_RUN"
fi
if [ "$DRY_RUN" = false ]; then
  pnpm_version=$("$NODE" -p 'require(process.argv[1]).packageManager.split("@")[1]' "$REPO/package.json")
  pnpm="$BUILD/pnpm-$pnpm_version/bin/pnpm"
  if [ -x "$pnpm" ]; then
    PATH="$(dirname "$NODE"):$PATH" "$pnpm" store prune 2>&1 | tail -2 | sed 's/^/  pnpm: /'
  fi
fi

IFS= read -r -d '' REMOTE_CLEAN <<'REMOTE' || true
set -euo pipefail
export PATH="$HOME/.local/bin:$HOME/.cargo/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
cd /
BUILD="$HOME/.local/share/t4code-build"
SRC="$BUILD/cli-src"
if pgrep -f build-cli.sh >/dev/null; then echo "  a T4 build is running, skipped" >&2; exit 1; fi
[ -d "$SRC" ] || { echo "  no $SRC, nothing to clean"; exit 0; }
if in_use "$SRC" "$SRC"; then exit 1; fi
{
  find "$SRC" \( -path "$SRC/.git" -o -path "$SRC/.repos" \) -prune -o -type d -name node_modules -prune -print
  for path in native/resource-monitor/target release-cli .cli-rm; do echo "$SRC/$path"; done
} | remove_paths "$DRY_RUN"
[ "$DRY_RUN" = false ] || exit 0
pnpm_version=$(mise exec node@24 -- node -p 'require(process.argv[1]).packageManager.split("@")[1]' "$SRC/package.json")
pnpm="$BUILD/pnpm-$pnpm_version/bin/pnpm"
if [ -x "$pnpm" ]; then mise exec node@24 -- "$pnpm" store prune 2>&1 | tail -2 | sed 's/^/  pnpm: /'; fi
REMOTE
for host in "${SERVERS[@]}"; do
  say "$host"
  if ! printf '%s\n%s\n' "$HELPERS" "$REMOTE_CLEAN" | ssh "$host" "DRY_RUN=$DRY_RUN bash -s"; then
    echo "$host: not cleaned" >&2
    FAILURES=$((FAILURES + 1))
  fi
done

if [ "$FAILURES" -gt 0 ]; then say "$FAILURES part(s) not cleaned."; exit 1; fi
say "Done."
