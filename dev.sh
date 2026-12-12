#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"

export PATH="$HOME/go/bin:$PATH"
export PKG_CONFIG_PATH="$HOME/.local/share/mervcode/webkit-dev-root/usr/lib/x86_64-linux-gnu/pkgconfig:/usr/lib/x86_64-linux-gnu/pkgconfig"
export GOTOOLCHAIN=local

exec wails dev -tags webkit2_41 "$@"
