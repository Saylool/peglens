// Headless smoke test. Run after `npx vite build`:  npx tsx tests/web/smoke.spec.ts
// Serves dist/ with ./data mapped to data/, data-fixtures/ or web/dev-sample/ (first with latest.json).
// Set SHOTS=<dir> to also save screenshots.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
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
    assert.equal((await page.locator('.tag.sample, .sample-banner').count()) > 0, isSample, `${pth} sample badge`);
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
  await b.page.getByRole('button', { name: 'Copy report' }).click();
  assert.equal(await b.page.evaluate(() => navigator.clipboard.readText()), (await b.page.locator('#report').innerText()).trim());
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
