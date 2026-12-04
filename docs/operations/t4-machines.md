# T4 Code machines

> Runbook for the `t4-code` fork as deployed on Ihor's machines: what runs where, how to check
> it, restart it, update it and diagnose it. Building the local desktop app itself is covered in
> [t4-local-build.md](./t4-local-build.md).
> What the fork changes compared with stock T3: [t4-differences.md](./t4-differences.md).

T4 runs **beside** stock T3 where both are installed and never shares its data: T3 keeps `~/.t3` and
port 3773, T4 uses `~/.t4` and port 3774. Never run two servers against the same data home, and
never point a T4 server at `~/.t3`.

| Machine                                       | Role                                            | T4 server                                                                              | Tailnet URL                                        | Environment label |
| --------------------------------------------- | ----------------------------------------------- | -------------------------------------------------------------------------------------- | -------------------------------------------------- | ----------------- |
| MacBook M4 (`mac-m4-air`)                     | Client; `T4 Code.app` with its own local server | Inside the desktop app, `127.0.0.1:3774`, only while the app runs and the Mac is awake | `https://mac-m4-air.taild33710.ts.net`             | `m4-air`          |
| omarchy (Linux x64)                           | Always-on headless server                       | systemd user unit `t4code.service`, `127.0.0.1:3774`                                   | `https://omarchy.taild33710.ts.net:8444`           | `omarchy`         |
| MacBook M2 Pro (`mac-m2-pro`, user `shatori`) | Headless server                                 | launchd agent `com.t4tools.t4code.service`, port `3774`                                | `https://ihors-macbook-pro.taild33710.ts.net:8443` | `mac-m2-pro`      |

T3 on omarchy: `t3code.service` → `:8443`. Work that must survive the M4 closing its lid runs in
the omarchy or awake M2 Pro environment; the M4's own environment stops when the app quits or the
Mac sleeps.

The MacBook M1 no longer runs T3 or T4. Its T4 data (`~/.t4/userdata` without logs, as of
2026-11-22) is archived on the M4 in `~/t4-archive/t4-mac-m1-pro-userdata-2026-11-22.tar.xz`.

The source checkout is `~/usr/projects/t3code` on the M4, on branch `t4-code` (pushed to
`origin` = `IgorKravtsov/t3code`).

## Headless servers (omarchy and M2 Pro)

Each server is the fork's CLI archive (`t3` single executable plus `client/`,
`resource-monitor/` and native `node_modules/`) installed under `~/.t4`:

```text
~/.t4/runtime/versions/<version>/t3      the server; `t3 __service-launcher` supervises `t3 serve`
~/.t4/runtime/service-state.json         {"protocol":3,"activeVersion":"<version>"}
~/.t4/userdata/                          database, settings, secrets, logs (the T4 data home)
~/.t4/userdata/logs/boot-service.log     launcher and server stdout/stderr
~/.t4/userdata/logs/server.trace.ndjson  structured trace (spans, errors)
~/.t4/worktrees/<project>/               worktrees of threads started in T4
```

The service sets `T3CODE_HOME=~/.t4`, `T3CODE_PORT=3774`, and
`T3CODE_RELEASE_BASE_URL=https://t4-updates.invalid`, so an "Update server" request from a client
fails instead of replacing the fork with a stock T3 release. Update with `deploy-all.sh` (see [Updating T4](#updating-t4)).

### Status, logs, restart

omarchy:

```sh
systemctl --user status t4code.service
journalctl --user -u t4code.service -n 50       # unit events; output goes to boot-service.log
tail -f ~/.t4/userdata/logs/boot-service.log
curl -fsS http://127.0.0.1:3774/.well-known/t3/environment
systemctl --user restart t4code.service         # interrupts running turns; they continue after restart
tailscale serve status
```

M2 Pro (`ssh mac-m2-pro`):

```sh
launchctl print gui/$(id -u)/com.t4tools.t4code.service | grep -E 'state|pid'
tail -f ~/.t4/userdata/logs/boot-service.log
curl -fsS http://127.0.0.1:3774/.well-known/t3/environment
launchctl kickstart -k gui/$(id -u)/com.t4tools.t4code.service
/Applications/Tailscale.app/Contents/MacOS/Tailscale serve status
```

Unit and plist: `~/.config/systemd/user/t4code.service`,
`~/Library/LaunchAgents/com.t4tools.t4code.service.plist`. Both are written by
`scripts/t4-remote/install-service.sh`; edit the script, not the installed file.

### Staying up

- **Crash:** `Restart=always` / `KeepAlive` restart the server within seconds.
- **Reboot, omarchy:** the unit is enabled and `Linger=yes`, so it starts at boot without a
  login. The LUKS disk password is still needed at boot.
- **Reboot, M2 Pro:** the launch agent starts when the user logs in. It needs the login session
  for Keychain-backed provider credentials, so it cannot be a system daemon.
- **Sleep:** M2 Pro keeps its normal sleep settings. omarchy stays awake with
  the lid closed while on AC power (the remote-desktop sleep inhibitor). On battery it can still
  suspend; the server does not take a sleep inhibitor itself.
- **Interrupted turns:** both servers set `continueThreadsAfterServerUpdate` and
  `autoResumeLimitedThreads`, so turns cut off by a restart, crash or reboot, and threads paused
  by a provider limit, continue on their own. This is best effort, not exactly-once: a tool call
  in flight can repeat or be lost.
- Clients only read and steer. Closing a client, the M4 sleeping, or losing the connection
  never stops work on these servers.

## GitHub accounts on omarchy

omarchy picks the GitHub account per directory with `gh-dir-auth`
(`~/usr/projects/gh-cli-wrapper/gh`, linked as `~/.local/bin/gh`; rules in
`~/.config/gh-dir-auth/config`, longest prefix wins). T4 relies on it in two places:

- The fork asks `gh auth token` **in the project's checkout** and pins that token for every pull
  request call (`apps/server/src/pullRequest/GitHubPullRequestApi.ts`, `CredentialDirectory` in
  `apps/server/src/sourceControl/GitHubCredentials.ts`). Stock T3 asks from the server's working
  directory, so it always got the default account.
- The wrapper must come before mise's `gh` shim on the service `PATH`. `t4code.service` takes
  `~/.local/bin` first; `t3code.service` has the same fix in
  `~/.config/systemd/user/t3code.service.d/gh-wrapper.conf` (applies on its next restart).

Threads started in T4 create worktrees in `~/.t4/worktrees/<project>`; the config mirrors every
`~/.t3/worktrees/<project>` rule for them (backup before that change: `config.bak-t4`). Add both
paths when adding a project rule.

Check what the server would get, from a thread's worktree:

```sh
cd <worktree>; PATH=$(systemctl --user show t4code.service -p Environment | tr ' ' '\n' | sed -n 's/^PATH=//p') gh api user -q .login
```

## Connecting clients

The servers accept direct HTTPS over the tailnet only; keep SSH for administration. A client
pairs once with a one-time code. Mint one on the server (valid 2 hours here):

```sh
# omarchy or M2 Pro
~/.t4/runtime/versions/$(python3 -c 'import json,os;print(json.load(open(os.path.expanduser("~/.t4/runtime/service-state.json")))["activeVersion"])')/t3 \
  auth pairing create --base-dir ~/.t4 --ttl 2h --label iPhone \
  --base-url https://omarchy.taild33710.ts.net:8444
# M2 Pro: --base-url https://ihors-macbook-pro.taild33710.ts.net:8443
# the M4's own environment (T4 app running), with the app's bundled server
A=~/Applications/T4\ Code.app; ELECTRON_RUN_AS_NODE=1 "$A/Contents/MacOS/T4 Code" \
  "$A/Contents/Resources/app.asar/apps/server/dist/bin.mjs" auth pairing create --base-dir ~/.t4 \
  --ttl 2h --label iPhone --base-url https://mac-m4-air.taild33710.ts.net
```

It prints a code and a `/pair#token=…` link. In T4 on a Mac add the environment by URL and code.
The stock T3 iPhone app works too (the client checks only `orchestrationProtocolVersion`, 2 on
both sides); the phone needs Tailscale on. `t3 auth session list --base-dir ~/.t4` shows paired
clients, `t3 auth session revoke` removes one. Do not accept a client's offer to update a T4
server.

## Updating T4

An update has two steps: merge upstream T3 into `t4-code` and push, then bring every machine to
that commit with one command. Everything runs on the M4 from `~/usr/projects/t3code`.

### 1. Merge upstream

Either the user presses **Merge & rebuild** in the T4 app (merge icon in the sidebar footer; see
[t4-local-build.md](./t4-local-build.md)), which merges, pushes, rebuilds the M4
app and relaunches T4 after it quits, or merge by hand. An agent running inside T4 merges by
hand, because the button ends its own session:

```sh
git checkout t4-code && git pull
git fetch upstream && git merge upstream/main
# resolve conflicts, then: git push origin t4-code
```

The app's button is unavailable while the merge conflicts; it lists the files, and the merge is
done by hand. To resolve a conflict:

1. Find out what each side added: `git log --oneline upstream/main -- <file>` for upstream, and
   [t4-differences.md](./t4-differences.md) (the table under "Product changes") for T4.
2. Usually both sides added unrelated things to the same lines (one state hook each, one docs
   paragraph each). Keep both, then check the rest of the merged file still uses both.
3. Drop the T4 side only when upstream now ships the same feature; then remove it from
   t4-differences.md in the same commit.
4. Typecheck the packages you touched (for example `cd apps/web && ../../node_modules/.bin/tsc
   --noEmit`), commit the merge, and push. `deploy-all.sh` then runs the T4 tests.

Where conflicts usually land: t4-differences.md, "Keeping merges clean".

### 2. Deploy everywhere

```sh
scripts/t4-remote/deploy-all.sh --dry-run   # the guard and the per-target decisions, no changes
scripts/t4-remote/deploy-all.sh             # all targets: m4 omarchy mac-m2-pro
scripts/t4-remote/deploy-all.sh omarchy     # only the named targets
```

Prerequisites, all on the M4: the checkout is on `t4-code` at `origin/t4-code` with a clean tree
(the script refuses anything else, even with `--dry-run`, so it deploys exactly what was
pushed); remotes `origin` and `upstream`; ssh host aliases `omarchy` and `mac-m2-pro`; Node 24
through mise. The hosts need `sqlite3`, git, rustup and mise. When the checkout has no
`node_modules` (after a clean-up), the script runs `pnpm install` first (log: `install.log` in
the deploy log directory).

What it does, in order:

1. **Guard.** It runs every `*.test.ts` file the fork changes relative to upstream (about 30
   files, about a minute). The files with failures run again, without the rest of the suite,
   because some tests fail only under load. A missing test report counts as a failure. A test that still fails is run on the upstream commit that was merged, in a
   temporary checkout at `~/.local/share/t4code-build/upstream-check`, removed afterwards (its `pnpm install` log:
   `upstream-install.log` in the deploy log directory). Tests that fail there too
   are listed as "fails on upstream too, ignored". Any other failure is a **T4 regression**:
   the script stops and deploys nothing. Fix the regression on `t4-code`, push, and run again.
   `--skip-tests` skips the guard; use it only right after a guard passed for the same commit.
2. **Per target decision.** It skips a target that already has this commit, and one where
   nothing it ships changed (`docs/`, `apps/mobile`, `apps/marketing`, `.agents/`, every `*.md`
   file, `deploy-all.sh` and `clean-builds.sh` never count; `apps/desktop` does not count for
   servers, and `scripts/t4-remote` does not count for the app). A server with a running turn is skipped
   too, because installing restarts it and interrupts the turn; so is a server whose database
   could not be read (shown as `? turn(s) running`). Rerun later, for example
   `deploy-all.sh omarchy`. `--force` overrides every skip for every named target and
   interrupts running turns there (they resume after the restart), so ask the user first.
3. **Build and install, all targets in parallel.**
   - **m4**: `node scripts/build-t4-local.ts` builds the desktop app and installs
     `~/Applications/T4 Code.app`. The running app keeps working (its bundle is renamed to
     `T4 Code.app.previous-<time>`), and the new build takes effect the next time T4 starts. An
     agent running inside T4 must not quit T4 itself; tell the user to restart it.
   - **omarchy, mac-m2-pro**: each builds its own archive with `build-cli.sh` (copied to
     `~/.local/share/t4code-build/scripts/` on the host), then `install-service.sh` installs it
     and restarts the service. The script checks that the server answers with the new version
     and the T4 capabilities (`environmentName`, `projectWorktreeDefaults`); otherwise it
     reinstalls the previous version. On a host without a previous version it reports the
     failure and leaves the host as it is.

Exit status: 0 when every chosen target is current, 3 when the only problem is a server skipped
for running turns (rerun later), 1 for anything else (guard failure, failed build or install).
If **Merge & rebuild** already rebuilt the M4 app, `m4` is reported as current. Logs:
`~/.local/share/t4code-build/deploy/build-<target>.log`, guard reports `guard-t4.json` and
`guard-upstream.json` in the same directory.

Where the deployed commit is recorded, which is also how to check a machine by hand (the
dry-run prints all three, given a clean checkout at `origin/t4-code`):

| Target          | Recorded in                            | Build checkout                                    |
| --------------- | -------------------------------------- | ------------------------------------------------- |
| m4              | `~/.t4/t4-source.json` (`builtCommit`) | `~/.local/share/t4code-build/source-*` worktrees  |
| omarchy, M2 Pro | `~/.t4/runtime/t4-commit` on the host  | `~/.local/share/t4code-build/cli-src` on the host |

On the M4, `builtCommit` is the installed app, which runs only after T4 restarts; the running
app reports only the package version (`0.0.45`), not a commit. T4 runs the installed build when
it started after the build finished:

```sh
ps -axo lstart,comm | grep '/MacOS/T4 Code$'    # when the running app started
stat -f %Sm ~/.t4/t4-source.json                # when the last build was installed
```

### 3. Clean up

Builds leave several GB per machine: the source worktree and `node_modules` on the M4, the
`cli-src` dependencies and Rust target on each server, and their pnpm stores. Once every machine
is current, free them:

```sh
scripts/t4-remote/clean-builds.sh --dry-run   # the check and what would be removed
scripts/t4-remote/clean-builds.sh
```

Run it after every deploy that exited 0, also one that updated only some targets. It removes
nothing unless `deploy-all.sh --dry-run --skip-tests` for all three machines reports "Nothing to
deploy." (so not with a target left to deploy, a server skipped for a running turn, an unreachable
host, or a checkout that is not clean at `origin/t4-code`). That check reads the installed commit;
a running app or server that has not restarted yet is unaffected, because the clean-up never
touches installed versions. Each directory is also skipped, with the processes listed, while a
process of this user works inside it (its working directory is there): a build, the app's
**Merge & rebuild** (`pnpm install` in a `source-*` worktree), or a dev server or agent command in
this checkout. It is skipped as well when the process list cannot be read at all; single
processes whose working directory cannot be read (zombies, privileged session processes) are
ignored, on macOS (`lsof`) and Linux (`/proc`) alike. Then the script exits 1;
rerun it later. This is a check before deleting, not a lock: do not start a deploy, a build or
**Merge & rebuild** while it runs. Run it without a pipe (`| tail` would itself count as a process
in the checkout).

| Machine         | Removed                                                                                                         |
| --------------- | --------------------------------------------------------------------------------------------------------------- |
| m4              | `~/.local/share/t4code-build/source-*`, `upstream-check` and `tmp`; every `node_modules` of this checkout       |
| omarchy, M2 Pro | in `~/.local/share/t4code-build/cli-src`: every `node_modules`, `native/resource-monitor/target`, `release-cli` |

Then it runs `pnpm store prune` on each machine with the pinned pnpm. Kept: the installed app and
server versions (rollback still works), the pinned pnpm, the deploy logs and the `cli-src` git
checkout. The next deploy installs dependencies again and takes a few minutes longer. On the M4,
`t4-sync` and `t4-replace` pointed into the removed source worktree; the script points them at
`~/usr/projects/t3code`, where they need `pnpm install` before use.

### By hand

One server: copy `scripts/t4-remote/build-cli.sh` and `install-service.sh` to the host, never
run the copy inside `~/.local/share/t4code-build/cli-src` (the build resets that checkout), then:

```sh
T4_COMMIT=<sha> mise exec node@24 -- bash build-cli.sh       # prints the archive path last
bash install-service.sh <archive> <version> 3774 <sha>       # version: t3-<version>-<os>-<arch>.tar.gz
```

`T4_COMMIT` makes the build refuse anything but that commit. Both hosts build natively and need
git, rustup and mise; the build installs Node, the pinned pnpm and Rust 1.95 when missing, without
changing the host's defaults. Temporary files go to `~/.cache/t4-build-tmp`, because omarchy's
`/tmp` is a small tmpfs. The M4 app alone: `node scripts/build-t4-local.ts`.

Each install keeps only the new version and the one it replaced under `~/.t4/runtime/versions`.
To roll a server back, reinstall the version that is still there; no
archive is needed for an installed version: `bash install-service.sh - <old-version> 3774`.

## Data

- **New machine:** copy `scripts/t4-remote/migrate-userdata.py` to the host and run it with
  `python3`; it copies `~/.t3/userdata` into a new `~/.t4/userdata` (SQLite through the read-only backup API, a new
  environment id, host keys dropped, schedules off), then `install-service.sh`. It refuses to
  overwrite an existing `~/.t4/userdata`.
- **Refresh T4 from T3 on omarchy:** `~/.local/bin/t4-sync` (merge, keeps T4 edits) or
  `t4-replace` (fresh T3 snapshot) from the omarchy desktop install. Stop `t4code.service` first;
  over SSH export `WAYLAND_DISPLAY`, `DISPLAY`, `XDG_RUNTIME_DIR` and `DBUS_SESSION_BUS_ADDRESS`
  from `systemctl --user show-environment`, because credential re-encryption runs Electron. Every
  run keeps full backups in `~/.t4/sync-backups`. A merge aborts when both sides changed the same
  thread; nothing is written then.
- **Do not launch the T4 desktop app on omarchy while `t4code.service` runs:** it would start a
  second server on `~/.t4`. Use the browser at the tailnet URL there, or connect from a Mac.
- The M4 has no service; its `~/.t4` belongs to the desktop app, and `t4-sync`/`t4-replace`
  there need the app quit.

## Troubleshooting

| Symptom                                                               | Cause and fix                                                                                                                                                                                                                                                  |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pull request "not found" on omarchy                                   | Wrong GitHub account. Check the `gh api user` command above from the thread's worktree, the service `PATH`, and that the worktree path has a `gh-dir-auth` rule.                                                                                               |
| Client says the server needs an update                                | Upstream raised `ORCHESTRATION_PROTOCOL_VERSION`; merge upstream into `t4-code` and run `deploy-all.sh`.                                                                                                                                                       |
| Server down after reboot (M2 Pro)                                     | Nobody logged in yet; log in at the Mac.                                                                                                                                                                                                                       |
| `t4-sync` on macOS fails with `Cannot find module 'electron'`         | It ran with `ELECTRON_RUN_AS_NODE=1` from a T3 terminal on a build before `23099bfebe`; rebuild T4 or run `env -u ELECTRON_RUN_AS_NODE t4-sync`.                                                                                                               |
| `t4-sync`/`t4-replace` over SSH: `Missing X server or $DISPLAY`       | Export the graphical session variables (see Data).                                                                                                                                                                                                             |
| `migrate-userdata.py` hangs                                           | An older copy without the locked-database fallback met a Chromium database held by the in-app browser.                                                                                                                                                         |
| omarchy: "CLI is installed but failed to run. Timed out", Stop slow   | Agents share `t3work.slice` through `~/.local/lib/t3-resource-guard` (see its README). Above the slice's `MemoryHigh` the kernel throttles every agent; check `systemctl --user show t3work.slice -p MemoryCurrent -p MemoryHigh` and `/proc/pressure/memory`. |
| `deploy-all.sh`: "T4 regressions, nothing deployed"                   | The merge broke a T4 test that passes upstream. Read the listed test and `guard-t4.json`, fix it on `t4-code`, push, rerun.                                                                                                                                    |
| `deploy-all.sh`: "Deploy what origin has"                             | The checkout is not at `origin/t4-code` or has uncommitted changes; push or pull first.                                                                                                                                                                        |
| Build: "origin/t4-code is X, expected Y"                              | Someone pushed during the deploy; rerun `deploy-all.sh`.                                                                                                                                                                                                       |
| Build on omarchy: `Unknown system error -122` or ENOSPC in `copyfile` | `/tmp` (tmpfs) is full. `build-cli.sh` uses `~/.cache/t4-build-tmp` since `676ba7e3e6`; an older copy of the script does not.                                                                                                                                  |
| Tests fail only when run from a T3/T4 terminal or agent               | Those sessions export `ELECTRON_RUN_AS_NODE=1`; run tests with `env -u ELECTRON_RUN_AS_NODE`. `deploy-all.sh` unsets it.                                                                                                                                       |
| Install says the server did not answer                                | Read the tail it prints from `boot-service.log`; check that port 3774 is free (`ss -ltnp` / `lsof -iTCP:3774`).                                                                                                                                                |
| `launchctl bootstrap` fails with `Input/output error`                 | The old job was still unloading; rerun `install-service.sh`, which waits for it.                                                                                                                                                                               |

## M2 Pro installation

SSH alias: `mac-m2-pro`. It has its own `~/.t4/userdata`; no other machine's threads or
credentials were copied. Check `~/.t4/runtime/t4-commit` for the installed commit.
Codex uses the existing ChatGPT app CLI through `~/.local/bin/codex` and its existing login.

M2 Pro is included in the default `deploy-all.sh` targets. To update only this machine, run
`scripts/t4-remote/deploy-all.sh mac-m2-pro`. Its build toolchain uses mise in `~/.local/bin`,
Node 24 and Rust 1.95; the build script installs its own pinned pnpm.

The LaunchAgent starts at user login. M2 Pro retains its existing sleep settings; plug it into
power and keep it awake for uninterrupted remote work.
