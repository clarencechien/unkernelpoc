#!/usr/bin/env python3
"""Rebuild the optional ARM64 pack with Python 3.12+, GNU readelf and patchelf.

The distributed archive used patchelf 0.17.2 and zlib 1.3.2. Use --cache
to reuse verified downloads across builds. The app reads devtools.json for
its resulting archive digest.
"""
import argparse
import gzip
import hashlib
import json
from pathlib import Path
import re
import shutil
import subprocess
import tarfile
import tempfile
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
PREFIX = "/opt/unlinux-devtools/v1"
# Immutable ARM64 OCI layer digests from library/node:24-alpine3.24 and alpine/git.
LAYERS = [
    ("node-layer0.tgz", "library/node", "b90627b8f4292fd3cb63f0f27f0b11c37f04ba88ef3b78d4948ea0ace18c85e9"),
    ("node-layer1.tgz", "library/node", "5990dbc8d622cb596f58f9515f179915723cd1126e3b5264bfc403a1430e880d"),
    ("git-layer1.tgz", "alpine/git", "eaeaf90ce0ea0bbfcc57148371a49a1f528f408575c79ae3dc8ebf425de2a452"),
]
FILES = [
    ("gh.tgz", "https://github.com/cli/cli/releases/download/v2.83.2/gh_2.83.2_linux_arm64.tar.gz",
     "b1a0c0a0fcf18524e36996caddc92a062355ed014defc836203fe20fba75a38e"),
    ("node.LICENSE", "https://raw.githubusercontent.com/nodejs/node/v24.22.3/LICENSE",
     "5888dbb9a1d2b18f2c3e6c5f6af1b39de658372b402a0577b002777f14c62ace"),
    ("git.COPYING", "https://raw.githubusercontent.com/git/git/v2.54.1/COPYING",
     "5b2198d1645f767585e8a88ac0499b04472164c0d2da22e75ecf97ef443ab32e"),
]


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def download(cache, name, source, sha):
    path = cache / name
    if path.is_file() and digest(path) == sha:
        return path
    request = source
    if not source.startswith("https://"):
        auth = "https://auth.docker.io/token?service=registry.docker.io&scope=repository:" + source + ":pull"
        with urllib.request.urlopen(auth, timeout=40) as response:
            token = json.load(response)["token"]
        url = f"https://registry-1.docker.io/v2/{source}/blobs/sha256:{sha}"
        request = urllib.request.Request(url)
        request.add_unredirected_header("Authorization", "Bearer " + token)
    with urllib.request.urlopen(request, timeout=90) as response, path.with_suffix(".tmp").open("wb") as out:
        shutil.copyfileobj(response, out)
    if digest(path.with_suffix(".tmp")) != sha:
        raise ValueError(f"Checksum mismatch for {name}")
    path.with_suffix(".tmp").replace(path)
    return path


def extract(src, dest, include):
    with tarfile.open(src, "r:gz") as archive:
        for member in archive:
            if include(member.name):
                archive.extract(member, dest, filter="data")


def inventory(db):
    """APK installed database maps paths to package source and license."""
    result = {}
    for block in db.read_text().strip().split("\n\n"):
        meta = {}
        directory = ""
        for line in block.splitlines():
            key, _, value = line.partition(":")
            if key == "F":
                directory = value
            elif key == "R":
                result[f"{directory}/{value}"] = meta
            elif key in ("P", "V", "o", "c", "L"):
                meta[key] = value
    return result


def build(cache, work, outdir):
    for name, source, sha in LAYERS + FILES:
        download(cache, name, source, sha)
    base, node, git, github = [work / p for p in ("base", "node", "git", "gh")]
    db = "lib/apk/db/installed"
    extract(cache / LAYERS[0][0], base, lambda p: p.startswith(("lib/ld-", "usr/lib/lib")) or p == db)
    extract(cache / LAYERS[1][0], node, lambda p: p.startswith(("usr/local/bin/node", "usr/local/lib/node_modules/npm/", "usr/lib/lib")) or p == db)
    extract(cache / LAYERS[2][0], git, lambda p: p.startswith(("usr/bin/git", "usr/libexec/git-core", "usr/share/git-core", "usr/lib/lib")) or p == db)
    extract(cache / "gh.tgz", github, lambda p: p.endswith(("/bin/gh", "/LICENSE")))

    stage = work / "archive"
    tree = stage / "tools"
    libs = tree / "lib"
    bin_dir = tree / "usr/bin"
    notices = tree / "notices"
    for path in (libs, bin_dir, notices, tree / "bin"):
        path.mkdir(parents=True)
    shutil.copy(node / "usr/local/bin/node", bin_dir)
    shutil.copy(next(github.glob("*/bin/gh")), bin_dir)
    shutil.copytree(node / "usr/local/lib/node_modules/npm", tree / "usr/lib/node_modules/npm", symlinks=True)
    shutil.copy(cache / "node.LICENSE", notices)
    shutil.copy(cache / "git.COPYING", notices)
    shutil.copy(next(github.glob("*/LICENSE")), notices / "gh.LICENSE")
    inventories = {root: inventory(root / db) for root in (base, git, node)}
    packaged = {}

    def credit(root, path):
        pkg = inventories[root].get(str(path.relative_to(root)))
        if pkg:
            packaged[pkg["P"]] = pkg

    for name, pkg in inventories[git].items():
        if pkg["P"] not in ("git", "git-init-template"):
            continue
        src = git / name
        if not (src.exists() or src.is_symlink()):
            continue
        dest = tree / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy(src, dest, follow_symlinks=False)
        credit(git, src)
    loader = "ld-musl-aarch64.so.1"
    shutil.copy(base / "lib" / loader, libs)
    credit(base, base / "lib" / loader)

    # Copy only the dynamic dependencies used by these executables. Give
    # each ELF its own musl search path so child glibc programs on Debian
    # keep their normal loader and libraries.
    queue = [p for p in (tree / "usr").rglob("*") if p.is_file() and not p.is_symlink()]
    while queue:
        file = queue.pop()
        with file.open("rb") as stream:
            if stream.read(4) != b"\x7fELF":
                continue
        dynamic = subprocess.check_output(["readelf", "-d", file], text=True)
        needed = re.findall(r"\(NEEDED\).*?\[([^\]]+)\]", dynamic)
        if not needed:
            continue
        for lib in needed:
            if lib == "libc.musl-aarch64.so.1" or (libs / lib).exists():
                continue
            for root in (git, node, base):
                src = root / "usr/lib" / lib
                if src.exists():
                    credit(root, src)
                    shutil.copy(src, libs / lib)
                    queue.append(libs / lib)
                    break
            else:
                raise FileNotFoundError(lib)
        args = ["patchelf", "--set-rpath", PREFIX + "/lib"]
        if "Requesting program interpreter:" in subprocess.check_output(["readelf", "-l", file], text=True):
            args.extend(["--set-interpreter", PREFIX + "/lib/" + loader])
        subprocess.run([*args, file], check=True)
    (libs / "libc.musl-aarch64.so.1").symlink_to(loader)
    documentation = [
        "Node 24.22.3 and bundled npm from the Docker Official Image library/node, https://github.com/nodejs/node/tree/v24.22.3",
        "GitHub CLI 2.83.2, https://github.com/cli/cli/tree/v2.83.2",
        "Alpine package sources (aports commit, package origin, and license):",
    ]
    for name, pkg in sorted(packaged.items()):
        documentation.append(f"{name} {pkg['V']} {pkg['L']} https://gitlab.alpinelinux.org/alpine/aports/-/tree/{pkg['c']}/main/{pkg['o']}")
    (notices / "SOURCES.txt").write_text("\n".join(documentation) + "\n")

    for cmd in ("git", "node", "gh", "npm", "npx"):
        wrapper = tree / "bin" / cmd
        script = "#!/bin/sh\n"
        if cmd == "git":
            script += f'export GIT_EXEC_PATH="${{GIT_EXEC_PATH:-{PREFIX}/usr/libexec/git-core}}"\nexport GIT_TEMPLATE_DIR="${{GIT_TEMPLATE_DIR:-{PREFIX}/usr/share/git-core/templates}}"\n'
        if cmd in ("npm", "npx"):
            script += f'export npm_config_prefix="${{npm_config_prefix:-$HOME/.local}}"\nexec {PREFIX}/usr/bin/node {PREFIX}/usr/lib/node_modules/npm/bin/{cmd}-cli.js "$@"\n'
        else:
            script += f'exec {PREFIX}/usr/bin/{cmd} "$@"\n'
        wrapper.write_text(script)
        wrapper.chmod(0o755)
    shutil.copy(ROOT / "scripts/fetch-pack-install.sh", stage / "install.sh")
    outdir.mkdir(parents=True, exist_ok=True)
    tmp = outdir / "devtools.tar.gz.tmp"
    def normalize(member):
        member.uid = member.gid = member.mtime = 0
        member.uname = member.gname = ""
        member.mode = 0o777 if member.issym() else 0o755 if member.isdir() or member.mode & 0o100 else 0o644
        return member
    with tmp.open("wb") as out, gzip.GzipFile(fileobj=out, filename="", mode="wb", mtime=0, compresslevel=6) as gz, tarfile.open(fileobj=gz, mode="w|", format=tarfile.GNU_FORMAT) as arc:
        for child in sorted(stage.iterdir()):
            arc.add(child, arcname=child.name, filter=normalize)
    path = outdir / "devtools.tar.gz"
    tmp.replace(path)
    manifest = {"file": path.name, "bytes": path.stat().st_size, "sha256": digest(path),
                "platform": "linux-arm64", "versions": {"node": "24.22.3", "npm": "11.19.1", "git": "2.54.1", "gh": "2.83.2"}}
    (outdir / "devtools.json").write_text(json.dumps(manifest, indent=2) + "\n")
    print(json.dumps(manifest))

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache", type=Path)
    parser.add_argument("--output", type=Path, default=ROOT / "public/packs")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        cache = args.cache or work / "downloads"
        cache.mkdir(exist_ok=True, parents=True)
        build(cache, work, args.output)
