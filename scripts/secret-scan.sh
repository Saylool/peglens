#!/usr/bin/env bash
# Fails if a CoinGecko API key or a Solana secret key appears in the scanned files.
# Usage: scripts/secret-scan.sh [path ...]
#   no args : every git-tracked file, plus dist/ if it exists (untracked local files are not scanned)
#   path ... : every file under the given paths (used for data/ before commit and dist/ before deploy)
# Output lists file:line only, never the matching text.
set -u
cd "$(dirname "$0")/.."
targets=("$@")
if [ ${#targets[@]} -eq 0 ]; then
  targets=(@tracked)
  [ -d dist ] && targets+=(dist)
fi

# Build the NUL-separated file list once.
list=$(mktemp); trap 'rm -f "$list"' EXIT
for t in "${targets[@]}"; do
  if [ "$t" = "@tracked" ]; then
    if git rev-parse --git-dir >/dev/null 2>&1; then
      git ls-files -z --cached --exclude-standard | tr '\0' '\n' | while IFS= read -r f; do [ -f "$f" ] && printf '%s\0' "$f"; done >> "$list"
    else
      find . -type f -not -path './node_modules/*' -not -path './.git/*' -print0 >> "$list"
    fi
  elif [ -d "$t" ]; then
    find "$t" -type f -print0 >> "$list"
  elif [ -f "$t" ]; then
    printf '%s\0' "$t" >> "$list"
  fi
done

# Skipped for every rule: dependencies, git data, lockfile, this script, env files
# (.env is handled by the tracked-file check below; .env.example holds empty values only).
common_skip='(^|/)(node_modules|\.git)/|(^|/)package-lock\.json$|(^|/)secret-scan\.sh$|(^|/)\.env(\.example)?$'
# Skipped ONLY for the base58 rule: published data. Public tx signatures are 64-byte base58
# strings and would be false positives there; ekip/kaynak holds raw scraped pages with base64 images.
# Every other rule scans these paths too.
base58_skip='(^|/)(data|data-fixtures|kaynak)/'

fail=0
exclude_public_memos() {
  # Exact public devnet transaction URLs recorded in the published attestation index.
  # A different signature, or the same value outside its Explorer URL, still gets scanned.
  if ! perl -MDigest::SHA -e 1 >/dev/null 2>&1; then cat; return; fi
  perl -MDigest::SHA=sha256_hex -pe '
    s{https://explorer\.solana\.com/tx/[1-9A-HJ-NP-Za-km-z]{86,88}\?cluster=devnet}{
      my $url = $&;
      my $hash = sha256_hex($url);
      $hash eq "143004bcd9400f05240da910d66cf5bc572d577491b64ce57c48c5b9c3652350"
      || $hash eq "1fea81abd79ef2708c41a469943b3c46de67cb1829b228cab5f9a52a285e0768"
      || $hash eq "a7e7e3ff07826591e85cc1fe2cc6a1187ce41b20a5c631e4b0fa4de37c845e11"
        ? " <public devnet memo> " : $url
    }ge'
}

scan() { # label, regex, optional extra path-skip regex
  local label="$1" re="$2" skip="${3:-}" hits
  hits=$(tr '\0' '\n' < "$list" | grep -vE "$common_skip" | { if [ -n "$skip" ]; then grep -vE "$skip"; else cat; fi; } \
    | tr '\n' '\0' | xargs -0 -r grep -HIEn -e "$re" -- 2>/dev/null \
    | { if [ "$label" = "base58 64-byte secret" ]; then
          exclude_public_memos | grep -E -e "$re"
        else cat; fi; } \
    | cut -d: -f1,2 || true)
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
# Assigned non-empty key values (plain token, quoted token, or a JSON array of 10+ integers).
scan "non-empty key assignment" '(COINGECKO_API_KEY|DEVNET_ATTESTER_KEY)[[:space:]]*[:=][[:space:]]*["'"'"']?([A-Za-z0-9_-]{16,}|\[[[:space:]]*([0-9]{1,3}[[:space:]]*,[[:space:]]*){10,})'
# Solana secret key as base58 string (64 bytes encode to 86-88 chars). Data paths skipped here only.
scan "base58 64-byte secret" '(^|[^1-9A-HJ-NP-Za-km-z])[1-9A-HJ-NP-Za-km-z]{86,88}($|[^1-9A-HJ-NP-Za-km-z])' "$base58_skip"

# A tracked .env file would publish secrets.
if git rev-parse --git-dir >/dev/null 2>&1 && git ls-files --error-unmatch .env >/dev/null 2>&1; then
  echo "SECRET-SCAN FAIL: .env is tracked in git"
  fail=1
fi

[ "$fail" -eq 0 ] && echo "secret-scan: clean"
exit "$fail"
