// Run after Pages has deployed the new screening policy and published a qualifying finding.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const usage = 'Usage: node scripts/capture-readme-shots.mjs https://saylool.github.io/peglens/';
if (!process.argv[2]) throw new Error(usage);
const base = new URL(process.argv[2]);
if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash
  || /^(localhost|127\.|0\.|\[)/i.test(base.hostname) || base.hostname.endsWith('.localhost')) {
  throw new Error(usage);
}
if (!base.pathname.endsWith('/')) base.pathname += '/';

const readmePath = new URL('../README.md', import.meta.url);
const imageDir = new URL('../docs/img/', import.meta.url);
const readme = await readFile(readmePath, 'utf8');
const snapshotUrl = new URL('data/latest.json', base).href;
const embedPath = 'embed/index.html?t=jitoSOL';
const browser = await chromium.launch({ headless: true });
const shots = new Map();
let snapshotAt;
let findingLine;
try {
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 900 }, colorScheme: 'dark', deviceScaleFactor: 1, reducedMotion: 'reduce',
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(25_000);

  async function open(path, readySelector) {
    const target = new URL(path, base);
    const [response, snapshotResponse] = await Promise.all([
      page.goto(target.href, { waitUntil: 'domcontentloaded' }),
      page.waitForResponse((request) => request.url() === snapshotUrl && request.ok()),
    ]);
    if (!response?.ok() || new URL(page.url()).origin !== base.origin) throw new Error(`Could not load ${target.pathname}.`);
    const snapshot = await snapshotResponse.json();
    if (snapshot.sample || snapshot.producer !== 'peglens-snapshot/v1' || !Number.isFinite(Date.parse(snapshot.generatedAt))) {
      throw new Error('The site must serve a published live PegLens snapshot.');
    }
    if (snapshotAt && snapshotAt !== snapshot.generatedAt) throw new Error('The snapshot changed mid-capture. Run again.');
    snapshotAt = snapshot.generatedAt;
    await page.locator(readySelector).first().waitFor({ state: 'visible' });
    if (await page.locator('html').getAttribute('data-theme') !== 'dark') throw new Error('Expected dark mode.');
    await page.evaluate(async () => { await document.fonts.ready; });
  }

  async function checkLogos(frame) {
    const logos = frame.locator('.token-logo');
    await logos.first().waitFor({ state: 'visible' });
    const allLoaded = await logos.evaluateAll(async (badges) => (await Promise.all(badges.map(async (badge) => {
      const img = badge.querySelector('img');
      if (!img) return false;
      img.loading = 'eager';
      await img.decode().catch(() => null);
      return img.naturalWidth > 0 && badge.hasAttribute('data-image-ready');
    }))).every(Boolean));
    if (!allLoaded) throw new Error('A live token logo was missing. Run again after all logos load.');
  }

  await open('', '[data-heatmap]');
  const finding = page.locator('.insight-finding[data-finding-id]');
  await finding.waitFor().catch(() => {
    throw new Error('Wait for the new screening policy and a qualifying finding to go live before capturing screenshots.');
  });
  await page.locator('[data-proof-badge]').waitFor();
  await checkLogos(page);
  const findingUrl = new URL(await finding.getByRole('link', { name: 'Finding JSON', exact: true }).getAttribute('href'), base);
  const reportUrl = new URL(await finding.getByRole('link', { name: 'Open finding', exact: true }).getAttribute('href'), base);
  const findingResponse = await ctx.request.get(findingUrl.href);
  if (!findingResponse.ok()) throw new Error('The board finding JSON could not be loaded.');
  const record = await findingResponse.json();
  if (!/^[A-Za-z0-9]+$/.test(record.symbol) || !Number.isFinite(record.gapPct?.mean)
    || !Number.isInteger(record.samples) || !(record.basis?.volume24hUsdMin >= 10_000)) {
    throw new Error('The board finding does not have the new volume evidence.');
  }
  const bps = Math.abs(record.gapPct.mean * 100).toFixed(2);
  const gap = Number(bps) === 0 ? 'at' : `${bps} bps ${record.gapPct.mean < 0 ? 'below' : 'above'}`;
  const utc = (iso) => `${new Date(iso).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
  findingLine = `- **Latest qualifying finding.** ${record.symbol} averaged ${gap} its on-chain fair value from ${utc(record.window.from)} to ${utc(record.window.to)} (${record.window.hours.toFixed(1)} h, ${record.samples} direct SOL pool observations). [Finding](${reportUrl.href}) · [Observations](${findingUrl.href})`;
  shots.set('board.png', await page.screenshot({ fullPage: true }));

  await open('token.html?t=jitoSOL', '[data-deviation-chart][data-ready] canvas');
  const snippet = await page.locator('#embed-code').inputValue();
  if (!snippet.includes(`src="${new URL(embedPath, base).href}"`)) throw new Error('The iframe snippet must point to the live embed.');
  await checkLogos(page);
  const preview = page.frameLocator('#embed-preview');
  await preview.locator('.chart-embed[data-ready] canvas').waitFor();
  await checkLogos(preview);
  shots.set('token.png', await page.screenshot({ fullPage: true }));

  await open(embedPath, '.chart-embed[data-ready] canvas');
  await checkLogos(page);
  shots.set('embed.png', await page.locator('body').screenshot());

  await open('method.html#attest', '#attest-table a');
  await page.getByRole('link', { name: /Additional memo/ }).first().waitFor();
  // Keep the heading, verification instructions and the full memo table in one capture.
  await page.evaluate(() => document.getElementById('attest').scrollIntoView());
  const clip = await page.evaluate(() => {
    const start = document.getElementById('attest').getBoundingClientRect();
    const end = document.getElementById('attest-table').getBoundingClientRect();
    const y = Math.max(0, Math.floor(start.top + window.scrollY - 16));
    return { x: 0, y, width: window.innerWidth, height: Math.ceil(end.bottom + window.scrollY - y + 16) };
  });
  shots.set('memo.png', await page.screenshot({ clip, fullPage: true }));
} finally {
  await browser.close();
}

function replaceSection(text, mark, content) {
  const start = `<!-- ${mark}:start -->`;
  const end = `<!-- ${mark}:end -->`;
  const from = text.indexOf(start);
  const to = text.indexOf(end);
  if (from === -1 || to <= from) throw new Error(`Missing README section ${mark}.`);
  return text.slice(0, from + start.length) + `\n${content}\n` + text.slice(to);
}

const screenshotTable = `Captured from the live site with the ${snapshotAt.slice(0, 16).replace('T', ' ')} UTC snapshot.

| Board | Token page |
|---|---|
| ![Board showing ranked SOL pool quotes and indicative USD ratios](docs/img/board.png) | ![jitoSOL deviation and rate history](docs/img/token.png) |
| **Embeddable chart** | **On-network proof** |
| ![Embeddable jitoSOL chart](docs/img/embed.png) | ![PegLens devnet attestation on the Method page](docs/img/memo.png) |`;
const updated = replaceSection(replaceSection(readme, 'readme-finding', findingLine), 'readme-screenshots', screenshotTable);
await mkdir(imageDir, { recursive: true });
for (const [name, png] of shots) await writeFile(new URL(name, imageDir), png);
await writeFile(readmePath, updated);
console.log(`Captured four live screenshots and updated README.md for ${snapshotAt}.`);
