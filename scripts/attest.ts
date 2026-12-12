// Daily devnet SPL Memo attestation. Usage: npm run attest -- <YYYY-MM-DD | path> | --new-key
import { Connection, LAMPORTS_PER_SOL, Keypair, sendAndConfirmTransaction, type Transaction } from '@solana/web3.js';
import { existsSync, readFileSync, writeFileSync, mkdirSync, renameSync, chmodSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEVNET_URL, assertDevnetUrl, buildMemo, buildMemoTx, explorerUrl, mergeAttestation,
  parseDailySnapshot, parseKeypair, sha256Hex, topDiscounts,
} from '../src/core/attest-core';
import type { Attestation, AttestFile } from '../src/core/types';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Connection is hard-coded to devnet; there is no way to point it elsewhere. */
export function devnetConnection(): Connection {
  return new Connection(assertDevnetUrl(DEVNET_URL), 'confirmed');
}

export function resolveDailyFile(arg: string, root = ROOT): { date: string; path: string } {
  if (/^\d{4}-\d{2}-\d{2}$/.test(arg)) return { date: arg, path: resolve(root, 'data/history', `${arg}.json`) };
  const m = /(\d{4}-\d{2}-\d{2})\.json$/.exec(arg);
  if (!m) throw new Error('give a date YYYY-MM-DD or a path ending in YYYY-MM-DD.json');
  return { date: m[1], path: resolve(arg) };
}

type FundConn = Pick<Connection, 'getBalance' | 'requestAirdrop' | 'getLatestBlockhash' | 'confirmTransaction'>;

export async function ensureFunds(conn: FundConn, kp: Keypair): Promise<void> {
  const bal = await conn.getBalance(kp.publicKey);
  if (bal >= 0.01 * LAMPORTS_PER_SOL) return;
  let sig: string;
  try {
    sig = await conn.requestAirdrop(kp.publicKey, 1 * LAMPORTS_PER_SOL);
  } catch {
    throw new Error(`devnet airdrop failed (RPC faucet may be closed). Fund ${kp.publicKey.toBase58()} at https://faucet.solana.com and retry`);
  }
  const bh = await conn.getLatestBlockhash();
  await conn.confirmTransaction({ signature: sig, ...bh }, 'confirmed');
}

export interface AttestOpts {
  root?: string;
  /** Test seams; production uses the hard-coded devnet connection. */
  conn?: FundConn;
  send?: (tx: Transaction, kp: Keypair) => Promise<string>;
}

function readIndex(outPath: string): AttestFile | null {
  if (!existsSync(outPath)) return null;
  let j: AttestFile;
  try { j = JSON.parse(readFileSync(outPath, 'utf8')); } catch { throw new Error('data/attest.json is not valid JSON; fix it before attesting'); }
  if (j?.version !== 1 || !Array.isArray(j.items)) throw new Error('data/attest.json has an invalid shape; fix it before attesting');
  return j;
}

function writeAtomic(path: string, text: string): void {
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, text);
  renameSync(tmp, path);
}

export async function attestDaily(dateFile: string, opts: AttestOpts = {}): Promise<Attestation> {
  const root = opts.root ?? ROOT;
  const { date, path } = resolveDailyFile(dateFile, root);
  // Everything that can fail offline is checked before any funding or send step.
  const raw = readFileSync(path);
  const sha = sha256Hex(raw);
  const memo = buildMemo(date, sha, topDiscounts(parseDailySnapshot(raw)));
  const key = process.env.DEVNET_ATTESTER_KEY;
  if (!key) throw new Error('DEVNET_ATTESTER_KEY is not set (run: npm run attest -- --new-key)');
  const kp = parseKeypair(key);
  const outPath = resolve(root, 'data/attest.json');
  const prev = readIndex(outPath);

  // Safe retry: an already recorded attestation for the same date and hash is reused, not re-sent.
  const existing = prev?.items.find((i) => i.date === date && i.sha256 === sha && i.memo === memo
    && typeof i.signature === 'string' && i.signature.length > 0 && i.cluster === 'devnet');
  if (existing) return existing;

  const conn = opts.conn ?? devnetConnection();
  await ensureFunds(conn, kp);
  const send = opts.send ?? ((tx, k) => sendAndConfirmTransaction(conn as Connection, tx, [k], { commitment: 'confirmed' }));
  const sig = await send(buildMemoTx(kp.publicKey, memo), kp);

  const item: Attestation = { date, sha256: sha, memo, signature: sig, cluster: 'devnet', explorerUrl: explorerUrl(sig) };
  mkdirSync(dirname(outPath), { recursive: true });
  writeAtomic(outPath, JSON.stringify(mergeAttestation(prev, item), null, 2) + '\n');
  return item;
}

/** Generate a devnet keypair into .env (JSON array). A non-empty existing signer is kept; a blank placeholder is filled. File is 0600 before any secret is written. Secret is never printed. */
export function newKey(envPath = resolve(ROOT, '.env')): { publicKey: string; created: boolean } {
  const exists = existsSync(envPath);
  if (exists) chmodSync(envPath, 0o600); // tighten first, so no secret is ever written into a looser file
  const lines = (exists ? readFileSync(envPath, 'utf8') : '').split(/\r?\n/).filter((l) => l.length > 0);
  const idx = lines.findIndex((l) => l.startsWith('DEVNET_ATTESTER_KEY='));
  if (idx >= 0) {
    const value = lines[idx].slice('DEVNET_ATTESTER_KEY='.length).trim();
    if (value !== '') return { publicKey: parseKeypair(value).publicKey.toBase58(), created: false };
  }
  const kp = Keypair.generate();
  const line = `DEVNET_ATTESTER_KEY=${JSON.stringify(Array.from(kp.secretKey))}`;
  if (idx >= 0) lines[idx] = line; else lines.push(line);
  writeFileSync(envPath, lines.join('\n') + '\n', { mode: 0o600 });
  chmodSync(envPath, 0o600);
  return { publicKey: kp.publicKey.toBase58(), created: true };
}

async function main() {
  const arg = process.argv[2];
  if (arg === '--new-key') {
    const r = newKey();
    console.log(`${r.created ? 'new devnet key written to .env' : 'existing devnet key kept in .env'} (public key ${r.publicKey})`);
    return;
  }
  if (!arg) throw new Error('usage: npm run attest -- <YYYY-MM-DD> | --new-key');
  if (existsSync(resolve(ROOT, '.env'))) process.loadEnvFile(resolve(ROOT, '.env'));
  const a = await attestDaily(arg);
  console.log(`attested ${a.date}\n${a.memo}\n${a.explorerUrl}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch((e) => { console.error(e instanceof Error ? e.message : 'attest failed'); process.exit(1); });
}
