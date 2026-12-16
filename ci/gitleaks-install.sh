#!/bin/sh
# Installs the gitleaks binary (MIT; not gitleaks-action, which needs a licence key for organisations)
# at a pinned version, checksum-verified (#234). Linux x64, for CI. Usage: sh ci/gitleaks-install.sh <dir>
# To upgrade: take the version and the linux_x64 line from the release's gitleaks_<v>_checksums.txt.
set -eu
VERSION=8.30.1
SHA256=551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb
dir=${1:-/tmp/gitleaks}
mkdir -p "$dir"
curl -sSfL -o "$dir/gitleaks.tar.gz" \
  "https://github.com/gitleaks/gitleaks/releases/download/v$VERSION/gitleaks_${VERSION}_linux_x64.tar.gz"
echo "$SHA256  $dir/gitleaks.tar.gz" | sha256sum -c -
tar -xzf "$dir/gitleaks.tar.gz" -C "$dir" gitleaks
"$dir/gitleaks" version
