// Pure helpers for the PegLens devnet memo attestation (no network, no env access).
import { createHash } from 'node:crypto';
import { Keypair, PublicKey, Transaction, TransactionInstruction, type ParsedTransactionWithMeta } from '@solana/web3.js';
import type { Attestation, AttestFile, TokenSnapshot } from './types';
import { rankLstQuotes } from './compute';

export const MEMO_PROGRAM_ID = new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');
export const MEMO_MAX_BYTES = 566;
export const DEVNET_URL = 'https://api.devnet.solana.com';
export const MEMO_PREFIX = 'peglens:v1';

export function sha256Hex(data: Uint8Array | string): string {
  return createHash('sha256').update(data).digest('hex');
}

/** Refuse anything that is not the public devnet endpoint (no mainnet, no custom hosts). */
export function assertDevnetUrl(url: string): string {
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    throw new Error(`refusing non-URL cluster endpoint: ${url}`);
  }
  const protocol = new URL(url).protocol;
  if (protocol !== 'https:' || host !== 'api.devnet.solana.com') {
    throw new Error(`refusing cluster endpoint ${protocol}//${host}: only https://api.devnet.solana.com is allowed`);
  }
  return url;
}

/** Optional memo preview from ranked SOL pool quotes. The daily file hash is the proof. */
export function topDiscounts(fileJson: unknown, n = 3): string {
  const tokens = (fileJson as { tokens?: unknown })?.tokens;
  if (!Array.isArray(tokens)) return 'none';
  const { ranked } = rankLstQuotes(tokens.filter((token): token is TokenSnapshot =>
    token && token.kind === 'lst' && typeof token.symbol === 'string' && Array.isArray(token.topVenues)));
  const rows = ranked.sort((a, b) => Math.abs(b.discountPct) - Math.abs(a.discountPct))
    .slice(0, n);
  if (rows.length === 0) return 'none';
  return rows.map((r) => `${r.symbol.replace(/[^A-Za-z0-9]/g, '')}=${Number(r.discountPct.toFixed(2))}`).join(',');
}

export function buildMemo(date: string, sha256: string, top3: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`bad date: ${date}`);
  if (!/^[0-9a-f]{64}$/.test(sha256)) throw new Error('bad sha256');
  if (/[\r\n:]/.test(top3)) throw new Error('top3 must not contain colon or newline');
  const memo = `${MEMO_PREFIX}:${date}:${sha256}:${top3}`;
  if (Buffer.byteLength(memo, 'utf8') > MEMO_MAX_BYTES) throw new Error('memo exceeds 566 bytes');
  return memo;
}

export function parseMemo(memo: string): { date: string; sha256: string; top3: string } | null {
  const m = /^peglens:v1:(\d{4}-\d{2}-\d{2}):([0-9a-f]{64}):(.*)$/.exec(memo);
  return m ? { date: m[1], sha256: m[2], top3: m[3] } : null;
}

export function readChainMemo(tx: ParsedTransactionWithMeta): string | null {
  for (const ix of tx.transaction.message.instructions) {
    if ('parsed' in ix && ix.programId.equals(MEMO_PROGRAM_ID) && typeof ix.parsed === 'string') return ix.parsed;
  }
  return null;
}

export function buildMemoTx(payer: PublicKey, memo: string): Transaction {
  if (Buffer.byteLength(memo, 'utf8') > MEMO_MAX_BYTES) throw new Error('memo exceeds 566 bytes');
  return new Transaction().add(
    new TransactionInstruction({
      keys: [{ pubkey: payer, isSigner: true, isWritable: false }],
      programId: MEMO_PROGRAM_ID,
      data: Buffer.from(memo, 'utf8'),
    }),
  );
}

export function explorerUrl(signature: string): string {
  return `https://explorer.solana.com/tx/${signature}?cluster=devnet`;
}

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function base58Decode(s: string): Uint8Array {
  const bytes: number[] = [];
  for (const ch of s) {
    let carry = B58.indexOf(ch);
    if (carry < 0) throw new Error('invalid base58 key');
    for (let i = 0; i < bytes.length; i++) {
      carry += bytes[i] * 58;
      bytes[i] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) { bytes.push(carry & 0xff); carry >>= 8; }
  }
  for (const ch of s) { if (ch === '1') bytes.push(0); else break; }
  return Uint8Array.from(bytes.reverse());
}

/** Parse DEVNET_ATTESTER_KEY: JSON array of 64 bytes, or base58 secret key. Errors are fixed text: key input never reaches a message. */
export function parseKeypair(raw: string): Keypair {
  try {
    const t = raw.trim();
    const bytes = t.startsWith('[') ? Uint8Array.from(JSON.parse(t) as number[]) : base58Decode(t);
    if (bytes.length !== 64) throw new Error('length');
    return Keypair.fromSecretKey(bytes);
  } catch {
    throw new Error('DEVNET_ATTESTER_KEY is malformed (expected a 64-byte JSON array or base58 secret key)');
  }
}

/** Parse and validate a daily snapshot; throws a fixed message when it is not a usable snapshot. */
export function parseDailySnapshot(raw: Uint8Array): unknown {
  let json: unknown;
  try {
    json = JSON.parse(Buffer.from(raw).toString('utf8'));
  } catch {
    throw new Error('daily file is not valid JSON; refusing to attest');
  }
  if (!json || typeof json !== 'object' || !Array.isArray((json as { tokens?: unknown }).tokens)) {
    throw new Error('daily file has no tokens array; refusing to attest');
  }
  return json;
}

export function mergeAttestation(file: AttestFile | null, item: Attestation, primary: 'existing' | 'incoming' = 'existing'): AttestFile {
  const existing = file?.items.find((entry) => entry.date === item.date && entry.sha256 === item.sha256
    && entry.cluster === item.cluster && entry.signature);
  if (existing) {
    const [first, later] = primary === 'incoming' ? [item, existing] : [existing, item];
    const seen = new Set([first.signature]);
    const previous = [];
    for (const { signature, memo, explorerUrl } of [...(first.previous ?? []), later, ...(later.previous ?? [])]) {
      if (seen.has(signature)) continue;
      seen.add(signature);
      previous.push({ signature, memo, explorerUrl });
    }
    item = previous.length ? { ...first, previous } : first;
  }
  const items = (file?.items ?? []).filter((x) => x.date !== item.date);
  items.push(item);
  items.sort((a, b) => a.date.localeCompare(b.date));
  return { version: 1, items };
}
