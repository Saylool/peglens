// Verify a daily attestation: fetch the memo tx from devnet and compare with the recomputed file hash.
// Usage: npm run verify -- <YYYY-MM-DD>   (exit 0 MATCH, 1 MISMATCH = proof conflicts, 2 = cannot verify)
import { Connection } from '@solana/web3.js';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEVNET_URL, assertDevnetUrl, parseMemo, sha256Hex } from '../src/core/attest-core';
import type { AttestFile } from '../src/core/types';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PUBLISHED_DATA = 'https://raw.githubusercontent.com/Saylool/peglens/data/data/';
const PUBLISHED_ATTESTER = '6YjvA5REe2DBB6rkqcaEh59WXPoMJ4krpzT6YmvQpc5g';

export type VerifyStatus = 'match' | 'mismatch' | 'error';
export interface VerifyResult { status: VerifyStatus; detail: string }
type TxConn = Pick<Connection, 'getParsedTransaction'>;

async function readPublished(path: string): Promise<Uint8Array> {
  const response = await fetch(PUBLISHED_DATA + path, { signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

export async function verifyDate(date: string, root = ROOT, conn?: TxConn, published = false): Promise<VerifyResult> {
  const err = (detail: string): VerifyResult => ({ status: 'error', detail });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return err('date must be YYYY-MM-DD');
  const attPath = resolve(root, 'data/attest.json');
  if (!published && !existsSync(attPath)) return err('data/attest.json not found');
  let att;
  try {
    const json = published ? new TextDecoder().decode(await readPublished('attest.json')) : readFileSync(attPath, 'utf8');
    att = (JSON.parse(json) as AttestFile).items.find((i) => i.date === date);
  } catch { return err('data/attest.json is unreadable'); }
  if (!att) return err(`no attestation for ${date}`);

  const filePath = resolve(root, 'data/history', `${date}.json`);
  let localSha;
  try {
    localSha = sha256Hex(published ? await readPublished(`history/${date}.json`) : readFileSync(filePath));
  } catch { return err(`cannot read daily file for ${date}`); }

  const c = conn ?? new Connection(assertDevnetUrl(DEVNET_URL), 'confirmed');
  let tx;
  try { tx = await c.getParsedTransaction(att.signature, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 }); }
  catch { return err('devnet RPC request failed'); }
  if (!tx) return err('transaction not found on devnet');
  if (tx.meta?.err) return err('transaction failed on chain');
  if (published && !tx.transaction.message.accountKeys.some((key) => key.signer && key.pubkey.toBase58() === PUBLISHED_ATTESTER)) {
    return { status: 'mismatch', detail: 'public attester did not sign the memo transaction' };
  }
  let chainMemo: string | null = null;
  for (const ix of tx.transaction.message.instructions) {
    if ('parsed' in ix && ix.program === 'spl-memo' && typeof ix.parsed === 'string') chainMemo = ix.parsed;
  }
  if (!chainMemo) return { status: 'mismatch', detail: 'no memo instruction in transaction' };
  const parsed = parseMemo(chainMemo);
  if (!parsed) return { status: 'mismatch', detail: 'on-chain memo is not peglens:v1' };
  const ok = parsed.sha256 === localSha && parsed.date === date && att.sha256 === localSha;
  return { status: ok ? 'match' : 'mismatch', detail: `onchain=${parsed.sha256} local=${localSha} signature=${att.signature}` };
}

async function main() {
  const date = process.argv[2];
  const args = process.argv.slice(2);
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || args.slice(1).some((arg) => arg !== '--published')) {
    throw new Error('usage: npm run verify -- <YYYY-MM-DD> [--published]');
  }
  const r = await verifyDate(date, ROOT, undefined, args.includes('--published'));
  console.log(`${r.status === 'match' ? 'MATCH' : r.status === 'mismatch' ? 'MISMATCH' : 'CANNOT VERIFY'} ${r.detail}`);
  process.exit(r.status === 'match' ? 0 : r.status === 'mismatch' ? 1 : 2);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch((e) => { console.error(e instanceof Error ? e.message : 'verify failed'); process.exit(2); });
}
