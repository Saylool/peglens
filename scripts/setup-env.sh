#!/usr/bin/env bash
# One-time local setup: asks for the CoinGecko key without echoing it, writes .env (0600),
# then creates the devnet attester key and prints only its PUBLIC address.
set -euo pipefail
cd "$(dirname "$0")/.."
read -rsp "CoinGecko API key (hidden): " CGKEY; echo
read -rp "Key type: analyst (from the hackathon email) or demo? [analyst/demo]: " PLAN
case "$PLAN" in demo) PLAN=demo ;; *) PLAN=pro ;; esac
umask 077
touch .env
grep -v -E '^(COINGECKO_API_KEY|CG_PLAN)=' .env > .env.tmp || true
printf 'COINGECKO_API_KEY=%s\nCG_PLAN=%s\n' "$CGKEY" "$PLAN" >> .env.tmp
mv .env.tmp .env && chmod 600 .env
unset CGKEY
echo "Saved CoinGecko key to .env (plan: $PLAN)."
npm run --silent attest -- --new-key
echo "Done. Send ~1 devnet SOL to the public address above at https://faucet.solana.com"
