import type { Attestation, DailyFile, LatestFile } from '../../src/core/types';
import { $, el, findingHref, loadAttest } from './lib';

/** A memo binds the frozen daily file, which can differ from the current market snapshot. */
export async function loadProof(latest: LatestFile, attestations = loadAttest()): Promise<Attestation | null> {
  if (latest.sample || !globalThis.crypto?.subtle) return null;
  const attest = await attestations;
  const candidates = attest.items.filter((item) =>
    item.cluster === 'devnet' && /^\d{4}-\d{2}-\d{2}$/.test(item.date) &&
    item.date <= latest.generatedAt.slice(0, 10) && item.explorerUrl.startsWith('https://'));
  candidates.sort((a, b) => b.date.localeCompare(a.date));
  for (const item of candidates) {
    try {
      const href = findingHref(`history/${item.date}.json`);
      const response = await fetch(href!, { cache: 'no-cache' });
      if (!response.ok) continue;
      const bytes = await response.arrayBuffer();
      const daily = JSON.parse(new TextDecoder().decode(bytes)) as DailyFile;
      if (daily.sample || daily.generatedAt.slice(0, 10) !== item.date) continue;
      const hash = await crypto.subtle.digest('SHA-256', bytes);
      const hex = Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
      if (hex === item.sha256) return item;
    } catch { /* This daily file cannot be verified. Try an older record. */ }
  }
  return null;
}

export async function headerProof(latest: LatestFile, proof = loadProof(latest)): Promise<void> {
  const item = await proof;
  if (!item) return;
  $('#nav')?.append(el('div', { class: 'proof-chip', 'data-proof-badge': '' },
    el('a', { href: item.explorerUrl, target: '_blank', rel: 'noopener', title: 'Memo for the frozen daily file' },
      'Verified on Solana devnet ', el('span', {}, '✓'), ' ', el('time', { datetime: item.date }, item.date)),
    el('a', { href: './method.html#attest', 'aria-label': 'How to verify the daily file' }, 'Verify')));
}
