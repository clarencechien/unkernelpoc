#!/bin/sh
# Rebuild the loopback file server using Zig 0.13.0, curl and GNU gzip.
set -eu
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
curl -fsSL https://raw.githubusercontent.com/emikulic/darkhttpd/v1.16/darkhttpd.c -o "$tmp/darkhttpd.c"
(cd "$tmp" && echo 'bb504fca2424d495e17e02fe3f6ba5d7308969e2ba88d21eba0064b228363e3d  darkhttpd.c' | sha256sum -c -)
zig cc -target aarch64-linux-musl -Os -s -static -o "$tmp/darkhttpd" "$tmp/darkhttpd.c"
gzip -9nc "$tmp/darkhttpd" > public/vendor/httpd.gz
