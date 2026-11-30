#!/usr/bin/env bash
set -euo pipefail

exec node "$(dirname -- "${BASH_SOURCE[0]}")/switch-os.mjs" linux "$@"
