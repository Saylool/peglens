// Headless smoke test. Run after `npx vite build`:  npx tsx tests/web/smoke.spec.ts
// Serves dist/ with ./data mapped to data/, data-fixtures/ or web/dev-sample/ (first with latest.json).
// Set SHOTS=<dir> to also save screenshots.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import type { HistoryFile, LatestFile } from '../../src/core/types';
import { serve } from './serve';

const shots = process.env.SHOTS;
const { url, close } = await serve();
const browser = await chromium.launch({ headless: true });
let failed = 0;
const step = async (name: string, fn: () => Promise<void>) => {
  try { await fn(); console.log(`ok   ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}: ${(e as Error).message}`); }
};
const shot = async (page: import('playwright').Page, name: string) => {
  if (shots) { fs.mkdirSync(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, `${name}.png`), fullPage: true }); }
};

async function open(theme: 'light' | 'dark', p: string, viewport = { width: 1200, height: 900 }) {
  const ctx = await browser.newContext({ viewport, colorScheme: theme, permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(`${url}${p}`);
  return { page, errors };
}

await step('board: >=8 rows, attribution, no console errors', async () => {
  const { page, errors } = await open('light', '/index.html');
  await page.waitForSelector('#board tbody tr');
  assert.ok((await page.locator('#board tbody tr').count()) >= 8);
  assert.ok((await page.locator('body').innerText()).includes('Data by CoinGecko API'));
  assert.equal(errors.length, 0, errors.join('; '));
  await shot(page, 'board-light');
  await page.context().close();
});
await step('sample badge shows iff latest.json has sample:true', async () => {
  const isSample = (await (await fetch(`${url}/data/latest.json`)).json()).sample === true;
  for (const pth of ['/index.html', '/stables.html', '/token.html?t=jitoSOL', '/embed/index.html?t=jitoSOL', '/method.html']) {
    const { page } = await open('light', pth);
    await page.waitForSelector('h1, .card');
    await page.waitForTimeout(300);
    // Findings carry their own sample flag independently of the snapshot.
    assert.equal((await page.locator('.tag.sample:not(#findings .tag.sample), .sample-banner').count()) > 0, isSample, `${pth} sample badge`);
    if (pth === '/index.html') {
      const banners = await page.locator('.sample-banner').allTextContents();
      assert.equal(banners.length, isSample ? 1 : 0, 'board sample banner count');
      if (isSample) assert.equal((banners[0].match(/SAMPLE DATA\./g) ?? []).length, 1, 'board banner wording');
    }
    await page.context().close();
  }
});
await step('board: dark + mobile', async () => {
  const d = await open('dark', '/index.html?theme=dark');
  await d.page.waitForSelector('#board tbody tr');
  await shot(d.page, 'board-dark');
  await d.page.context().close();
  const m = await open('light', '/index.html', { width: 390, height: 800 });
  await m.page.waitForSelector('#board tbody tr');
  await shot(m.page, 'board-mobile');
  await m.page.context().close();
});
await step('token page: chart canvas, venues, attribution', async () => {
  const { page, errors } = await open('light', '/token.html?t=jitoSOL');
  await page.waitForSelector('.chart canvas');
  await page.waitForSelector('#venues tbody tr');
  assert.ok((await page.locator('.chart canvas').count()) >= 1);
  assert.ok((await page.locator('body').innerText()).includes('Data by CoinGecko API'));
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
  await b.page.waitForSelector('.chart canvas');
  await b.page.waitForFunction(() => !/31 days/.test(document.querySelector('#chart-title')?.textContent ?? '') && /, \w{3} \d+/.test(document.querySelector('#chart-title')?.textContent ?? ''));
  const title = await b.page.locator('#chart-title').innerText();
  assert.match(title, /Fair value vs market, \w{3} \d+ to \w{3} \d+/);
  assert.ok(!title.includes('31'));
  const hist = (await (await fetch(`${url}/data/history/BNSOL.json`)).json()) as { points: { kind: string; errorBandPct: number | null; discountPct: number | null }[] };
  const expectHidden = hist.points.filter((p) => p.kind === 'modeled' && (p.errorBandPct ?? 0) > Math.abs(p.discountPct ?? 0)).length;
  const note = await b.page.locator('#chart-note').innerText();
  if (expectHidden > 0) assert.ok(note.startsWith(`${expectHidden} modeled point`), `note: ${note}`); else assert.equal(note, '');
  assert.equal(b.errors.length, 0, b.errors.join('; '));
  await shot(b.page, 'token-BNSOL-hidden-modeled');
  await b.page.context().close();
  const m = await open('light', '/token.html?t=mSOL');
  await m.page.waitForFunction(() => /observation|to /.test(document.querySelector('#chart-title')?.textContent ?? ''));
  assert.ok(!(await m.page.locator('#chart-title').innerText()).includes('31'));
  await shot(m.page, 'token-mSOL-range');
  await m.page.context().close();
});
await step('board: pricing-basis labels + findings section', async () => {
  const { page, errors } = await open('light', '/index.html');
  await page.waitForSelector('#board tbody tr');
  const txt = await page.locator('#board').innerText();
  assert.ok(!/USD ratio\b/.test(txt.replace(/LST\/wSOL USD ratio/g, '')), 'fallback is labeled LST/wSOL USD ratio');
  await page.waitForSelector('#findings');
  assert.ok((await page.locator('#findings a:has-text("Input")').count()) >= 1);
  const index = await (await fetch(`${url}/data/findings/index.json`)).json();
  assert.equal(await page.locator('#findings .finding').count(), index.items.length);
  assert.equal(await page.locator('#findings .finding b').first().textContent(), index.items[0].title);
  assert.equal(errors.filter((e) => !e.includes('404')).length, 0, errors.join('; '));
  await shot(page, 'board-findings');
  await page.context().close();
});
await step('share: copy embed code + copy report, stable embed works', async () => {
  const { page, errors } = await open('light', '/token.html?t=jitoSOL');
  await page.waitForSelector('#embed-code');
  const code = await page.locator('#embed-code').inputValue();
  assert.ok(code.startsWith('<iframe') && code.includes('/embed/index.html?t=jitoSOL'));
  await page.getByRole('button', { name: 'Copy iframe' }).click();
  await page.getByRole('button', { name: 'Copied!' }).waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), code);
  await page.getByRole('button', { name: 'dark', exact: true }).click();
  assert.ok((await page.locator('#embed-code').inputValue()).includes('theme=dark'));
  await page.frameLocator('#embed-preview').locator('.chart canvas').waitFor();
  await shot(page, 'token-share-light');
  await page.context().close();
  const b = await open('light', '/index.html');
  await b.page.waitForSelector('#report');
  const latest = await (await fetch(`${url}/data/latest.json`)).json() as LatestFile;
  const snapshotLink = b.page.getByRole('link', { name: 'Snapshot report (text)', exact: true });
  assert.equal(await snapshotLink.getAttribute('href'), `./data/${latest.reports.latest}`);
  const report = await fetch(`${url}/data/${latest.reports.latest}`);
  assert.ok(report.ok);
  const snapshotText = await report.text();
  assert.ok(snapshotText.includes(`Snapshot ${latest.generatedAt}`));
  assert.equal(await b.page.locator('#report').textContent(), snapshotText);
  await b.page.getByRole('button', { name: 'Copy report' }).click();
  await b.page.getByRole('button', { name: 'Copied!' }).waitFor();
  assert.equal(await b.page.evaluate(() => navigator.clipboard.readText()), snapshotText);
  const archiveLink = b.page.getByRole('link', { name: /Frozen daily report \(text\)/ });
  assert.equal(await archiveLink.getAttribute('href'), `./data/${latest.reports.daily}`);
  const corrected = !latest.sample && latest.reports.daily === 'report/2026-12-12.md';
  assert.equal(await archiveLink.locator('.tag.erratum').isVisible(), corrected);
  if (corrected) {
    const archived = await fetch(`${url}/data/${latest.reports.daily}`);
    assert.ok(archived.ok);
    const archiveActions = archiveLink.locator('..');
    await archiveActions.getByRole('button', { name: 'Copy frozen report' }).click();
    await archiveActions.getByRole('button', { name: 'Copied!' }).waitFor();
    const copied = await b.page.evaluate(() => navigator.clipboard.readText());
    assert.match(copied, /^Erratum \(2026-12-12\)\n/);
    assert.ok(copied.endsWith(await archived.text()));
  }
  await b.page.route(`**/data/${latest.reports.latest}`, (route) => route.fulfill({ status: 404 }));
  await b.page.reload();
  await b.page.getByText('The report for this snapshot is unavailable.').waitFor();
  assert.equal(await b.page.getByRole('button', { name: 'Copy report', exact: true }).count(), 0);
  assert.equal(await archiveLink.getAttribute('href'), `./data/${latest.reports.daily}`);
  await b.page.context().close();
  const s = await open('light', '/embed/index.html?t=USDC', { width: 480, height: 420 });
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
    const history = await (await fetch(`${url}/data/history/${symbol}.json`)).json() as HistoryFile;
    const expected: boolean = !latest.sample && !history.sample && correction.tokens.includes(symbol) &&
      history.points.some((point) => point.kind === 'sampled' && point.t.startsWith(correction.date));
    const { page } = await open('light', `/token.html?t=${symbol}`);
    await page.waitForFunction(() => document.querySelector('#chart-title')?.textContent?.includes(','));
    const badge = page.locator('.erratum-note .tag.erratum');
    assert.equal(await badge.isVisible(), expected, `${symbol} erratum badge`);
    if (expected) assert.ok((await page.getByRole('link', { name: 'Venue selection fix' }).getAttribute('href'))?.endsWith(correction.fixCommit));
    await page.context().close();
  }
  const method = await open('light', '/method.html');
  await method.page.waitForSelector('#attest');
  const row = method.page.locator('#attest-table tbody tr').filter({ hasText: correction.date });
  const expected = !latest.sample && ((await row.count()) > 0 || latest.reports.daily === `report/${correction.date}.md`);
  assert.equal(await method.page.locator('.erratum-note time').filter({ hasText: correction.date }).isVisible(), expected);
  await method.page.context().close();
});
await step('board: row click + mobile shows discount', async () => {
  const { page } = await open('light', '/index.html', { width: 390, height: 800 });
  await page.waitForSelector('#board tbody tr');
  const box = await page.locator('#board th:has-text("Discount")').boundingBox();
  assert.ok(box && box.x + box.width <= 390, 'discount column inside 390px viewport');
  await page.locator('#board tbody tr').first().click({ position: { x: 5, y: 5 } });
  await page.waitForURL(/token\.html\?t=/);
  await page.context().close();
});
await step('stables page: chart canvases + attribution', async () => {
  const { page, errors } = await open('light', '/stables.html');
  await page.waitForSelector('.chart canvas');
  assert.ok((await page.locator('.chart canvas').count()) >= 4);
  assert.ok((await page.locator('body').innerText()).includes('Data by CoinGecko API'));
  assert.equal(errors.length, 0, errors.join('; '));
  await page.waitForTimeout(300);
  await shot(page, 'stables-light');
  await page.context().close();
});
await step('method page: verify link (or empty-state) + attribution', async () => {
  const { page, errors } = await open('light', '/method.html');
  await page.waitForSelector('#attest');
  await page.locator('#attest-table tbody tr, :text("No attestations published yet")').first().waitFor();
  if (await page.locator('#attest-table a').count()) assert.ok((await page.locator('#attest-table a').first().getAttribute('href'))!.includes('explorer.solana.com'));
  assert.ok((await page.locator('body').innerText()).includes('Data by CoinGecko API'));
  // A missing attest.json (404) is a handled empty state, not a failure.
  const real = errors.filter((e) => !e.includes('404'));
  assert.equal(real.length, 0, real.join('; '));
  await shot(page, 'method-light');
  await page.context().close();
});
await step('embed: card with chart + attribution (light + dark)', async () => {
  const { page, errors } = await open('light', '/embed/index.html?t=jitoSOL', { width: 480, height: 420 });
  await page.waitForSelector('.chart canvas');
  assert.ok((await page.locator('body').innerText()).includes('Data by CoinGecko API'));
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

await browser.close();
close();
if (failed) { console.log(`${failed} step(s) failed`); process.exit(1); }
console.log('smoke passed');
