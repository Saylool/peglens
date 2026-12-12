import { $, el, loadLatest, loadReport, nav, footer, bps, num, usd, ageText, deviationTone, thin, showError, copyButton, sym, sampleBanner, pricingPool, methodLabel, isUsdRatio, loadFindings, findingHref, footnote, pageHeading, snapshotMeta, scrollTable, tableHead, STALE_AGE_MIN } from './lib';
import { erratumBadge, erratumNote, erratumReport, loadErrata } from './errata';
import { microBar, pegStrip, recentHistory, sparkline } from './peg';

nav('board');
footer(null);
const app = $('#app');

(async () => {
  const latest = await loadLatest().catch((e) => { showError(`Could not load data: ${e.message}`); return null; });
  if (!latest) return;
  const lsts = latest.tokens.filter((t) => t.kind === 'lst').sort((a, b) => (a.discountPct ?? Infinity) - (b.discountPct ?? Infinity));
  const age = ageText(latest.generatedAt);
  app.replaceChildren(
    sampleBanner(latest) ?? '',
    pageHeading('Solana LST board', 'Market deviation from each stake pool’s on-chain fair value.', snapshotMeta(latest)),
    el('div', { id: 'peg', class: 'meta', role: 'status' }, 'Loading peg strip…'),
  );
  footer(latest);

  const history = await recentHistory(lsts, latest.generatedAt);
  const limit = pegStrip(lsts, history);
  const rows = lsts.map((t, index) => {
    const top = pricingPool(t);
    const ratio = isUsdRatio(t.marketMethod);
    const href = `./token.html?t=${sym(t.symbol)}`;
    const basis = ratio ? footnote('basis-ratio', '2', methodLabel(t.marketMethod))
      : t.marketMethod === 'pool-sol-quote' ? footnote('basis-pool', '1', methodLabel(t.marketMethod)) : '—';
    const stale = t.stale || age.minutes > STALE_AGE_MIN;
    const tr = el('tr', { class: 'click' },
      el('td', { class: 'rank' }, String(index + 1)),
      el('th', { scope: 'row' }, el('a', { href, class: 'token-link' }, t.symbol)),
      el('td', {}, el('div', { class: 'deviation-cell' }, microBar(t.discountPct, limit),
        el('span', { class: `disc ${deviationTone(t.discountPct)}`, title: `${t.symbol} deviation in basis points` }, bps(t.discountPct)))),
      el('td', { class: 'trend' }, sparkline(history.get(t.symbol) ?? [])),
      el('td', {}, num(t.fairRate, 6)),
      el('td', {}, num(t.marketRateInSol, 6), basis),
      el('td', {}, usd(top?.reserveUsd ?? null),
        top ? el('small', { class: 'cell-detail' }, top.dex, thin(t) ? ' · Thin' : '') : null),
      el('td', { class: stale ? 'status' : 'meta' }, t.stale ? 'Stale' : age.text),
    );
    tr.addEventListener('click', (e) => { if (!(e.target as HTMLElement).closest('a')) location.href = href; });
    return tr;
  });
  const table = el('table', { id: 'board', class: 'market-table' },
    tableHead('Rank', 'Token', 'Deviation (bps)', '24h', 'Fair rate (SOL)', 'Market rate (SOL)', 'Pool liquidity', 'Freshness'),
    el('tbody', {}, ...rows));
  app.append(
    el('div', { class: 'section-heading' }, el('h2', {}, 'Market quotes'),
      el('span', { class: 'meta' }, `${lsts.length} liquid staking tokens`)),
    el('p', { class: 'table-hint meta' }, 'Scroll for rates and liquidity →'),
    scrollTable(table, 'LST market quotes'),
    el('div', { class: 'table-notes' },
      el('span', { id: 'basis-pool' }, el('sup', {}, '1'), ' Pool LST/SOL quote.'),
      el('span', { id: 'basis-ratio' }, el('sup', {}, '2'), ' USD ratio (on-chain LST/wSOL or aggregate LST/SOL). Reserve shows the deepest pool for context.'),
      el('span', {}, 'Thin: pool reserve below $50k. Freshness shows snapshot age or a source flagged stale.')),
    el('div', { class: 'cardfoot' }, el('a', { class: 'attr', href: './method.html' }, 'How this is computed'),
      el('a', { class: 'attr', href: './method.html#attest' }, 'Verify on devnet')));

  const dailyPath = latest.reports?.daily ?? `report/${latest.generatedAt.slice(0, 10)}.md`;
  const [findings, report, frozen, errata] = await Promise.all([
    loadFindings(),
    loadReport(latest.reports?.latest),
    loadReport(dailyPath),
    latest.sample ? [] : loadErrata(),
  ]);
  const frozenErratum = errata.find((entry) => entry.affected.includes(`data/${dailyPath}`));
  const findingErrata = new Set<(typeof errata)[number]>();
  if (findings.length) {
    const list = el('div', { id: 'findings' });
    for (const f of findings) {
      const inputs = f.inputs.map((x) => {
        const correction = f.sample ? undefined : errata.find((entry) => entry.affected.some((affected) => {
          const path = affected.startsWith('daily ') ? `data/history/${affected.slice(6)}.json` : affected;
          return findingHref(path) === x.href;
        }));
        if (correction) findingErrata.add(correction);
        return el('a', { class: 'attr', href: x.href, target: '_blank', rel: 'noopener', title: 'Exact input file behind this finding' },
          `Input: ${x.label}`, correction ? erratumBadge() : null);
      });
      list.append(el('div', { class: 'finding' },
        el('div', { class: 'meta' }, f.date, f.sample ? el('span', { class: 'status' }, 'Sample finding') : null),
        el('b', {}, f.title),
        el('p', {}, f.summary),
        el('div', { class: 'links2' },
          ...inputs,
          f.report ? el('a', { class: 'attr', href: f.report, target: '_blank', rel: 'noopener' }, 'Finding memo (text)') : null,
          f.memo ? el('a', { class: 'attr', href: f.memo, target: '_blank', rel: 'noopener' }, 'Devnet attestation') : null))
      );
    }
    app.append(el('h2', {}, 'Findings'), el('div', { class: 'section-body' }, list, ...Array.from(findingErrata, erratumNote)));
  }

  if (report) {
    app.append(el('h2', {}, 'Snapshot report'), el('details', { class: 'report-detail' }, el('summary', {}, 'Read the snapshot report'), el('pre', { class: 'report', id: 'report' }, report.text)),
      el('div', { class: 'cardfoot' },
        el('a', { class: 'attr', href: report.href, target: '_blank', rel: 'noopener' }, 'Snapshot report (text)'),
        copyButton('Copy report', () => report.text)));
  } else {
    app.append(el('p', { class: 'meta' }, 'The report for this snapshot is unavailable.'));
  }
  if (frozen || frozenErratum) {
    app.append(el('h2', {}, 'Daily archive'), el('div', { class: 'section-body' },
      frozenErratum ? erratumNote(frozenErratum) : null,
      frozen ? el('div', { class: 'cardfoot' },
        el('a', { class: 'attr', href: frozen.href, target: '_blank', rel: 'noopener' }, 'Frozen daily report (text)', frozenErratum ? erratumBadge() : null),
        frozenErratum ? copyButton('Copy frozen report', () => erratumReport(frozenErratum, frozen.text)) : null,
      ) : null));
  }
})();
