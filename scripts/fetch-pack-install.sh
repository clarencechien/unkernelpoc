#!/bin/sh
set -eu
packdir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
if [ "$(id -u)" != 0 ]; then
    exec sudo -n sh "$packdir/install.sh"
fi
prefix=/opt/unlinux-devtools/v1
mkdir -p /opt/unlinux-devtools /usr/local/bin
if [ ! -d "$prefix" ]; then
    stage=$(mktemp -d /opt/unlinux-devtools/install.XXXXXX)
    trap 'rm -rf "$stage"' EXIT
    cp -R "$packdir/tools/." "$stage"
    chmod 755 "$stage"
    "$stage/usr/bin/gh" --version >/dev/null
    # Same filesystem: another installer can win the race safely.
    mv -T "$stage" "$prefix" || test -d "$prefix"
fi
chmod 755 "$prefix"
for cmd in node npm npx git gh; do
    link=/usr/local/bin/$cmd
    if [ -e "$link" ] || [ -L "$link" ]; then
        [ "$(readlink "$link")" = "$prefix/bin/$cmd" ] || { echo "$link already exists. Resolve this path before retrying." >&2; exit 1; }
    else
        ln -s "$prefix/bin/$cmd" "$link"
    fi
done
sync
