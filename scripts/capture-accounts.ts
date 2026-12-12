// Capture raw mainnet fair-value accounts + epoch info into data-fixtures/accounts/.
// Read-only RPC calls only (getMultipleAccounts, getEpochInfo). No transactions.
import { Connection, PublicKey } from '@solana/web3.js';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { TOKENS } from '../src/core/tokens';
import { epochForSlot } from '../src/core/fairvalue';

const RPC = process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com';
const OUT_DIR = join(process.cwd(), 'data-fixtures', 'accounts');

async function main(): Promise<void> {
  const conn = new Connection(RPC, 'confirmed');
  const lsts = TOKENS.filter((t) => t.kind === 'lst' && t.fairValueAccount);
  const keys = lsts.map((t) => new PublicKey(t.fairValueAccount as string));
  const [res, epochInfo] = await Promise.all([
    conn.getMultipleAccountsInfoAndContext(keys, 'confirmed'),
    conn.getEpochInfo('confirmed'),
  ]);
  // Tie the epoch to the account batch's own slot; the epoch-info call may hit a different bank.
  const epoch = epochForSlot(epochInfo, res.context.slot);
  if (epoch !== epochInfo.epoch) throw new Error(`epoch boundary straddled (slot ${res.context.slot} in epoch ${epoch}, epoch info ${epochInfo.epoch}); re-run`);
  mkdirSync(OUT_DIR, { recursive: true });
  const capturedAt = new Date().toISOString();
  writeFileSync(join(OUT_DIR, 'epoch-info.json'), JSON.stringify({ capturedAt, contextSlot: res.context.slot, epochInfo }, null, 2) + '\n');
  lsts.forEach((t, i) => {
    const acc = res.value[i];
    if (!acc) throw new Error(`account missing: ${t.symbol} ${t.fairValueAccount}`);
    const fixture = {
      symbol: t.symbol,
      mint: t.mint,
      address: t.fairValueAccount,
      owner: acc.owner.toBase58(),
      lamports: acc.lamports,
      dataLength: acc.data.length,
      slot: res.context.slot,
      epoch,
      capturedAt,
      dataBase64: Buffer.from(acc.data).toString('base64'),
    };
    writeFileSync(join(OUT_DIR, `${t.symbol}.json`), JSON.stringify(fixture, null, 2) + '\n');
    console.log(`${t.symbol}: ${acc.data.length} bytes, owner ${fixture.owner}`);
  });
  console.log(`slot ${res.context.slot}, epoch ${epochInfo.epoch}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
