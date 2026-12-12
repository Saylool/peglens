#!/usr/bin/env bash
# Fails if a CoinGecko API key or a Solana secret key appears in the repo or in dist/.
# Usage: scripts/secret-scan.sh [path ...]   (default: repo root and dist/)
set -u
cd "$(dirname "$0")/.."
targets=("$@")
if [ ${#targets[@]} -eq 0 ]; then
  targets=(.)
  [ -d dist ] && targets+=(dist)
fi

# Skipped: dependencies, git data, lockfile, build cache, research notes, and published data
# (public tx signatures are 64-byte base58 strings and would be false positives).
excludes=(--exclude-dir=node_modules --exclude-dir=.git --exclude-dir=ekip --exclude-dir=data
          --exclude-dir=data-fixtures --exclude=package-lock.json --exclude=secret-scan.sh
          --exclude=.env --exclude=.env.example)

fail=0
scan() { # label, regex
  local hits
  hits=$(grep -rIEn "${excludes[@]}" -e "$2" "${targets[@]}" 2>/dev/null | cut -c1-120 || true)
  if [ -n "$hits" ]; then
    echo "SECRET-SCAN FAIL: $1"
    # print only file:line, never the matching text
    echo "$hits" | cut -d: -f1,2
    fail=1
  fi
}

# CoinGecko keys look like CG-<20+ alphanumerics> (Demo and Pro).
scan "CoinGecko key pattern" 'CG-[A-Za-z0-9]{20,}'
# Solana secret key as base58 string (64 bytes encode to 86-88 chars).
scan "base58 64-byte secret" '(^|[^1-9A-HJ-NP-Za-km-z])[1-9A-HJ-NP-Za-km-z]{86,88}($|[^1-9A-HJ-NP-Za-km-z])'
# Solana keypair JSON array form: 64 integers 0-255.
scan "keypair JSON array" '\[ *([0-9]{1,3} *, *){63}[0-9]{1,3} *\]'
# Assigned non-empty env values.
scan "non-empty key assignment" '(COINGECKO_API_KEY|DEVNET_ATTESTER_KEY)[[:space:]]*[:=][[:space:]]*["'"'"']?[A-Za-z0-9]{16,}'

[ "$fail" -eq 0 ] && echo "secret-scan: clean"
exit "$fail"
