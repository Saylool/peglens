import { describe, it, expect, vi, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, existsSync, statSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Keypair } from '@solana/web3.js';
import {
  MEMO_PROGRAM_ID, assertDevnetUrl, buildMemo, buildMemoTx, explorerUrl, parseMemo, parseKeypair, sha256Hex, topDiscounts,
} from '../src/core/attest-core';
import type { AttestFile } from '../src/core/types';
import { attestDaily, newKey } from '../scripts/attest';
import { backfillAttestationHistory } from '../scripts/attest-backfill-history';
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { verifyDate } from '../scripts/verify';

const SHA = 'a'.repeat(64);
afterEach(() => { vi.unstubAllEnvs(); });
const stubKey = () => vi.stubEnv('DEVNET_ATTESTER_KEY', JSON.stringify(Array.from(Keypair.generate().secretKey)));

describe('attest-core', () => {
  it('formats the memo', () => {
    expect(buildMemo('2026-12-13', SHA, 'hSOL=-2.3')).toBe(`peglens:v1:2026-12-13:${SHA}:hSOL=-2.3`);
  });
  it('round-trips parseMemo', () => {
    expect(parseMemo(buildMemo('2026-12-13', SHA, 'a=1,b=2'))).toEqual({ date: '2026-12-13', sha256: SHA, top3: 'a=1,b=2' });
  });
  it('enforces the 566 byte limit', () => {
    expect(() => buildMemo('2026-12-13', SHA, 'x'.repeat(600))).toThrow(/566/);
    const ok = buildMemo('2026-12-13', SHA, 'x'.repeat(566 - `peglens:v1:2026-12-13:${SHA}:`.length));
    expect(Buffer.byteLength(ok)).toBe(566);
  });
  it('hash is stable', () => {
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(sha256Hex(Buffer.from('abc'))).toBe(sha256Hex('abc'));
  });
  it('picks the three largest eligible SOL pool gaps for the memo preview', () => {
    const quote = (symbol: string, discountPct: number) => ({
      symbol, discountPct, kind: 'lst', marketMethod: 'pool-sol-quote', marketRateInSol: 1,
      topVenues: [{ priceInSol: 1, reserveUsd: 100_000, volume24hUsd: 10_000 }], stale: false,
    });
    const f = { tokens: [quote('a', -0.1), quote('b', -0.2), quote('c', 0.13), quote('d', -0.45),
      { ...quote('hSOL', -2.3), marketMethod: 'usd-ratio' }] };
    expect(topDiscounts(f)).toBe('d=-0.45,b=-0.2,c=0.13');
    expect(topDiscounts({})).toBe('none');
  });
  it('builds a memo instruction signed by payer', () => {
    const kp = Keypair.generate();
    const tx = buildMemoTx(kp.publicKey, 'hello');
    expect(tx.instructions[0].programId.equals(MEMO_PROGRAM_ID)).toBe(true);
    expect(tx.instructions[0].data.toString()).toBe('hello');
    expect(tx.instructions[0].keys[0].isSigner).toBe(true);
  });
  it('refuses mainnet and other URLs', () => {
    expect(() => assertDevnetUrl('https://api.mainnet-beta.solana.com')).toThrow(/refusing/);
    expect(() => assertDevnetUrl('https://example.com')).toThrow(/refusing/);
    expect(assertDevnetUrl('https://api.devnet.solana.com')).toBeTruthy();
  });
  it('parses JSON-array keys', () => {
    const kp = Keypair.generate();
    expect(parseKeypair(JSON.stringify(Array.from(kp.secretKey))).publicKey.equals(kp.publicKey)).toBe(true);
  });
  it('--new-key writes .env without exposing secret in return value', () => {
    const dir = mkdtempSync(join(tmpdir(), 'peglens-key-'));
    const pub = newKey(join(dir, '.env')).publicKey;
    expect(pub).toMatch(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
    expect(readFileSync(join(dir, '.env'), 'utf8')).toMatch(/^DEVNET_ATTESTER_KEY=\[/);
  });
});


// ---- fix round 1 ----
function mkRoot(snapshot: string | null, date = '2026-12-12') {
  const root = mkdtempSync(join(tmpdir(), 'peglens-t-'));
  mkdirSync(join(root, 'data/history'), { recursive: true });
  if (snapshot !== null) writeFileSync(join(root, 'data/history', `${date}.json`), snapshot);
  return root;
}
const SNAP = JSON.stringify({ tokens: [{ symbol: 'hSOL', discountPct: -2.3 }] });
const okConn = {
  getBalance: async () => 1e9, requestAirdrop: async () => 'x',
  getLatestBlockhash: async () => ({ blockhash: 'b', lastValidBlockHeight: 1 }), confirmTransaction: async () => ({}) as never,
};
function stubTx(memo: string | null) {
  return { meta: { err: null }, transaction: { message: { instructions: memo === null ? [] : [{ programId: MEMO_PROGRAM_ID, parsed: memo }] } } } as never;
}

describe('fix 2: malformed secrets never reach output', () => {
  it('parseKeypair error does not echo key input', () => {
    for (const bad of ['[1,2,SECRETMARKER', 'SECRETMARKER0OIl', '[1,2,3]']) {
      let msg = '';
      try { parseKeypair(bad); } catch (e) { msg = (e as Error).message; }
      expect(msg).toMatch(/malformed/);
      expect(msg).not.toContain('SECRETMARKER');
    }
  });
  it('CLI stderr does not contain the marker', () => {
    const root = mkRoot(SNAP);
    let stderr = '';
    try {
      execFileSync('npx', ['tsx', join(process.cwd(), 'scripts/attest.ts'), join(root, 'data/history/2026-12-12.json')],
        { env: { ...process.env, DEVNET_ATTESTER_KEY: '[1,2,SECRETMARKER' }, stdio: 'pipe' });
    } catch (e) { stderr = String((e as { stderr?: Buffer }).stderr); }
    expect(stderr).toMatch(/malformed/);
    expect(stderr).not.toContain('SECRETMARKER');
  }, 30_000);
});

describe('fix 3: existing key protected', () => {
  it('keeps an existing signer and tightens 0644 to 0600', () => {
    const dir = mkdtempSync(join(tmpdir(), 'peglens-env-'));
    const env = join(dir, '.env');
    const kp = Keypair.generate();
    writeFileSync(env, `OTHER=1\nDEVNET_ATTESTER_KEY=${JSON.stringify(Array.from(kp.secretKey))}\n`);
    chmodSync(env, 0o644);
    const r = newKey(env);
    expect(r).toEqual({ publicKey: kp.publicKey.toBase58(), created: false });
    expect(statSync(env).mode & 0o777).toBe(0o600);
    expect(readFileSync(env, 'utf8')).toContain(JSON.stringify(Array.from(kp.secretKey)));
  });
  it('adds a key to an existing 0644 file, keeps other lines, ends 0600', () => {
    const dir = mkdtempSync(join(tmpdir(), 'peglens-env-'));
    const env = join(dir, '.env');
    writeFileSync(env, 'OTHER=1\n');
    chmodSync(env, 0o644);
    expect(newKey(env).created).toBe(true);
    expect(statSync(env).mode & 0o777).toBe(0o600);
    expect(readFileSync(env, 'utf8')).toMatch(/^OTHER=1\nDEVNET_ATTESTER_KEY=\[/);
  });
});

describe('fix 4: broken snapshot rejected before signing', () => {
  const setKey = stubKey;
  it('malformed JSON and missing tokens never reach funding or send', async () => {
    setKey();
    let called = 0;
    const conn = { ...okConn, getBalance: async () => { called++; return 1e9; } };
    const send = async () => { called++; return 'sig'; };
    await expect(attestDaily('2026-12-12', { root: mkRoot('{not json'), conn, send })).rejects.toThrow(/not valid JSON/);
    await expect(attestDaily('2026-12-12', { root: mkRoot('{"a":1}'), conn, send })).rejects.toThrow(/no tokens array/);
    expect(called).toBe(0);
  });
  it('valid snapshot with no eligible discounts uses none', async () => {
    setKey();
    const root = mkRoot(JSON.stringify({ tokens: [] }));
    const a = await attestDaily('2026-12-12', { root, conn: okConn, send: async () => 'sigNone' });
    expect(a.memo.endsWith(':none')).toBe(true);
  });
});

describe('fix 5: verify exit classes (offline RPC stub)', () => {
  async function attested() {
    stubKey();
    const root = mkRoot(SNAP);
    const a = await attestDaily('2026-12-12', { root, conn: okConn, send: async () => 'SIG1' });
    return { root, a };
  }
  it('persists the v1 item and MATCHes', async () => {
    const { root, a } = await attested();
    const idx = JSON.parse(readFileSync(join(root, 'data/attest.json'), 'utf8'));
    expect(idx.version).toBe(1);
    expect(idx.items[0]).toEqual({
      date: '2026-12-12', sha256: sha256Hex(SNAP), memo: a.memo, signature: 'SIG1', cluster: 'devnet',
      explorerUrl: 'https://explorer.solana.com/tx/SIG1?cluster=devnet',
    });
    const r = await verifyDate('2026-12-12', root, { getParsedTransaction: async () => stubTx(a.memo) });
    expect(r.status).toBe('match');
  });
  it('changed file bytes -> mismatch (exit 1 class)', async () => {
    const { root, a } = await attested();
    writeFileSync(join(root, 'data/history/2026-12-12.json'), SNAP + ' ');
    const r = await verifyDate('2026-12-12', root, { getParsedTransaction: async () => stubTx(a.memo) });
    expect(r.status).toBe('mismatch');
  });
  it('missing transaction / index / daily file -> error (exit 2 class)', async () => {
    const { root } = await attested();
    expect((await verifyDate('2026-12-12', root, { getParsedTransaction: async () => null })).status).toBe('error');
    expect((await verifyDate('2026-12-11', root, { getParsedTransaction: async () => null })).status).toBe('error');
    expect((await verifyDate('2026-12-12', mkRoot(null), { getParsedTransaction: async () => null })).status).toBe('error');
  });
});

describe('fix 6: safe retries', () => {
  it('invalid index fails before any send', async () => {
    stubKey();
    const root = mkRoot(SNAP);
    writeFileSync(join(root, 'data/attest.json'), '{broken');
    let sends = 0;
    await expect(attestDaily('2026-12-12', { root, conn: okConn, send: async () => { sends++; return 's'; } })).rejects.toThrow(/attest.json/);
    expect(sends).toBe(0);
  });
  it('reuses the same date and hash even when the memo preview would change', async () => {
    vi.stubEnv('DEVNET_ATTESTER_KEY', undefined);
    const root = mkRoot(SNAP);
    const date = '2026-12-12';
    const sha256 = sha256Hex(SNAP);
    const memo = buildMemo(date, sha256, 'hSOL=-2.3');
    const item = { date, sha256, memo, signature: 'SIG1', cluster: 'devnet', explorerUrl: explorerUrl('SIG1') };
    const path = join(root, 'data/attest.json');
    const original = JSON.stringify({ version: 1, items: [item] });
    writeFileSync(path, original);
    const send = vi.fn();
    const getBalance = vi.fn(okConn.getBalance);
    expect(topDiscounts(JSON.parse(SNAP))).toBe('none');
    expect(await attestDaily(date, { root, conn: { ...okConn, getBalance }, send })).toEqual(item);
    expect(getBalance).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(readFileSync(path, 'utf8')).toBe(original);
  });
  it('changed file for the same date sends again and replaces the record; no tmp file left', async () => {
    stubKey();
    const root = mkRoot(SNAP);
    let n = 0;
    const send = async () => `S${++n}`;
    await attestDaily('2026-12-12', { root, conn: okConn, send });
    writeFileSync(join(root, 'data/history/2026-12-12.json'), JSON.stringify({ tokens: [] }));
    await attestDaily('2026-12-12', { root, conn: okConn, send });
    const idx = JSON.parse(readFileSync(join(root, 'data/attest.json'), 'utf8'));
    expect(idx.items).toHaveLength(1);
    expect(idx.items[0].signature).toBe('S2');
    expect(readdirSync(join(root, 'data')).filter((f: string) => f.endsWith('.tmp'))).toEqual([]);
  });
});

describe('attestation history', () => {
  const date = '2026-12-12';
  const sha256 = sha256Hex(SNAP);
  const originalMemo = buildMemo(date, sha256, 'BNSOL=-5.52');
  const secondMemo = buildMemo(date, sha256, 'hSOL=-2.06');

  function setup() {
    const root = mkRoot(SNAP);
    const path = join(root, 'data/attest.json');
    const published = {
      date, sha256, memo: secondMemo,
      signature: '4nQ5NcXD242DbW4WLdvVSExZoN6G9DXeasfwGERTZTTSsnm' + 'KWKNUZVMQojRhi4atiUfyWacBM5ga4fcQb8mupfDb',
      cluster: 'devnet',
      previous: [{ signature: 'THIRD', memo: buildMemo(date, sha256, 'none'), explorerUrl: explorerUrl('THIRD') }],
    } as const;
    const otherDay = { ...published, date: '2026-12-13', signature: 'OTHER', previous: undefined };
    writeFileSync(path, JSON.stringify({ version: 1, items: [
      { ...published, explorerUrl: explorerUrl(published.signature) }, { ...otherDay, explorerUrl: explorerUrl(otherDay.signature) },
    ] }));
    const getParsedTransaction = vi.fn(async (signature: string) => {
      if (signature === published.signature) return stubTx(secondMemo);
      if (signature.startsWith('4BuiwX4g') && signature.endsWith('oKUVRqhbDPXd')) return stubTx(originalMemo);
      return null;
    });
    return { root, path, getParsedTransaction, otherDay, published };
  }

  it('promotes the earliest verified memo and retains later distinct signatures on repeated backfills', async () => {
    const { path, getParsedTransaction, otherDay, published } = setup();
    const result = await backfillAttestationHistory(path, { getParsedTransaction });
    expect(result).toMatchObject({ date, sha256, memo: originalMemo, explorerUrl: explorerUrl(result.signature) });
    expect(result.signature).toMatch(/^4BuiwX4g/);
    expect(result.previous).toEqual([
      { signature: published.signature, memo: secondMemo, explorerUrl: explorerUrl(published.signature) },
      published.previous[0],
    ]);
    expect(getParsedTransaction).toHaveBeenCalledTimes(2);
    const firstWrite = readFileSync(path, 'utf8');
    const saved = JSON.parse(firstWrite) as AttestFile;
    expect(saved.items).toEqual([result, { ...otherDay, explorerUrl: explorerUrl(otherDay.signature) }]);
    await backfillAttestationHistory(path, { getParsedTransaction });
    expect(readFileSync(path, 'utf8')).toBe(firstWrite);
  });

  it('leaves the index intact if either on-chain hash differs', async () => {
    const { path, getParsedTransaction } = setup();
    const original = readFileSync(path, 'utf8');
    getParsedTransaction.mockResolvedValueOnce(stubTx(buildMemo(date, SHA, 'none')));
    await expect(backfillAttestationHistory(path, { getParsedTransaction })).rejects.toThrow(/SHA-256/);
    expect(readFileSync(path, 'utf8')).toBe(original);
  });

  it('verifies either recorded signature, falling back to history if the primary is unavailable', async () => {
    const { root, path, getParsedTransaction } = setup();
    const { signature, previous: [second] = [] } = await backfillAttestationHistory(path, { getParsedTransaction });
    for (const recorded of [signature, second.signature]) {
      expect(await verifyDate(date, root, { getParsedTransaction }, false, recorded)).toMatchObject({
        status: 'match', detail: expect.stringContaining(recorded),
      });
    }
    getParsedTransaction.mockClear().mockResolvedValueOnce(null);
    expect(await verifyDate(date, root, { getParsedTransaction })).toMatchObject({
      status: 'match', detail: expect.stringContaining(second.signature),
    });
    expect(getParsedTransaction.mock.calls.map(([candidate]) => candidate)).toEqual([signature, second.signature]);
    getParsedTransaction.mockClear();
    expect((await verifyDate(date, root, { getParsedTransaction }, false, 'OTHER')).status).toBe('error');
    expect(getParsedTransaction).not.toHaveBeenCalled();
  });
});

describe('fix round 2', () => {
  it('blank DEVNET_ATTESTER_KEY= placeholder (CRLF) is filled, other lines kept, 0600', () => {
    const dir = mkdtempSync(join(tmpdir(), 'peglens-env-'));
    const env = join(dir, '.env');
    writeFileSync(env, 'COINGECKO_API_KEY=\r\nDEVNET_ATTESTER_KEY=\r\nCG_PLAN=demo\r\n');
    chmodSync(env, 0o644);
    const r = newKey(env);
    expect(r.created).toBe(true);
    const txt = readFileSync(env, 'utf8');
    expect(txt).toMatch(/^COINGECKO_API_KEY=\nDEVNET_ATTESTER_KEY=\[[\d,]+\]\nCG_PLAN=demo\n$/);
    expect(txt.match(/DEVNET_ATTESTER_KEY=/g)).toHaveLength(1);
    expect(statSync(env).mode & 0o777).toBe(0o600);
  });
  it('whitespace-only value counts as blank', () => {
    const env = join(mkdtempSync(join(tmpdir(), 'peglens-env-')), '.env');
    writeFileSync(env, 'DEVNET_ATTESTER_KEY=   \n');
    expect(newKey(env).created).toBe(true);
  });
  it('malformed existing key still tightens permissions before throwing', () => {
    const env = join(mkdtempSync(join(tmpdir(), 'peglens-env-')), '.env');
    writeFileSync(env, 'DEVNET_ATTESTER_KEY=[1,2,SECRETMARKER\n');
    chmodSync(env, 0o644);
    expect(() => newKey(env)).toThrow(/malformed/);
    expect(statSync(env).mode & 0o777).toBe(0o600);
  });
  it('parseKeypair accepts a base58 secret key', () => {
    const kp = Keypair.generate();
    const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
    let n = BigInt('0x' + Buffer.from(kp.secretKey).toString('hex'));
    let enc = '';
    while (n > 0n) { enc = B58[Number(n % 58n)] + enc; n /= 58n; }
    for (const b of kp.secretKey) { if (b === 0) enc = '1' + enc; else break; }
    expect(parseKeypair(enc).publicKey.equals(kp.publicKey)).toBe(true);
  });
  it('assertDevnetUrl requires https', () => {
    expect(() => assertDevnetUrl('http://api.devnet.solana.com')).toThrow(/refusing/);
  });
  it('topDiscounts ignores null/non-object entries', () => {
    expect(topDiscounts({ tokens: [null, 5, 'x', { symbol: 'a', discountPct: -1 }] })).toBe('none');
  });
  it('an index record with empty signature or wrong cluster is not reused', async () => {
    stubKey();
    const root = mkRoot(SNAP);
    const memo = `peglens:v1:2026-12-12:${sha256Hex(SNAP)}:hSOL=-2.3`;
    writeFileSync(join(root, 'data/attest.json'), JSON.stringify({ version: 1, items: [
      { date: '2026-12-12', sha256: sha256Hex(SNAP), memo, signature: '', cluster: 'devnet', explorerUrl: 'x' }] }));
    let sends = 0;
    await attestDaily('2026-12-12', { root, conn: okConn, send: async () => { sends++; return 'NEW'; } });
    expect(sends).toBe(1);
  });
  const attestedRoot = async () => {
    stubKey();
    const root = mkRoot(SNAP);
    const a = await attestDaily('2026-12-12', { root, conn: okConn, send: async () => 'SIG1' });
    return { root, a };
  };
  it('verify: RPC rejection -> error', async () => {
    const { root } = await attestedRoot();
    const r = await verifyDate('2026-12-12', root, { getParsedTransaction: async () => { throw new Error('boom'); } });
    expect(r.status).toBe('error');
  });
  it('verify: failed tx (meta.err) -> error', async () => {
    const { root } = await attestedRoot();
    const tx = { meta: { err: { InstructionError: [0, 'x'] } }, transaction: { message: { instructions: [] } } } as never;
    expect((await verifyDate('2026-12-12', root, { getParsedTransaction: async () => tx })).status).toBe('error');
  });
  it('verify: no memo instruction -> mismatch', async () => {
    const { root } = await attestedRoot();
    expect((await verifyDate('2026-12-12', root, { getParsedTransaction: async () => stubTx(null) })).status).toBe('mismatch');
  });
  it('verify: non-peglens memo -> mismatch', async () => {
    const { root } = await attestedRoot();
    expect((await verifyDate('2026-12-12', root, { getParsedTransaction: async () => stubTx('hello world') })).status).toBe('mismatch');
  });
});

describe.skipIf(process.env.RUN_DEVNET !== '1')('live devnet (RUN_DEVNET=1)', () => {
  it('attests and verifies with the env key (throwaway if unset)', async () => {
    const root = mkdtempSync(join(tmpdir(), 'peglens-live-'));
    mkdirSync(join(root, 'data/history'), { recursive: true });
    writeFileSync(join(root, 'data/history/2026-12-12.json'),
      JSON.stringify({ tokens: [{ symbol: 'hSOL', discountPct: -2.3 }] }));
    // Use the funded key from env when supplied; throwaway only if unset (an unfunded throwaway cannot airdrop now).
    if (!process.env.DEVNET_ATTESTER_KEY) stubKey();
    const a = await attestDaily('2026-12-12', { root });
    expect(existsSync(join(root, 'data/attest.json'))).toBe(true);
    console.log('DEVNET_SIGNATURE', a.signature);
    const v = await verifyDate('2026-12-12', root);
    expect(v.status).toBe('match');
    console.log('DEVNET_VERIFY', v.status);
  }, 120_000);
});
