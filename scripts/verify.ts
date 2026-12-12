// Verify a daily attestation: fetch the memo tx from devnet and compare with the recomputed file hash.
// Usage: npm run verify -- <YYYY-MM-DD> [--published] [--signature <signature>]
// Exit 0 MATCH, 1 MISMATCH = proof conflicts, 2 = cannot verify.
import { Connection } from '@solana/web3.js';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { DEVNET_URL, assertDevnetUrl, parseMemo, readChainMemo, sha256Hex } from '../src/core/attest-core';
import type { AttestFile } from '../src/core/types';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PUBLISHED_DATA = 'https://raw.githubusercontent.com/Saylool/peglens/data/data/';
const PUBLISHED_ATTESTER = '6YjvA5REe2DBB6rkqcaEh59WXPoMJ4krpzT6YmvQpc5g';

export type VerifyStatus = 'match' | 'mismatch' | 'error';
export interface VerifyResult { status: VerifyStatus; detail: string }
type TxConn = Pick<Connection, 'getParsedTransaction'>;
const err = (detail: string): VerifyResult => ({ status: 'error', detail });

async function readPublished(path: string): Promise<Uint8Array> {
  const response = await fetch(PUBLISHED_DATA + path, { signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

async function verifySignature(conn: TxConn, signature: string, date: string, localSha: string, published: boolean): Promise<VerifyResult> {
  let tx;
  try { tx = await conn.getParsedTransaction(signature, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 }); }
  catch { return err('devnet RPC request failed'); }
  if (!tx) return err('transaction not found on devnet');
  if (tx.meta?.err !== null) return err('transaction failed on chain or has no metadata');
  if (published && !tx.transaction.message.accountKeys.some((key) => key.signer && key.pubkey.toBase58() === PUBLISHED_ATTESTER)) {
    return { status: 'mismatch', detail: 'public attester did not sign the memo transaction' };
  }
  const chainMemo = readChainMemo(tx);
  if (!chainMemo) return { status: 'mismatch', detail: 'no memo instruction in transaction' };
  const parsed = parseMemo(chainMemo);
  if (!parsed) return { status: 'mismatch', detail: 'on-chain memo is not peglens:v1' };
  const ok = parsed.sha256 === localSha && parsed.date === date;
  return { status: ok ? 'match' : 'mismatch', detail: `onchain=${parsed.sha256} local=${localSha} signature=${signature}` };
}

export async function verifyDate(date: string, root = ROOT, conn?: TxConn, published = false, signature?: string): Promise<VerifyResult> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return err('date must be YYYY-MM-DD');
  const attPath = resolve(root, 'data/attest.json');
  if (!published && !existsSync(attPath)) return err('data/attest.json not found');
  let att;
  try {
    const json = published ? new TextDecoder().decode(await readPublished('attest.json')) : readFileSync(attPath, 'utf8');
    att = (JSON.parse(json) as AttestFile).items.find((i) => i.date === date);
  } catch { return err('data/attest.json is unreadable'); }
  if (!att) return err(`no attestation for ${date}`);
  const recorded = [att, ...(att.previous ?? [])].map((item) => item.signature);
  if (signature !== undefined && !recorded.includes(signature)) return err(`signature is not recorded for ${date}`);

  const filePath = resolve(root, 'data/history', `${date}.json`);
  let localSha;
  try {
    localSha = sha256Hex(published ? await readPublished(`history/${date}.json`) : readFileSync(filePath));
  } catch { return err(`cannot read daily file for ${date}`); }
  if (att.sha256 !== localSha) return { status: 'mismatch', detail: `index=${att.sha256} local=${localSha}` };

  const c = conn ?? new Connection(assertDevnetUrl(DEVNET_URL), 'confirmed');
  let failure: VerifyResult | undefined;
  for (const candidate of signature === undefined ? recorded : [signature]) {
    const result = await verifySignature(c, candidate, date, localSha, published);
    if (result.status === 'match') return result;
    if (!failure || (failure.status === 'error' && result.status === 'mismatch')) failure = result;
  }
  return failure ?? err(`no transaction signatures for ${date}`);
}

async function main() {
  const { positionals: [date, ...extra], values } = parseArgs({
    allowPositionals: true,
    options: { published: { type: 'boolean' }, signature: { type: 'string' } },
  });
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || extra.length) {
    throw new Error('usage: npm run verify -- <YYYY-MM-DD> [--published] [--signature <signature>]');
  }
  const r = await verifyDate(date, ROOT, undefined, values.published, values.signature);
  console.log(`${r.status === 'match' ? 'MATCH' : r.status === 'mismatch' ? 'MISMATCH' : 'CANNOT VERIFY'} ${r.detail}`);
  process.exit(r.status === 'match' ? 0 : r.status === 'mismatch' ? 1 : 2);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch((e) => { console.error(e instanceof Error ? e.message : 'verify failed'); process.exit(2); });
}
