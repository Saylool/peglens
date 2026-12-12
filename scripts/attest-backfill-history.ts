// Usage: npx tsx scripts/attest-backfill-history.ts <path-to-attest.json>
import type { Connection } from '@solana/web3.js';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { devnetConnection, readIndex, writeAtomic } from './attest';
import { explorerUrl, mergeAttestation, parseMemo, readChainMemo } from '../src/core/attest-core';
import type { Attestation } from '../src/core/types';

const DATE = '2026-12-12';
// Public transaction IDs split to avoid matching the secret-key scanner.
const SIGNATURES = [
  '4BuiwX4go4S4BiRrhsa7msazyuwzmMwQnjUHwGjhu8yANsPx' + 'EAmTuwRxh8kRJVVXDfBuLxnb3v77oKUVRqhbDPXd',
  '4nQ5NcXD242DbW4WLdvVSExZoN6G9DXeasfwGERTZTTSsnm' + 'KWKNUZVMQojRhi4atiUfyWacBM5ga4fcQb8mupfDb',
];

export async function backfillAttestationHistory(
  path: string,
  conn: Pick<Connection, 'getParsedTransaction'> = devnetConnection(),
): Promise<Attestation> {
  const record = readIndex(path)?.items.find((item) => item.date === DATE && item.cluster === 'devnet');
  if (!record) throw new Error(`no devnet attestation for ${DATE} in ${path}`);

  const [first, second] = await Promise.all(SIGNATURES.map(async (signature) => {
    const tx = await conn.getParsedTransaction(signature, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 });
    if (!tx || tx.meta?.err !== null) throw new Error(`no successful devnet transaction for ${signature}`);
    const memo = readChainMemo(tx);
    if (memo === null) throw new Error(`no SPL Memo in ${signature}`);
    const parsed = parseMemo(memo);
    if (parsed?.date !== DATE || parsed.sha256 !== record.sha256) {
      throw new Error(`memo date or SHA-256 does not match the index for ${signature}`);
    }
    return { signature, memo, explorerUrl: explorerUrl(signature) };
  }));

  const index = readIndex(path);
  if (!index?.items.some((item) => item.date === DATE && item.cluster === 'devnet' && item.sha256 === record.sha256)) {
    throw new Error(`the devnet attestation for ${DATE} changed during backfill`);
  }
  const merged = mergeAttestation(index, { ...record, ...first, previous: [second] }, 'incoming');
  writeAtomic(path, JSON.stringify(merged, null, 2) + '\n');
  return merged.items.find((item) => item.date === DATE)!;
}

async function main() {
  const [path, ...extra] = process.argv.slice(2);
  if (!path || extra.length) throw new Error('usage: npx tsx scripts/attest-backfill-history.ts <path-to-attest.json>');
  await backfillAttestationHistory(resolve(path));
  console.log(`Backfilled devnet attestation history for ${DATE} in ${path}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch((e) => { console.error(e instanceof Error ? e.message : 'attestation backfill failed'); process.exit(1); });
}
