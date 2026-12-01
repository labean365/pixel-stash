#!/usr/bin/env bash
# Build the release zip (LAB-642):
#   dist/pixel-stash-<version>.zip  ->  pixel-stash/{manifest.json, icons, src, vendor, INSTALL.txt, LICENSE}
# Only extension files go in. No .git, docs, Claude outputs or .DS_Store.
set -euo pipefail
cd "$(dirname "$0")/.."

version=$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' manifest.json | head -1)
[ -n "$version" ] || { echo "Couldn't read version from manifest.json" >&2; exit 1; }

# Refuse to package uncommitted changes, so every zip matches a commit.
if [ "${ALLOW_DIRTY:-0}" != 1 ] && [ -n "$(git status --porcelain -- manifest.json icons src vendor INSTALL.txt LICENSE)" ]; then
  echo "Uncommitted changes in extension files. Commit first (or ALLOW_DIRTY=1 for a test build)." >&2
  exit 1
fi

# The vendored Fabric.js must match the hash pinned in the README.
expected=$(grep -o '`[0-9a-f]\{64\}`' README.md | head -1 | tr -d '`')
actual=$( (shasum -a 256 vendor/fabric.min.js 2>/dev/null || sha256sum vendor/fabric.min.js) | cut -d' ' -f1)
[ "$expected" = "$actual" ] || { echo "vendor/fabric.min.js hash doesn't match README ($actual)" >&2; exit 1; }

out="dist/pixel-stash-$version.zip"
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
mkdir -p "$stage/pixel-stash" dist
cp -R manifest.json icons src vendor LICENSE "$stage/pixel-stash/"
sed "s/{{VERSION}}/$version/" INSTALL.txt > "$stage/pixel-stash/INSTALL.txt"
find "$stage" -name '.DS_Store' -delete

rm -f "$out"
(cd "$stage" && zip -qrX "$OLDPWD/$out" pixel-stash)

echo "Built $out"
echo "  files:  $(unzip -Z1 "$out" | grep -vc '/$')"
echo "  size:   $(du -h "$out" | cut -f1)"
echo "  sha256: $( (shasum -a 256 "$out" 2>/dev/null || sha256sum "$out") | cut -d' ' -f1)"
echo "  commit: $(git rev-parse --short HEAD)"
