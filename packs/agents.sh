#!/bin/sh
# Install the pinned ARM64 release in the current user's persistent home.
set -eu
die() { printf '%s\n' "$*" >&2; exit 1; }
tool=${1:-}
[ "$(uname -m)" = aarch64 ] || die '需要 aarch64 Linux。'
libc=glibc
[ ! -e /lib/ld-musl-aarch64.so.1 ] || libc=musl

case "$tool" in
  claude)
    version=2.1.332
    package=claude-code-linux-arm64
    checksum=171a15f1192f411094f606a6602d11617e20d69984733ded2a79e85d9f5cc236
    if [ "$libc" = musl ]; then
      package="$package-musl"
      checksum=dfab66c0dd4e017e9edf69aa2a84aadcb21fc22df9af2b1c802caa7ec5e7222a
    fi
    url="https://registry.npmjs.org/@anthropic-ai/$package/-/$package-$version.tgz"
    member=package/claude ;;
  codex)
    version=0.172.0
    url="https://registry.npmjs.org/@openai/codex/-/codex-$version-linux-arm64.tgz"
    checksum=426f39a5b6200ae6706a137a141912c8ebbdbdfc62021999d681c1fd39928a2a
    member=package/vendor/aarch64-unknown-linux-musl ;;
  agy)
    version=1.5.18
    url="https://github.com/google-antigravity/antigravity-cli/releases/download/$version/agy_cli_linux_arm64.tar.gz"
    checksum=97799abac91ba0b29b77598b62f903b866461da17680263a182fef2cb796ab0d
    member=antigravity ;;
  opencode)
    version=2.4.2
    package=cli-linux-arm64
    checksum=d0847f587adca7339c69e22631c50edd6e4f97dee99cec8596e1ec810b98ae95
    private_lib=/opt/unlinux-devtools/v1/lib
    if [ "$libc" = musl ]; then
      package="$package-musl"
      checksum=29d025968406405f2560e701d934336d92b8ceaf5edea874d0a4faeb4ef95a08
    fi
    url="https://registry.npmjs.org/@opencode/$package/-/$package-$version.tgz"
    member=package/bin/opencode ;;
  *) die '用法：sh agents.sh claude|codex|agy|opencode' ;;
esac

if [ "${2:-}" = --url ]; then printf '%s\n' "$url"; exit 0; fi
if [ "$tool" = opencode ] && [ "$libc" = musl ]; then
  [ -e "$private_lib/libstdc++.so.6" ] || [ -e /usr/lib/libstdc++.so.6 ] ||
    die '請先安裝 Node.js 工具包，或在終端機執行 sudo apk add libstdc++。'
fi
base="$HOME/.local/share/unlinux-agents"
bin="$HOME/.local/bin"
target="$base/$tool-$version-$libc"
mkdir -p "$base" "$bin"
exec 9>"$base/$tool.lock"
flock 9
if [ -L "$bin/$tool" ] || [ -e "$bin/$tool" ]; then
  [ "$(readlink "$bin/$tool" || :)" = "$target/start" ] ||
    die "$bin/$tool 已存在。請先在終端機檢查該執行檔。"
fi
if [ ! -x "$target/start" ]; then
  # A prior SIGKILL can leave this staging directory; the lock is released by
  # the kernel and no installation is made visible until the final rename.
  stage="$base/.stage-$tool"
  rm -rf "$stage"
  mkdir -p "$stage/ready"
  trap 'rm -rf "$stage"' EXIT
  trap 'exit 130' INT HUP TERM
  if [ "$tool" = agy ] && [ "$libc" = musl ]; then
    helper=/tmp/unlinux-agy-glibc.tar.gz
    [ -r "$helper" ] || die '請使用網頁的 Antigravity 安裝按鈕載入 glibc。'
    printf '%s  %s\n' 3b692310cd567810464edc8b58696e5eb678f173e5eb8d6c17014c81079daaf0 "$helper" | sha256sum -c -
    mkdir "$stage/ready/glibc"
    tar -xzf "$helper" -C "$stage/ready/glibc"
  fi
  printf '%s %s · %s\n' "$tool" "$version" "$url"
  archive="$stage/release.tgz"
  if [ -n "${2:-}" ]; then
    [ -f "$2" ] || die '找不到匯入的發行檔。'
    archive=$2
  elif command -v curl >/dev/null; then
    curl --fail --location --retry 2 --connect-timeout 30 --output "$archive" "$url"
  else
    wget -T 60 -O "$archive" "$url"
  fi
  printf '%s  %s\n' "$checksum" "$archive" | sha256sum -c -
  if [ "$tool" = codex ]; then
    # npm omits directory entries. BusyBox tar needs the complete package
    # to preserve the vendor tree, including Codex's helper programs.
    tar -xzf "$archive" -C "$stage"
  else
    tar -xzf "$archive" -C "$stage" "$member"
  fi
  case "$tool" in
    opencode)
      if [ "$libc" = musl ] && [ -e "$private_lib/libstdc++.so.6" ]; then
        # Bun re-execs its own executable to start the local OpenCode server.
        # Keep the executable's identity and expose only the two C++ libraries.
        mkdir "$stage/ready/lib"
        ln -s "$private_lib/libstdc++.so.6" "$stage/ready/lib/libstdc++.so.6"
        ln -s "$private_lib/libgcc_s.so.1" "$stage/ready/lib/libgcc_s.so.1"
        mv "$stage/$member" "$stage/ready/opencode"
        cat > "$stage/ready/start" <<'LAUNCH'
#!/bin/sh
release=$(dirname "$(readlink -f "$0")")
export LD_LIBRARY_PATH="$release/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
[ "$#" -gt 0 ] || set -- --standalone
exec "$release/opencode" "$@"
LAUNCH
      else
        mv "$stage/$member" "$stage/ready/start"
      fi ;;
    codex)
      mv "$stage/$member" "$stage/ready/vendor"
      cat > "$stage/ready/start" <<'LAUNCH'
#!/bin/sh
release=$(dirname "$(readlink -f "$0")")/vendor
export PATH="$release/codex-path:$PATH"
[ "$#" -gt 0 ] || set -- --no-daemon
exec "$release/bin/codex" "$@"
LAUNCH
      ;;
    agy)
      mv "$stage/$member" "$stage/ready/antigravity"
      if [ "$libc" = musl ]; then
        cat > "$stage/ready/start" <<'LAUNCH'
#!/bin/sh
export AGY_CLI_DISABLE_AUTO_UPDATE=true
release=$(dirname "$(readlink -f "$0")")
exec "$release/glibc/ld-linux-aarch64.so.1" --library-path "$release/glibc" "$release/antigravity" "$@"
LAUNCH
      else
        cat > "$stage/ready/start" <<'LAUNCH'
#!/bin/sh
export AGY_CLI_DISABLE_AUTO_UPDATE=true
release=$(dirname "$(readlink -f "$0")")
exec "$release/antigravity" "$@"
LAUNCH
      fi ;;
    *) mv "$stage/$member" "$stage/ready/start" ;;
  esac
  chmod 755 "$stage/ready/start"
  mv "$stage/ready" "$target"
fi
[ -L "$bin/$tool" ] || ln -s "$target/start" "$bin/$tool"
printf '%s %s · %s\n' "$tool" "$version" "$bin/$tool"
