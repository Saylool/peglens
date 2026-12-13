// Headless smoke test. Run after `npx vite build`:  npx tsx tests/web/smoke.spec.ts
// Serves dist/ with ./data mapped to data/, data-fixtures/ or web/dev-sample/ (first with latest.json).
// Set SHOTS=<dir> for smoke screenshots or DESIGN_SHOTS=<dir> for the six-page theme and viewport matrix.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { chromium } from 'playwright';
import type { AttestFile, FindingIndex, HistoryFile, LatestFile } from '../../src/core/types';
import { isDirectPoolSample, MIN_LST_VOLUME_USD, rankLstQuotes, stableMarketView } from '../../src/core/compute';
import { buildReport } from '../../src/core/report';
import { serve } from './serve';

const shots = process.env.SHOTS;
const designShots = process.env.DESIGN_SHOTS;
const smokeData = process.env.SMOKE_DATA_DIR;
const { url, close } = await serve(0, smokeData ? { data: path.resolve(smokeData) } : {});
const browser = await chromium.launch({ headless: true });
let failed = 0;
const step = async (name: string, fn: () => Promise<void>) => {
  try { await fn(); console.log(`ok   ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}: ${(e as Error).message}`); }
};
const shot = async (page: import('playwright').Page, name: string) => {
  if (shots) { fs.mkdirSync(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, `${name}.png`), fullPage: true }); }
};

async function open(theme: 'light' | 'dark', p: string, viewport = { width: 1200, height: 900 }, origin = url) {
  const ctx = await browser.newContext({ viewport, colorScheme: theme, permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const resource = m.location().url;
    if (m.text().includes('404') && /\/data\/(archive|attest|findings\/index)\.json$/.test(resource)) return;
    errors.push(m.text());
  });
  await page.goto(`${origin}${p}`);
  return { page, errors };
}

async function checkSources(page: import('playwright').Page) {
  const attribution = page.getByRole('link', { name: 'Data powered by CoinGecko API', exact: true });
  await attribution.waitFor();
  assert.equal(await attribution.count(), 1);
  assert.equal(await attribution.getAttribute('href'), 'https://www.coingecko.com/en/api');
  assert.ok(await attribution.locator('img').evaluate((image: HTMLImageElement) => image.decode().then(() => image.naturalWidth > 0)));
  assert.equal(await page.getByRole('link', { name: 'GitHub', exact: true }).getAttribute('href'), 'https://github.com/Saylool/peglens');
  assert.match(await page.locator('#foot').innerText(), /On-chain data: Solana mainnet/);
}

await step('board: >=8 rows, attribution, no console errors', async () => {
  const { page, errors } = await open('light', '/index.html');
  await page.waitForSelector('#board tbody tr');
  assert.ok((await page.locator('#board tbody tr').count()) >= 8);
  await checkSources(page);
  assert.equal(errors.length, 0, errors.join('; '));
  await shot(page, 'board-light');
  await page.context().close();
});
await step('sample banner shows iff latest.json has sample:true', async () => {
  const isSample = (await (await fetch(`${url}/data/latest.json`)).json()).sample === true;
  for (const pth of ['/index.html', '/stables.html', '/token.html?t=jitoSOL', '/embed/index.html?t=jitoSOL', '/method.html', '/reports.html']) {
    const { page } = await open('light', pth);
    await page.waitForSelector('h1');
    // Findings carry their own sample flag independently of the snapshot.
    assert.equal((await page.locator('.sample-banner').count()) > 0, isSample, `${pth} sample badge`);
    if (pth === '/index.html') {
      const banners = await page.locator('.sample-banner').allTextContents();
      assert.equal(banners.length, isSample ? 1 : 0, 'board sample banner count');
      if (isSample) assert.equal((banners[0].match(/Sample data\./g) ?? []).length, 1, 'board banner wording');
    }
    await page.context().close();
  }
});
await step('board: dark + mobile', async () => {
  const d = await open('dark', '/index.html?theme=dark');
  await d.page.waitForSelector('#board tbody tr');
  assert.equal(await d.page.locator('html').getAttribute('data-theme'), 'dark');
  await d.page.getByRole('button', { name: 'Switch to light theme' }).click();
  assert.equal(await d.page.locator('html').getAttribute('data-theme'), 'light');
  await d.page.getByRole('button', { name: 'Switch to dark theme' }).click();
  await shot(d.page, 'board-dark');
  await d.page.context().close();
  const m = await open('light', '/index.html', { width: 390, height: 800 });
  await m.page.waitForSelector('#board tbody tr');
  const heat = m.page.locator('.heat-scroll');
  if (await heat.count()) {
    const label = await heat.getAttribute('aria-label');
    const days = Number(label?.match(/(\d+) UTC/)?.[1]);
    assert.equal(await heat.locator('thead th[aria-label]').count(), days);
    const bounds = await heat.locator('thead span').evaluateAll((labels) =>
      labels.map((el) => { const box = el.getBoundingClientRect(); return [box.left, box.right]; }));
    assert.ok(bounds.every(([left], i) => i === 0 || left >= bounds[i - 1][1]), 'heatmap labels never overlap');
    const overflow = await heat.evaluate((el) => el.scrollWidth > el.clientWidth);
    if (overflow) {
      await m.page.getByText(`Scroll to see all ${days} days`, { exact: false }).waitFor();
      await heat.evaluate((el) => { el.scrollLeft = 0; });
      const first = await heat.locator('thead th[aria-label]').first().boundingBox();
      assert.ok(first && first.x >= 0 && first.x + first.width <= 390, 'first day is reachable');
    }
  }
  await shot(m.page, 'board-mobile');
  await m.page.context().close();
});
await step('peg strips: zero-centered bps and qualifying sampled ranges', async () => {
  const latest = await (await fetch(`${url}/data/latest.json`)).json() as LatestFile;
  for (const kind of ['lst', 'stable'] as const) {
    const { page } = await open('dark', kind === 'lst' ? '/index.html' : '/stables.html');
    const strip = page.locator('[data-peg-strip]');
    await strip.waitFor();
    assert.match(await strip.locator('.axis-zero').innerText(), kind === 'lst' ? /0\s+Fair value/ : /0\s+\$1\.00/);
    const tokens = kind === 'lst' ? rankLstQuotes(latest.tokens).ranked
      : latest.tokens.filter((t) => t.kind === kind).map(stableMarketView);
    assert.equal(await strip.locator('.peg-lane').count(), tokens.length);
    assert.equal(await strip.locator('.peg-dot').count(), tokens.filter((t) => t.discountPct !== null).length);
    for (const token of tokens) {
      const lane = strip.locator(`.peg-lane[data-symbol="${token.symbol}"]`);
      const history = await (await fetch(`${url}/data/history/${token.symbol}.json`)).json() as HistoryFile;
      const end = Date.parse(latest.generatedAt);
      const samples = history.points.filter((p) => p.kind === 'sampled' && p.discountPct !== null && (kind === 'stable' ? p.marketSource === 'aggregate' : isDirectPoolSample(p)) &&
        Date.parse(p.t) <= end && Date.parse(p.t) > end - 24 * 3600_000);
      assert.equal(await lane.locator('.peg-range').count(), samples.length >= 2 ? 1 : 0, token.symbol);
      if (kind === 'lst') {
        const row = page.locator('#board tbody tr').filter({ has: page.getByRole('link', { name: token.symbol, exact: true }) });
        assert.equal(await row.locator('.sparkline').count(), samples.length >= 2 ? 1 : 0, token.symbol);
      }
      const gap = token.discountPct;
      if (gap !== null) {
        const bps = Number((await lane.locator('.peg-value').innerText()).replace('−', '-'));
        assert.ok(Math.abs(bps - gap * 100) <= 0.0051, token.symbol);
        const x = await lane.locator('.peg-dot').evaluate((dot: HTMLElement) => parseFloat(dot.style.left));
        assert.equal(Math.sign(x - 50), Math.sign(gap), token.symbol);
      }
    }
    await page.context().close();
  }
});
await step('token deviation chart: leads in bps with a zero line, uncertainty and a separate rate chart', async () => {
  const { page, errors } = await open('dark', '/token.html?t=jitoSOL');
  const chart = page.locator('[data-deviation-chart][data-ready] canvas');
  await chart.waitFor();
  assert.equal(await page.locator('.chart-panel canvas').first().getAttribute('aria-label'), await chart.getAttribute('aria-label'));
  assert.match((await chart.getAttribute('aria-label')) ?? '', /basis points.*Zero is fair value/);
  assert.ok(await page.getByRole('heading', { name: 'Fair and market rates' }).isVisible());
  const zeroLine = await chart.evaluate((canvas: HTMLCanvasElement) => {
    const rows = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
    const hex = getComputedStyle(document.documentElement).getPropertyValue('--axis').trim().slice(1);
    const rgb = hex.match(/../g)!.map((pair) => parseInt(pair, 16));
    for (let y = 0; y < canvas.height; y++) {
      let axisPixels = 0;
      for (let x = 0; x < canvas.width; x++) {
        const i = (y * canvas.width + x) * 4;
        if (rows[i + 3] >= 180 && rgb.every((v, k) => Math.abs(v - rows[i + k]) < 4)) axisPixels++;
      }
      if (axisPixels > canvas.width * 0.6) return true;
    }
    return false;
  });
  assert.ok(zeroLine, 'visible zero line');
  const hist = await (await fetch(`${url}/data/history/jitoSOL.json`)).json() as HistoryFile;
  const showUncertainty = hist.points.some((p) => p.kind === 'modeled' && p.discountPct !== null &&
    (p.errorBandPct ?? 0) <= Math.abs(p.discountPct));
  assert.equal(await page.getByText('Model uncertainty', { exact: true }).count(), Number(showUncertainty));
  assert.equal(errors.length, 0, errors.join('; '));
  await page.context().close();
});
await step('token page: chart canvas, venues, attribution', async () => {
  const { page, errors } = await open('light', '/token.html?t=jitoSOL');
  await page.waitForSelector('.chart canvas');
  await page.waitForSelector('#venues tbody tr');
  assert.ok((await page.locator('.chart canvas').count()) >= 1);
  await checkSources(page);
  assert.equal(errors.length, 0, errors.join('; '));
  await page.waitForTimeout(300);
  await shot(page, 'token-jitoSOL-light');
  await page.context().close();
  const d = await open('dark', '/token.html?t=hSOL&theme=dark');
  await d.page.waitForSelector('.chart canvas');
  await d.page.waitForTimeout(300);
  await shot(d.page, 'token-hSOL-dark');
  await d.page.context().close();
});
await step('chart: date-range title, hidden unresolved modeled points', async () => {
  const b = await open('light', '/token.html?t=BNSOL');
  await b.page.waitForSelector('[data-deviation-chart][data-ready]');
  const range = await b.page.locator('#rates-range').innerText();
  assert.match(range, /^\w{3} \d+ to \w{3} \d+$/);
  assert.doesNotMatch(range, /31 days/);
  const hist = (await (await fetch(`${url}/data/history/BNSOL.json`)).json()) as { points: { kind: string; errorBandPct: number | null; discountPct: number | null }[] };
  const expectHidden = hist.points.filter((p) => p.kind === 'modeled' && (p.errorBandPct ?? 0) > Math.abs(p.discountPct ?? 0)).length;
  const note = await b.page.locator('#chart-note').innerText();
  if (expectHidden > 0) assert.ok(note.startsWith(`${expectHidden} modeled point`), `note: ${note}`); else assert.equal(note, '');
  assert.equal(b.errors.length, 0, b.errors.join('; '));
  await shot(b.page, 'token-BNSOL-hidden-modeled');
  await b.page.context().close();
  const m = await open('light', '/token.html?t=mSOL');
  await m.page.waitForSelector('[data-deviation-chart][data-ready]');
  const mRange = await m.page.locator('#chart-range').innerText();
  assert.match(mRange, /observation| to /);
  assert.doesNotMatch(mRange, /31 days/);
  await shot(m.page, 'token-mSOL-range');
  await m.page.context().close();
});
await step('board: pricing-basis labels and finding permalink', async () => {
  const { page, errors } = await open('light', '/index.html');
  await page.waitForSelector('#board tbody tr');
  const latest = await (await fetch(`${url}/data/latest.json`)).json() as LatestFile;
  for (const token of latest.tokens.filter((t) => t.kind === 'lst')) {
    const row = page.locator('#board tbody tr').filter({ has: page.getByRole('link', { name: token.symbol, exact: true }) });
    const basis = token.marketMethod;
    if (basis === 'pool-sol-quote') assert.equal(await row.locator('sup a').getAttribute('href'), '#basis-pool');
    if (basis === 'usd-ratio') assert.equal(await row.locator('sup a').getAttribute('aria-label'), 'LST/wSOL USD ratio');
    if (basis === 'aggregate-usd-ratio') assert.equal(await row.locator('sup a').getAttribute('aria-label'), 'aggregate LST/SOL USD ratio');
  }
  assert.match(await page.locator('#basis-ratio').innerText(), /LST\/wSOL/);
  const indexResponse = await fetch(`${url}/data/findings/index.json`);
  const index = indexResponse.ok ? await indexResponse.json() as FindingIndex : null;
  const indexIsSample = index && 'sample' in index;
  const item = index && Boolean(indexIsSample) === Boolean(latest.sample)
    ? index.items.find((entry) => indexIsSample || (entry.basis.volume24hUsdMin ?? 0) >= MIN_LST_VOLUME_USD)
    : undefined;
  if (item) {
    const finding = page.locator('.insight-finding');
    await finding.waitFor();
    assert.match(await finding.innerText(), /Recent finding/);
    const headline = (await finding.locator('p').textContent()) ?? '';
    assert.ok(headline.startsWith(`${item.symbol} averaged `));
    assert.ok(headline.endsWith(` over ${item.window.hours.toFixed(1)} h.`));
    await finding.getByRole('link', { name: 'Open finding' }).click();
    await page.waitForURL(/reports.html#finding-/);
    await page.locator('.finding[data-linked]').waitFor();
    assert.equal(await page.locator('.finding[data-linked] h3').textContent(), item.title);
    assert.equal(await page.locator('#findings .finding').count(), index!.items.length);
    assert.equal(await page.locator('.finding[data-linked] a[href$="/latest.json"]').count(), 0);
    const matchingMemo = item.attestations.find((proof) => proof.date === item.date && proof.dailySha256Matches);
    const olderMemo = item.attestations.find((proof) => proof.date !== item.date && proof.dailySha256Matches);
    if (!indexIsSample && matchingMemo && olderMemo) {
      const verifyLinks = async () => {
        const card = page.locator('.finding[data-linked]');
        await card.waitFor();
        assert.equal(await card.locator('[data-primary-attestation]').getAttribute('href'), matchingMemo.explorerUrl);
        for (const proof of item.attestations) {
          const link = card.locator('a').filter({ hasText: `Devnet attestation · ${proof.date}` });
          assert.ok((await link.evaluateAll((links) => links.map((a) => a.getAttribute('href')))).includes(proof.explorerUrl));
        }
      };
      await verifyLinks();
      await page.route('**/data/findings/index.json', (route) => route.fulfill({ json: {
        ...index, items: [{ ...item, memoSignature: olderMemo.signature }, ...index!.items.slice(1)],
      } }));
      await page.reload();
      await verifyLinks();
    }
  } else {
    assert.equal(await page.locator('.insight-finding').isVisible(), false);
  }
  assert.equal(errors.filter((e) => !e.includes('404')).length, 0, errors.join('; '));
  await shot(page, 'board-findings');
  await page.context().close();
});
await step('board: extreme USD fallback stays out of the rank, peg strip, heatmap and headline', async () => {
  const { page } = await open('dark', '/index.html');
  const latest = await (await fetch(`${url}/data/latest.json`)).json() as LatestFile;
  const jito = latest.tokens.find((t) => t.symbol === 'jitoSOL')!;
  const excludedPool = { ...jito.topVenues[0], dex: 'excluded-venue', reserveUsd: 8_000_000, volume24hUsd: 0 };
  const fallback = { ...jito, symbol: 'BNSOL', marketMethod: 'usd-ratio', pricingVenue: null, topVenues: [excludedPool], discountPct: -9, stale: false };
  const direct = { ...jito, marketMethod: 'pool-sol-quote', pricingVenue: { ...jito.topVenues[0], reserveUsd: 150_000, volume24hUsd: 10_000 },
    marketRateInSol: 1.1994, fairRate: 1.2, discountPct: -0.05, stale: false };
  const point = { t: latest.generatedAt, fairRate: 1.2, marketRate: 1.1994, discountPct: -0.05,
    kind: 'sampled', errorBandPct: null, marketSource: 'onchain-pool', reserveUsd: 150_000 };
  await page.route('**/data/history/jitoSOL.json', (route) => route.fulfill({ json: {
    points: [{ ...point, t: new Date(Date.parse(latest.generatedAt) - 1).toISOString() },
      { ...point, discountPct: -5, marketSource: 'aggregate', reserveUsd: null }],
  } }));
  await page.route('**/data/history/BNSOL.json', (route) => route.fulfill({ json: {
    points: [{ ...point, discountPct: -9, marketSource: 'usd-ratio', reserveUsd: null }],
  } }));
  let tokens = [fallback, direct];
  await page.route('**/data/latest.json', (route) => route.fulfill({ json: { ...latest, tokens } }));
  await page.reload();
  await page.waitForSelector('#board tbody tr[data-symbol]');
  assert.equal(await page.locator('[data-quote-group="ranked"] tr[data-symbol]').getAttribute('data-symbol'), 'jitoSOL');
  assert.equal(await page.locator('[data-quote-group="indicative"] tr[data-symbol="BNSOL"] .rank').textContent(), '—');
  const liquidity = page.locator('#board tr[data-symbol="BNSOL"] td').nth(5);
  assert.equal(await liquidity.textContent(), 'No qualifying SOL pool');
  assert.doesNotMatch(await liquidity.innerText(), /\$|excluded-venue/);
  assert.deepEqual(await page.locator('.peg-lane').evaluateAll((rows) => rows.map((row) => (row as HTMLElement).dataset.symbol)), ['jitoSOL']);
  assert.match(await page.locator('#insight-title').innerText(), /1 qualifying SOL pool quote within/);
  assert.equal(await page.locator('[data-heatmap] tr[data-symbol="BNSOL"] .heat-cell').count(), 0);
  assert.equal(await page.locator('[data-heatmap] tr[data-symbol="jitoSOL"] .heat-cell.sampled').getAttribute('data-gap'), '-0.05');
  tokens = [fallback];
  await page.reload();
  await page.waitForSelector('#board tbody tr[data-symbol]');
  assert.match(await page.locator('#insight-title').innerText(), /No qualifying SOL pool quotes/);
  assert.equal(await page.locator('.peg-dot').count(), 0);
  await page.context().close();
});

await step('reports: finding clipboard, scoped sources and complete memo index', async () => {
  const { page } = await open('dark', '/reports.html#findings', { width: 390, height: 800 });
  await page.getByRole('heading', { name: '24 h findings' }).waitFor();
  for (const card of await page.locator('#findings article').all()) {
    const title = await card.locator('h3').innerText();
    const id = await card.getAttribute('id');
    const date = id?.match(/\d{4}-\d{2}-\d{2}/)?.[0];
    assert.ok(date, 'finding has a dated permalink');
    const links = await card.locator('a').evaluateAll((nodes) => nodes.map((a) => a.getAttribute('href') ?? ''));
    assert.ok(links.filter((href) => /\/data\/(history|report)\//.test(href)).every((href) => href.includes(date)));
    assert.equal(links.some((href) => href.endsWith('/latest.json')), false);
    const copy = card.getByRole('button', { name: 'Copy finding' });
    await copy.click();
    await card.getByRole('button', { name: 'Copied!' }).waitFor();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    assert.ok(copied.includes(title));
    if (id === 'finding-2026-12-12-bbSOL' && (await card.innerText()).includes('byreal')) {
      assert.match(copied, /Low-volume pool, below current floor/);
    }
  }
  const attest = await fetch(`${url}/data/attest.json`);
  if (attest.ok) {
    const proofs = (await attest.json() as AttestFile).items.flatMap((entry) => [entry, ...(entry.previous ?? [])]);
    if (proofs.length) {
      await page.goto(`${url}/method.html#attest`);
      await page.locator('#attest-table').waitFor();
      const links = await page.locator('#attest-table a').evaluateAll((nodes) => nodes.map((a) => a.getAttribute('href')));
      assert.deepEqual(links.sort(), proofs.map((proof) => proof.explorerUrl).sort());
    }
  }
  await page.context().close();
});

await step('share: copy embed code + copy report, stable embed works', async () => {
  const { page, errors } = await open('light', '/token.html?t=jitoSOL&theme=light');
  await page.waitForSelector('#embed-code');
  const code = await page.locator('#embed-code').inputValue();
  assert.ok(code.startsWith('<iframe') && code.includes('/embed/index.html?t=jitoSOL'));
  assert.ok(!code.includes('theme='));
  await page.getByRole('button', { name: 'Switch to dark theme' }).click();
  await page.frameLocator('#embed-preview').locator('html[data-theme="dark"]').waitFor();
  await page.getByRole('button', { name: 'Switch to light theme' }).click();
  await page.frameLocator('#embed-preview').locator('html[data-theme="light"]').waitFor();
  await page.getByRole('button', { name: 'Copy iframe' }).click();
  await page.getByRole('button', { name: 'Copied!' }).waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), code);
  await page.getByRole('button', { name: 'dark', exact: true }).click();
  assert.ok((await page.locator('#embed-code').inputValue()).includes('theme=dark'));
  await page.frameLocator('#embed-preview').locator('.chart canvas').waitFor();
  await shot(page, 'token-share-light');
  await page.context().close();
  const b = await open('light', '/reports.html', { width: 390, height: 800 });
  await b.page.waitForSelector('#report', { state: 'attached' });
  const latest = await (await fetch(`${url}/data/latest.json`)).json() as LatestFile;
  const snapshotLink = b.page.getByRole('link', { name: /^(Original s|S)napshot report \(text\)$/ });
  assert.equal(await snapshotLink.getAttribute('href'), `./data/${latest.reports.latest}`);
  const report = await fetch(`${url}/data/${latest.reports.latest}`);
  assert.ok(report.ok);
  const snapshotText = await report.text();
  assert.ok(snapshotText.includes(`Snapshot ${latest.generatedAt}`));
  const previewText = latest.sample ? snapshotText : buildReport(latest);
  const preview = b.page.locator('#report');
  assert.equal(await preview.locator('h3').textContent(), previewText.split('\n')[0].slice(2));
  assert.equal(await preview.getByRole('listitem').count(), previewText.split('\n').filter((line) => line.startsWith('- ')).length);
  assert.equal(await preview.locator('tbody tr').count(), previewText.split('\n').filter((line) => line.startsWith('|')).length - 2);
  assert.ok(await preview.evaluate((el) => el.scrollHeight <= el.clientHeight + 1), 'report display has no vertical clipping');
  assert.equal(await b.page.evaluate(() => document.documentElement.scrollWidth), 390);
  await b.page.getByRole('button', { name: 'Copy report' }).click();
  await b.page.getByRole('button', { name: 'Copied!' }).waitFor();
  assert.equal(await b.page.evaluate(() => navigator.clipboard.readText()), previewText);
  const archiveDay = b.page.locator(`[data-archive-date="${latest.reports.daily.slice(7, 17)}"]`);
  const archiveLink = archiveDay.getByRole('link', { name: 'Frozen daily report (text)' });
  assert.equal(await archiveLink.getAttribute('href'), `./data/${latest.reports.daily}`);
  const corrected = !latest.sample && latest.reports.daily === 'report/2026-12-12.md';
  assert.equal(await archiveDay.locator('.tag.erratum').isVisible(), corrected);
  const archived = await fetch(`${url}/data/${latest.reports.daily}`);
  assert.ok(archived.ok);
  await archiveDay.getByRole('button', { name: 'Copy frozen report' }).click();
  await archiveDay.getByRole('button', { name: 'Copied!' }).waitFor();
  const copied = await b.page.evaluate(() => navigator.clipboard.readText());
  const archivedText = await archived.text();
  if (corrected) {
    assert.match(copied, /^Erratum \(2026-12-12\)\n/);
    assert.ok(copied.endsWith(archivedText));
  } else assert.equal(copied, archivedText);
  await b.page.route(`**/data/${latest.reports.latest}`, (route) => route.fulfill({ status: 404 }));
  await b.page.reload();
  await b.page.getByText('The report for this snapshot is unavailable.').waitFor();
  assert.equal(await b.page.getByRole('button', { name: 'Copy report', exact: true }).count(), 0);
  assert.equal(await archiveLink.getAttribute('href'), `./data/${latest.reports.daily}`);
  await b.page.context().close();
  const s = await open('light', '/embed.html?symbol=USDC', { width: 480, height: 420 });
  await s.page.waitForURL('**/embed/index.html?symbol=USDC');
  await s.page.waitForSelector('.chart canvas');
  assert.ok((await s.page.locator('a:text("PegLens")').getAttribute('href'))!.includes('stables.html'));
  assert.equal(s.errors.length, 0, s.errors.join('; '));
  await s.page.waitForTimeout(300);
  await shot(s.page, 'embed-stable-light');
  await s.page.context().close();
  assert.equal(errors.length, 0, errors.join('; '));
});
await step('dated errata: affected token charts and method', async () => {
  const response = await fetch(`${url}/errata.json`);
  assert.ok(response.ok);
  const corrections = await response.json() as { date: string; tokens: string[]; fixCommit: string }[];
  const correction = corrections.find((entry) => entry.date === '2026-12-12');
  assert.ok(correction);
  assert.deepEqual(correction.tokens, ['BNSOL', 'hSOL']);
  const latest = await (await fetch(`${url}/data/latest.json`)).json() as LatestFile;
  for (const symbol of [...correction.tokens, 'jitoSOL']) {
    const expected: boolean = !latest.sample && correction.tokens.includes(symbol);
    const { page } = await open('light', `/token.html?t=${symbol}`);
    await page.waitForSelector('[data-deviation-chart][data-ready]');
    const badge = page.locator('.erratum-note .tag.erratum');
    if (expected) await badge.waitFor();
    assert.equal(await badge.isVisible(), expected, `${symbol} erratum badge`);
    if (expected) {
      await page.locator('.erratum-note summary').click();
      assert.ok((await page.getByRole('link', { name: 'Venue selection fix' }).getAttribute('href'))?.endsWith(correction.fixCommit));
    }
    await page.context().close();
  }
  const method = await open('light', '/method.html');
  await method.page.waitForSelector('#attest');
  assert.equal(await method.page.locator('.erratum-note time').filter({ hasText: correction.date }).isVisible(), !latest.sample);
  await method.page.context().close();
});
await step('board: row click + mobile shows deviation', async () => {
  const { page } = await open('light', '/index.html', { width: 390, height: 800 });
  await page.waitForSelector('#board tbody tr');
  const box = await page.locator('#board th:has-text("Deviation (bps)")').boundingBox();
  assert.ok(box && box.x + box.width <= 390, 'deviation column inside 390px viewport');
  await page.locator('#board tbody tr[data-symbol]').first().click({ position: { x: 5, y: 5 } });
  await page.waitForURL(/token\.html\?t=/);
  await page.context().close();
});
await step('stables page: chart canvases + attribution', async () => {
  const { page, errors } = await open('light', '/stables.html');
  await page.waitForSelector('.history-grid[data-ready]');
  assert.ok((await page.locator('.chart canvas').count()) >= 4);
  assert.ok(await page.getByText(/Prices use CoinGecko’s aggregate USD quotes/).isVisible());
  await checkSources(page);
  assert.equal(errors.length, 0, errors.join('; '));
  await page.waitForTimeout(300);
  await shot(page, 'stables-light');
  await page.context().close();
  const mobile = await open('dark', '/stables.html', { width: 390, height: 800 });
  await mobile.page.waitForSelector('.history-grid[data-ready]');
  assert.equal(await mobile.page.evaluate(() => document.documentElement.scrollWidth), 390);
  assert.doesNotMatch(await mobile.page.locator('#board').innerText(), /\$\d+(\.\d+)?B/);
  assert.equal(mobile.errors.length, 0, mobile.errors.join('; '));
  await shot(mobile.page, 'stables-dark-390');
  await mobile.page.context().close();
});
await step('method page: verify link (or empty-state) + attribution', async () => {
  const { page, errors } = await open('light', '/method.html');
  await page.waitForSelector('#attest');
  await page.locator('#attest-table tbody tr, :text("No attestations published yet")').first().waitFor();
  if (await page.locator('#attest-table a').count()) assert.ok((await page.locator('#attest-table a').first().getAttribute('href'))!.includes('explorer.solana.com'));
  await checkSources(page);
  // A missing attest.json (404) is a handled empty state, not a failure.
  const real = errors.filter((e) => !e.includes('404'));
  assert.equal(real.length, 0, real.join('; '));
  await shot(page, 'method-light');
  await page.context().close();
});
await step('embed: card with chart + attribution (light + dark)', async () => {
  const { page, errors } = await open('light', '/embed/index.html?t=jitoSOL', { width: 320, height: 390 });
  await page.waitForSelector('.chart-embed[data-ready] canvas');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
  await checkSources(page);
  assert.equal(errors.length, 0, errors.join('; '));
  await page.waitForTimeout(300);
  await shot(page, 'embed-light');
  await page.context().close();
  const d = await open('dark', '/embed/index.html?t=mSOL&theme=dark', { width: 480, height: 420 });
  await d.page.waitForSelector('.chart canvas');
  await d.page.waitForTimeout(300);
  await shot(d.page, 'embed-dark');
  await d.page.context().close();
});

await step('insight: timestamp, source, raw data and the near-fair-value wording', async () => {
  const { page } = await open('dark', '/index.html');
  const latest = await (await fetch(`${url}/data/latest.json`)).json() as LatestFile;
  const insight = page.locator('[data-insight]');
  await insight.waitFor();
  assert.equal(await insight.locator('time').first().getAttribute('datetime'), latest.generatedAt);
  assert.equal(await insight.getByRole('link', { name: 'Raw JSON' }).getAttribute('href'), './data/latest.json');
  const lead = rankLstQuotes(latest.tokens).ranked.filter((t) => Math.abs(t.discountPct) >= .1)
    .sort((a, b) => Math.abs(b.discountPct) - Math.abs(a.discountPct))[0];
  if (lead) {
    const headline = await insight.locator('h2').innerText();
    assert.ok(headline.startsWith(lead.symbol + ' was '));
    assert.ok(headline.includes(Math.abs(lead.discountPct! * 100).toFixed(1) + ' bps'));
    assert.ok(headline.includes(lead.discountPct! < 0 ? 'below' : 'above'));
    assert.equal(await insight.getByRole('link', { name: lead.symbol + ' details' }).getAttribute('href'), `./token.html?t=${lead.symbol}`);
  }
  const within = latest.tokens.map((t) => t.kind === 'lst' ? { ...t, discountPct: .05, stale: false } : t);
  await page.route('**/data/latest.json', (route) => route.fulfill({ json: { ...latest, tokens: within } }));
  await page.reload();
  await insight.waitFor();
  const count = rankLstQuotes(within).ranked.length;
  assert.equal(await insight.locator('h2').innerText(), `${count} qualifying SOL pool ${count === 1 ? 'quote' : 'quotes'} within ±10 bps of fair value.`);
  assert.equal(await page.getByRole('heading', { name: 'Daily archive' }).count(), 0);
  await page.getByRole('link', { name: /Reports and daily archive/ }).click();
  await page.getByRole('heading', { name: 'Daily archive' }).waitFor();
  await checkSources(page);
  await page.context().close();
});

await step('heatmap, peg and chart: exact values, mouse and keyboard inspection', async () => {
  const { page } = await open('dark', '/index.html');
  const map = page.locator('[data-heatmap]');
  await map.waitFor();
  const days = (await map.locator('thead th').count()) - 1;
  assert.ok(days >= 1 && days <= 30);
  assert.equal(await map.locator('.section-heading .meta').innerText(), `${days} UTC ${days === 1 ? 'day' : 'days'}`);
  assert.ok(await map.locator('tbody tr td:first-of-type button').count() > 0);
  assert.equal(await map.locator('tbody tr').count(), await page.locator('#board tbody tr[data-symbol]').count());
  assert.ok(await map.locator('.heat-cell.modeled').count() > 0);
  assert.ok(await map.locator('.heat-cell.sampled').count() > 0);
  assert.ok(await map.locator('td.heat-missing:empty').count() > 0);
  const tooltip = page.locator('[data-observation-tooltip]');
  const dot = page.locator('.peg-dot').first();
  await dot.hover();
  await tooltip.waitFor();
  assert.match(await tooltip.innerText(), /Fair rate[\s\S]*Market rate[\s\S]*Deviation[\s\S]*Pricing pool/);
  await dot.focus();
  await dot.press('Escape');
  await tooltip.waitFor({ state: 'hidden' });

  const navigable = map.locator('tbody tr').filter({ has: page.locator('td:has(.heat-cell) ~ td .heat-cell') }).first();
  const cell = navigable.locator('.heat-cell').first();
  await cell.focus();
  await tooltip.waitFor();
  assert.match(await tooltip.innerText(), /bps[\s\S]*Basis/);
  const first = await cell.getAttribute('aria-label');
  await cell.press('ArrowRight');
  assert.notEqual(await map.locator('button:focus').getAttribute('aria-label'), first);
  await page.goto(`${url}/token.html?t=jitoSOL`);
  const chart = page.locator('[data-deviation-chart][data-ready] canvas');
  await chart.waitFor();
  const baseline = await chart.evaluate((c: HTMLCanvasElement) => c.toDataURL());
  await chart.focus();
  await chart.press('End');
  await tooltip.waitFor();
  assert.match(await tooltip.innerText(), /UTC[\s\S]*SOL[\s\S]*bps[\s\S]*Pool reserve/);
  assert.notEqual(await chart.evaluate((c: HTMLCanvasElement) => c.toDataURL()), baseline, 'canvas draws an active crosshair');
  await chart.press('Escape');
  await tooltip.waitFor({ state: 'hidden' });
  assert.equal(await chart.evaluate((c: HTMLCanvasElement) => c.toDataURL()), baseline);
  const box = await chart.boundingBox();
  assert.ok(box);
  await chart.hover({ position: { x: box.width / 2, y: box.height / 2 } });
  await tooltip.waitFor();
  await page.context().close();
});

await step('token identity: board, peg labels, tabs and embed handle real or missing logos', async () => {
  const latest = await (await fetch(`${url}/data/latest.json`)).json() as LatestFile;
  for (const [where, selector] of [
    ['/index.html', '#board .token-logo'],
    ['/index.html', '.peg-name .token-logo'],
    ['/token.html?t=jitoSOL', '.pick .token-logo'],
    ['/embed/index.html?t=jitoSOL', '.embed-heading .token-logo'],
  ]) {
    const { page } = await open('light', where);
    const logos = page.locator(selector);
    await logos.first().waitFor();
    assert.ok(await logos.count());
    for (const logo of await logos.all()) {
      const image = logo.locator('img');
      if (await image.count()) {
        assert.equal(await image.getAttribute('loading'), 'lazy');
        assert.equal(await image.getAttribute('alt'), '');
        const src = await image.getAttribute('src');
        assert.ok(latest.tokens.some((t) => t.image === src), `source ${src} came from latest.json`);
      } else assert.ok(await logo.locator('.token-initials').isVisible());
    }
    await page.context().close();
  }
  const { page } = await open('dark', '/embed/index.html?t=jitoSOL');
  const image = 'https://logo-test.invalid/jito.png';
  await page.route('**/data/latest.json', (route) => route.fulfill({ json: {
    ...latest, tokens: latest.tokens.map((t) => t.symbol === 'jitoSOL' ? { ...t, image } : t),
  } }));
  await page.route(image, (route) => route.abort());
  await page.reload();
  const logo = page.locator('.embed-heading .token-logo');
  await logo.waitFor();
  await logo.locator('img').waitFor({ state: 'detached' });
  assert.equal(await logo.locator('.token-initials').innerText(), 'JI');
  await page.context().close();
});

await step('proof badge: only a hash-matched daily file, with explorer and verify links', async () => {
  const { page } = await open('dark', '/index.html');
  const latest = await (await fetch(`${url}/data/latest.json`)).json() as LatestFile;
  const response = await fetch(`${url}/data/attest.json`);
  const attest = response.ok ? await response.json() as AttestFile : null;
  const candidates = [...(attest?.items ?? [])].sort((a, b) => b.date.localeCompare(a.date));
  const valid = [];
  if (!latest.sample) for (const item of candidates) {
    const daily = await fetch(`${url}/data/history/${item.date}.json`);
    if (daily.ok && createHash('sha256').update(Buffer.from(await daily.arrayBuffer())).digest('hex') === item.sha256) valid.push(item);
  }
  const badge = page.locator('[data-proof-badge]');
  await page.locator('#board').waitFor();
  if (valid.length) {
    const [item] = valid;
    await badge.waitFor();
    assert.match(await badge.innerText(), /Verified on Solana devnet ✓/);
    assert.equal(await badge.locator('a').first().getAttribute('href'), item.explorerUrl);
    assert.equal(await badge.locator('a').last().getAttribute('href'), './method.html#attest');
    assert.equal(await page.locator('[data-insight] a').filter({ hasText: /Daily memo/ }).getAttribute('href'), item.explorerUrl);
    await page.route('**/data/attest.json', (route) => route.fulfill({ json: { version: 1, items: [item] } }));
    await page.route(`**/data/history/${item.date}.json`, async (route) => {
      const original = await route.fetch();
      await route.fulfill({ response: original, body: (await original.text()) + ' ' });
    });
    const tampered = page.waitForResponse(`**/data/history/${item.date}.json`);
    await page.reload();
    await tampered;
    await page.locator('#board').waitFor();
    assert.equal(await badge.count(), 0);
  } else assert.equal(await badge.count(), 0);
  await page.context().close();
});

await step('sharing metadata and fetchable icons on all six pages', async () => {
  for (const where of ['/index.html', '/token.html', '/stables.html', '/reports.html', '/method.html', '/embed/index.html']) {
    const { page } = await open('dark', where);
    assert.match((await page.locator('meta[property="og:image"]').getAttribute('content')) ?? '', /^https:\/\/.+\/og-image\.png$/);
    assert.equal(await page.locator('meta[property="og:image:width"]').getAttribute('content'), '1200');
    assert.equal(await page.locator('meta[property="og:image:height"]').getAttribute('content'), '630');
    assert.equal(await page.locator('meta[name="twitter:card"]').getAttribute('content'), 'summary_large_image');
    for (const href of await page.locator('link[rel=icon]').evaluateAll((links: HTMLLinkElement[]) => links.map((link) => link.href))) {
      assert.ok((await fetch(href)).ok, href);
    }
    await page.context().close();
  }
});
const og = Buffer.from(await (await fetch(`${url}/og-image.png`)).arrayBuffer());
assert.equal(og.readUInt32BE(16), 1200);
assert.equal(og.readUInt32BE(20), 630);

await step('responsive pages: no page overflow at 360px', async () => {
  for (const p of ['/index.html', '/token.html?t=jitoSOL', '/stables.html', '/method.html', '/reports.html']) {
    const { page } = await open('dark', p, { width: 360, height: 800 });
    await page.waitForSelector('h1');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360, p);
    await page.context().close();
  }
});

if (designShots) {
  await step('design screenshots: six pages, both themes, 1280px and 390px', async () => {
    fs.mkdirSync(designShots, { recursive: true });
    const staticSite = await serve(0, { data: path.resolve('dist/data'), devFindings: false });
    const pages = [
      ['board', '/index.html', '#board', 960],
      ['token', '/token.html?t=jitoSOL', '[data-deviation-chart][data-ready] canvas', 960],
      ['stables', '/stables.html', '.history-grid[data-ready]', 960],
      ['method', '/method.html', '#attest', 960],
      ['reports', '/reports.html', '#archive-title', 780],
      ['embed', '/embed/index.html?t=jitoSOL', '.chart-embed[data-ready] canvas', 325],
    ] as const;
    try {
      for (const [name, pth, ready, height] of pages) {
        for (const width of [1280, 390]) {
          for (const theme of ['dark', 'light'] as const) {
            const p = `${pth}${pth.includes('?') ? '&' : '?'}theme=${theme}`;
            const { page, errors } = await open(theme, p, { width, height }, staticSite.url);
            await page.waitForSelector(ready);
            await checkSources(page);
            if (name === 'board') await page.locator('[data-heatmap]').waitFor();
            if (name !== 'embed' && fs.existsSync('dist/data/attest.json')) await page.locator('[data-proof-badge]').waitFor();
            if (fs.existsSync('dist/data/findings/index.json') && (name === 'board' || name === 'reports'))
              await page.locator(name === 'board' ? '.insight-finding' : '#findings').waitFor();
            await page.evaluate(async () => {
              const images = [...document.querySelectorAll<HTMLImageElement>('.token-logo img')];
              for (const img of images) img.loading = 'eager';
              await Promise.allSettled(images.map((img) => img.decode()));
            });
            if (name === 'token') await page.frameLocator('#embed-preview').locator('.chart-embed[data-ready]').waitFor();
            assert.equal(await page.locator('html').getAttribute('data-theme'), theme);
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width, `${name} page overflows`);
            assert.equal(errors.filter((e) => !e.includes('404')).length, 0, errors.join('; '));
            await page.screenshot({ path: path.join(designShots, `${name}-${theme}-${width}.png`), fullPage: true, animations: 'disabled' });
            await page.context().close();
          }
        }
      }
    } finally { staticSite.close(); }
  });
}

await browser.close();
close();
if (failed) { console.log(`${failed} step(s) failed`); process.exit(1); }
console.log('smoke passed');
