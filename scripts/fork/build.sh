#!/bin/bash
# Fork-only. Builds the fork's macOS arm64 app into release/, and beside it the t3 runtime archive that
# `t3 service install` pins, both at one version: the upstream nightly tag's with "nightly" swapped for
# "fork", plus a build number. FORK.md, "Rebasing onto upstream" step 7 and "Background service", says why.
# macOS only. Written for /bin/bash 3.2.
set -euo pipefail

# With --official (FORK.md, "The official app") it packages no app: it checks that upstream's of the same
# Nightly will do, downloads it into release/upstream, and builds the runtime, whose client/ has the screens.
official=""
case "$*" in
  "") ;;
  --official) official=yes ;;
  *) echo "usage: build.sh [--official]" >&2; exit 2 ;;
esac

repo="$(cd "$(dirname "$0")/../.." && pwd)"
trash="$HOME/.claude/trash"
stamp="$(date +%Y%m%d_%H%M%S)"

fail() { echo "build: $*" >&2; exit 1; }

cd "$repo"
# The repo's .env carries T3 Connect's public identifiers; without it the app cannot reach linked machines.
grep -q -E '^[A-Z0-9_]*=pk_live_' .env 2>/dev/null || fail "no T3 Connect key in $repo/.env: run 'cp .env.example .env' first."

# One build at a time in this checkout, for the whole run: the workflow starts this detached, so a
# build can outlive the server that started it, and a replay would start a second on the same
# release/. auto-install.sh's lock: a symlink naming its holder's pid, and the same ceiling.
running="$(git rev-parse --path-format=absolute --git-dir)/fork-build.running"
if ! ln -s "$$" "$running" 2>/dev/null; then
  pid="$(readlink "$running" 2>/dev/null || true)"
  if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
    fail "another build runs in $repo (pid $pid, holding $running). If pid $pid is not a build, remove $running."
  fi
  echo "Removing a build lock left by pid ${pid:-?}, which no longer runs."
  rm -f "$running"
  ln -s "$$" "$running" 2>/dev/null || fail "could not take $running"
fi
work=""
on_exit() { rm -f "$running"; [ -z "$work" ] || rm -rf "$work"; }
trap on_exit EXIT

tag="$(git describe --tags --abbrev=0 --match 'v*-nightly.*' HEAD)" || fail "no upstream nightly tag below HEAD."
# The commit this build is of, read with its version (recorded at the end).
head="$(git rev-parse HEAD)"
version="${tag#v}"
version="${version/-nightly./-fork.}"
# FORK.md's fork version rule (forkLeaveGuard.ts).
[[ $version =~ ^[^-+]+-fork\. ]] || fail "could not derive a fork version from tag $tag"

node="node@$(jq -r .engines.node package.json)"
# FORK.md, "Telemetry off by default": a fork build carries no relay traces token, so neither its server
# nor its web app can trace to T3's Axiom whatever a server it pairs with answers. Asked of the build's
# own loader, so every source it reads counts (the environment, mise's [env], .env.local, .env) and
# each value is parsed as the build parses it. Asked under the build's mise: here, so a token stops
# the build before anything is touched, and again by `checked` in each step's own mise exec when it
# reads that environment, so the step gets exactly the environment that passed (an [env] can change
# once the dependencies are in, or once the packager has run).
loader="$repo/scripts/lib/public-config.ts"
token_check="$(cat <<'JS'
const { pathToFileURL } = await import("node:url");
let env;
try {
  const { loadRepoEnv } = await import(pathToFileURL(process.argv[1]).href);
  env = loadRepoEnv();
} catch (error) {
  console.error(`build: could not resolve the build's environment to check it for a relay traces token: ${error}`);
  process.exit(1);
}
const names = ["T3CODE_RELAY_CLIENT_OTLP_TRACES_TOKEN", "VITE_RELAY_OTLP_TRACES_TOKEN"];
const tokens = names.filter((name) => env[name]?.trim());
if (tokens.length > 0) {
  console.error(`build: ${tokens.join(" ")} set for this build: a fork build carries no relay traces token (FORK.md, "Telemetry off by default").`);
  process.exit(1);
}
JS
)"
mise exec "$node" -- node --input-type=module -e "$token_check" "$loader"
checked() {
  mise exec "$node" -- sh -c 'node --input-type=module -e "$1" "$2" || exit; shift 2; exec "$@"' \
    sh "$token_check" "$loader" "$@"
}
# A fresh clone has no vp yet (OPEN #19): pnpm at packageManager's version (its "+sha512…" suffix
# dropped) installs it, as vp i would; vp i below then finds them in place.
if [ ! -x node_modules/.bin/vp ]; then
  pm="$(jq -r .packageManager package.json)"
  [[ $pm == pnpm@* ]] || fail "package.json's packageManager is $pm, not pnpm."
  pnpm="${pm%%+*}"
  echo "No node_modules/.bin/vp: installing the dependencies with $pnpm."
  CI=true mise exec "$node" "$pnpm" -- pnpm install --frozen-lockfile
fi
# The dependencies of the commit being built (a checkout moved to a new fork/main has its old ones),
# before a build number is taken or release/ is touched, so a failure here leaves both. vp i is pnpm
# install: --frozen-lockfile refuses rather than rewrite pnpm-lock.yaml, and CI=true is how pnpm
# purges an outdated node_modules without asking, which with no terminal it would refuse.
CI=true mise exec "$node" -- node_modules/.bin/vp i --frozen-lockfile
if [ -n "$official" ]; then
  # Before a build number is taken: a fork change that upstream's app would lack, or a Nightly
  # released without a Mac app, ends the build here.
  mise exec "$node" -- node scripts/fork/desktop-closure.ts
  scripts/fork/official.sh fetch "$tag"
fi

# The build number is kept in the git common dir, so every worktree of this clone draws from one count,
# and taken under a lock, so two builds at once cannot share one. It is the last number plus one, or
# the UTC time as a number if that is larger: the clock alone repeats within a second and goes back
# when it is set back, and the time keeps a fresh clone above the builds before it (whose numbers
# were the time).
counter="$(git rev-parse --path-format=absolute --git-common-dir)/fork-build-number"
lock="$counter.lock"
mkdir "$lock" 2>/dev/null ||
  fail "$lock is held: another build is taking a number. If none is, remove it and run this again."
# Only now: a run that gave up above must not remove the lock another build holds.
trap 'rmdir "$lock" 2>/dev/null || true; on_exit' EXIT
last="$(cat "$counter" 2>/dev/null || echo 0)"
# A count with letters in it fails the arithmetic, which ends the script.
build=$((10#$last + 1))
floor="$(date -u +%Y%m%d%H%M%S)"
[ "$build" -ge "$((10#$floor))" ] || build=$((10#$floor))
printf '%s\n' "$build" >"$counter.new"
mv -f "$counter.new" "$counter"
rmdir "$lock"
trap on_exit EXIT
version="$version.$build"

# T3-Code-* are builds from before the Tundra rename (FORK.md, "Tundra branding").
old="$(ls release/Tundra-*-arm64.* release/T3-Code-*-arm64.* release/t3-*-darwin-arm64.tar.gz 2>/dev/null || true)"
if [ -n "$old" ]; then
  mkdir -p "$trash/t3-fork-release_$stamp"
  mv $old "$trash/t3-fork-release_$stamp/"
  echo "Moved the previous build to $trash/t3-fork-release_$stamp."
fi

if [ -n "$official" ]; then
# What the packager below does for the runtime (build-desktop-artifact.ts): the server with the web app
# in it, the web app's icons, and the resource monitor.
echo "Building $version for upstream's app, from $tag with $node."
APP_VERSION="$version" checked node_modules/.bin/vp run --filter t3 build
mise exec "$node" -- node scripts/apply-web-brand-assets.ts production apps/server/dist/client
mise exec "$node" -- cargo build --locked --release --manifest-path native/resource-monitor/Cargo.toml --target aarch64-apple-darwin
else
echo "Building Tundra $version from $tag with $node."
# No update feed: an inherited repository variable would give the fork an updater pointed at upstream.
# Nor a reused bundle (T3CODE_DESKTOP_SKIP_BUILD): it may predate the token check. Unset inside mise
# exec, as mise applies its [env] after anything outside it.
checked env -u GITHUB_REPOSITORY -u T3CODE_DESKTOP_UPDATE_REPOSITORY -u T3CODE_DESKTOP_SKIP_BUILD \
  T3CODE_DESKTOP_VERSION="$version" node_modules/.bin/vp run dist:desktop:dmg:arm64
fi

# The background service's runtime (FORK.md, "Background service"). APP_VERSION stamps the executable
# (apps/server/vite.config.ts), so `t3 --version` reports the app's version; that config also reads
# the build's environment, so build-exe is `checked`. The scripts spawn `vp`, which must be the repo's
# own: mise's shim has no version set.
echo "Building the t3 $version runtime archive."
runtime="t3-$version-darwin-arm64.tar.gz"
work="$(mktemp -d)"
mkdir -p "$work/monitor/darwin-arm64" "$work/out"
cp native/resource-monitor/target/aarch64-apple-darwin/release/t3-resource-monitor "$work/monitor/darwin-arm64/"
PATH="$repo/node_modules/.bin:$PATH" APP_VERSION="$version" checked node apps/server/scripts/cli.ts build-exe
PATH="$repo/node_modules/.bin:$PATH" mise exec "$node" -- node scripts/build-cli-archive.ts \
  --platform mac --arch arm64 --version "$version" --resource-monitor-dir "$work/monitor" --output-dir "$work/out"
# Unpacks it and runs --version, the service launcher and serve, as upstream's release does. Only an
# archive that passes reaches release/, where install.sh looks for it.
mise exec "$node" -- node scripts/smoke-cli-archive.ts --archive "$work/out/$runtime" --expect-version "$version"
mv "$work/out/$runtime" "release/$runtime"
echo "Built release/$runtime."
# The commit each version was built from, keyed by the version the installed app itself reports, so the
# upgrade workflow's installer role (FORK.md, "The daily upgrade workflow") can tell whether the Fork app
# is fork/main's head. Beside the build number, so every worktree adds to one list, and only for a build
# that finished. Ceiling: a build of a dirty tree is recorded as HEAD; the installer role builds only a
# clean checkout.
printf '%s %s\n' "$version" "$head" >>"$(dirname "$counter")/fork-builds"
# How long a Tundra build takes, for the one who goes back to it (official.sh, back).
[ -n "$official" ] || echo "$SECONDS" >"$(dirname "$counter")/fork-build-seconds"
