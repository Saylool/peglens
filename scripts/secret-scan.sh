#!/usr/bin/env bash
# Fails if a CoinGecko API key or a Solana secret key appears in the given paths.
# Usage: scripts/secret-scan.sh [path ...]   (default: repo root, plus dist/ if it exists)
# Output lists file:line only, never the matching text.
set -u
cd "$(dirname "$0")/.."
targets=("$@")
if [ ${#targets[@]} -eq 0 ]; then
  targets=(.)
  [ -d dist ] && targets+=(dist)
fi

# Skipped for every rule: dependencies, git data, lockfile, this script, local env files
# (.env is handled by the tracked-file check below; .env.example holds empty values only).
common=(--exclude-dir=node_modules --exclude-dir=.git --exclude=package-lock.json
        --exclude=secret-scan.sh --exclude=.env --exclude=.env.example)
# Skipped ONLY for the base58 rule: published data. Public tx signatures are 64-byte base58
# strings and would be false positives there; ekip/kaynak holds raw scraped pages with base64 images.
# Every other rule scans these folders too.
base58_extra=(--exclude-dir=data --exclude-dir=data-fixtures --exclude-dir=kaynak)

fail=0
scan() { # label, regex, extra grep args...
  local label="$1" re="$2" hits
  shift 2
  hits=$(grep -rHIEn "${common[@]}" "$@" -e "$re" "${targets[@]}" 2>/dev/null | cut -d: -f1,2 || true)
  if [ -n "$hits" ]; then
    echo "SECRET-SCAN FAIL: $label"
    echo "$hits"
    fail=1
  fi
}

# CoinGecko keys look like CG-<20+ chars> (Demo and Pro); body may contain - and _.
scan "CoinGecko key pattern" 'CG-[A-Za-z0-9_-]{20,}'
# Solana keypair JSON array form: 64 integers 0-255.
scan "keypair JSON array" '\[ *([0-9]{1,3} *, *){63}[0-9]{1,3} *\]'
# Assigned non-empty key values (plain token, quoted token, or a JSON array start).
scan "non-empty key assignment" '(COINGECKO_API_KEY|DEVNET_ATTESTER_KEY)[[:space:]]*[:=][[:space:]]*["'"'"']?([A-Za-z0-9_-]{16,}|\[[[:space:]]*([0-9]{1,3}[[:space:]]*,[[:space:]]*){10,})'
# Solana secret key as base58 string (64 bytes encode to 86-88 chars). Data dirs excluded here only.
scan "base58 64-byte secret" '(^|[^1-9A-HJ-NP-Za-km-z])[1-9A-HJ-NP-Za-km-z]{86,88}($|[^1-9A-HJ-NP-Za-km-z])' "${base58_extra[@]}"

# A tracked .env file would publish secrets.
if git rev-parse --git-dir >/dev/null 2>&1 && git ls-files --error-unmatch .env >/dev/null 2>&1; then
  echo "SECRET-SCAN FAIL: .env is tracked in git"
  fail=1
fi

[ "$fail" -eq 0 ] && echo "secret-scan: clean"
exit "$fail"
