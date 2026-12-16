#!/bin/sh
# Installs the Trivy binary (Apache-2.0) at a pinned version, checksum-verified (#234), rather than
# trivy-action, so CI runs exactly the bytes reviewed here. Linux x64. Usage: sh ci/trivy-install.sh <dir>
# To upgrade: take the version and the Linux-64bit line from the release's trivy_<v>_checksums.txt.
set -eu
VERSION=0.77.0
SHA256=c9504e6ff8184b91e8e7266c84ad8538f76347f1e5488e07cb083855883cd9a6
dir=${1:-/tmp/trivy}
mkdir -p "$dir"
curl -sSfL -o "$dir/trivy.tar.gz" \
  "https://github.com/aquasecurity/trivy/releases/download/v$VERSION/trivy_${VERSION}_Linux-64bit.tar.gz"
echo "$SHA256  $dir/trivy.tar.gz" | sha256sum -c -
tar -xzf "$dir/trivy.tar.gz" -C "$dir" trivy
"$dir/trivy" --version
