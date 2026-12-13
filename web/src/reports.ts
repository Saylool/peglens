import { $, el, loadLatest, loadReport, nav, footer, copyButton, sampleBanner, loadFindings, findingHref, pageHeading, snapshotMeta, loadArchive, loadAttest } from './lib';
import { erratumBadge, erratumNote, erratumReport, loadErrata } from './errata';
import { headerProof, loadProof } from './proof';
import { buildReport } from '../../src/core/report';
import { renderReport } from './report-markdown';
import { exitCosts } from './insight';

nav('reports');
footer(null);
const app = $('#app');

(async () => {
  const [latest, findings, errata] = await Promise.all([
    loadLatest().catch(() => null), loadFindings(), loadErrata(),
  ]);
  const dailyPath = latest?.reports?.daily ?? (latest ? `report/${latest.generatedAt.slice(0, 10)}.md` : undefined);
  const proofIndex = loadAttest();
  const [report, frozen, dates, attestationIndex] = await Promise.all([
    loadReport(latest?.reports?.latest), loadReport(dailyPath),
    latest?.sample ? [] : loadArchive(), proofIndex,
  ]);
  const corrections = latest?.sample ? [] : errata;
  const reportText = report && latest && !latest.sample ? buildReport(latest) : report?.text;
  const attestations = latest?.sample ? [] : attestationIndex.items;
  const latestDay = dailyPath?.match(/^report\/(\d{4}-\d{2}-\d{2})\.md$/)?.[1];
  const archiveDays = [...new Set([...dates, ...attestations.map((proof) => proof.date), ...(frozen && latestDay ? [latestDay] : [])])]
    .filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(date)).sort().reverse();
  const visibleFindings = findings.filter((f) => f.sample === Boolean(latest?.sample));

  app.replaceChildren(sampleBanner(latest) ?? '',
    pageHeading('Reports', 'Snapshot reports, daily archives and their supporting data.', latest ? snapshotMeta(latest) : null),
    el('section', { class: 'report-panel', 'aria-labelledby': 'report-title' },
      el('h2', { id: 'report-title' }, 'Snapshot report'),
      reportText ? el('details', { class: 'report-detail', open: '' },
        el('summary', {}, 'Read the snapshot report'), renderReport(reportText)) : null,
      report && reportText ? el('div', { class: 'cardfoot' },
        el('a', { class: 'attr', href: report.href, target: '_blank', rel: 'noopener' },
          report.text === reportText ? 'Snapshot report (text)' : 'Original snapshot report (text)'),
        copyButton('Copy report', () => reportText)) : el('p', { class: 'meta' }, 'The report for this snapshot is unavailable.')),
    el('section', { class: 'report-panel', 'aria-labelledby': 'archive-title' },
      el('h2', { id: 'archive-title' }, 'Daily archive'),
      ...archiveDays.map((date) => {
        const path = `report/${date}.md`;
        const correction = corrections.find((entry) => entry.affected.includes(`data/${path}`));
        const memos = attestations.filter((proof) => proof.date === date).flatMap((proof) => [proof, ...(proof.previous ?? [])]);
        return el('article', { class: 'finding', 'data-archive-date': date },
          el('b', {}, el('time', { datetime: date }, date), correction ? erratumBadge() : null),
          correction ? erratumNote(correction, false) : null,
          el('div', { class: 'cardfoot' },
            el('a', { class: 'attr', href: findingHref(path)!, target: '_blank', rel: 'noopener' }, 'Frozen daily report (text)'),
            !latest?.sample ? el('a', { class: 'attr', href: findingHref(`history/${date}.json`)!, target: '_blank', rel: 'noopener' }, 'Frozen daily data (JSON)') : null,
            copyButton('Copy frozen report', async () => {
              const entry = date === latestDay ? frozen : await loadReport(path);
              return entry && correction ? erratumReport(correction, entry.text) : entry?.text ?? null;
            }),
            ...memos.map((memo, i) => el('a', { class: 'attr', href: memo.explorerUrl, target: '_blank', rel: 'noopener' },
              `Devnet memo · ${date}${i > 0 ? ` (${i + 1})` : ''}`))));
      }),
      archiveDays.length ? el('a', { class: 'attr', href: './method.html#attest' }, 'How to verify a daily snapshot')
        : el('p', { class: 'meta' }, 'No frozen daily report available.')),
    el('section', { class: 'report-panel', 'aria-labelledby': 'findings-title' },
      el('h2', { id: 'findings-title' }, '24 h findings'),
      visibleFindings.length ? el('div', { id: 'findings' }, ...visibleFindings.map((f) => {
        const proofs = f.attestations.map((proof, i) => el('a', {
          class: 'attr', href: proof.explorerUrl, target: '_blank', rel: 'noopener',
          ...(proof.signature === f.primarySignature ? { 'data-primary-attestation': '' } : {}),
        }, `Devnet attestation · ${proof.date}${f.attestations.slice(0, i).some((other) => other.date === proof.date) ? ' · Additional memo' : ''}${proof.dailySha256Matches ? '' : ' · Hash mismatch'}`));
        const primary = proofs.find((link) => link.hasAttribute('data-primary-attestation'));
        const sources = [
          ...f.inputs.map(({ href, label }) => el('a', { class: 'attr', href, target: '_blank', rel: 'noopener' },
            label.endsWith('.json') ? 'Frozen daily data (JSON)' : 'Frozen daily report (text)')),
          ...proofs.filter((link) => link !== primary),
        ];
        const status = f.sample ? 'Sample finding' : f.lowVolume ? 'Low-volume pool, below current floor'
          : f.qualifies ? null : 'Recorded before per-sample volume screening';
        const caveat = f.lowVolume ? 'The byreal pool reported about $1.1k in 24 h volume in the 13 Dec review snapshot.'
          : !f.qualifies && !f.sample ? 'Historical comparisons use the pool screen in place when they were published.' : null;
        return el('article', { class: 'finding', id: f.id, tabindex: '-1' },
          el('div', { class: 'finding-meta meta' }, f.date, status ? el('span', { class: 'status' }, status) : null),
          el('h3', {}, f.title),
          f.symbol === 'mSOL' ? exitCosts() : null,
          el('p', {}, f.summary),
          f.comparison ? el('p', {}, f.comparison) : null,
          caveat ? el('p', { class: 'meta' }, caveat) : null,
          el('div', { class: 'cardfoot' },
            copyButton('Copy finding', async () => {
              const entry = f.report ? await loadReport(f.report) : null;
              const text = entry?.text ?? [f.title, f.summary, f.comparison].filter(Boolean).join('\n\n');
              return status ? [status, caveat, text].filter(Boolean).join('\n\n') : text;
            }),
            f.json ? el('a', { class: 'attr', href: f.json, target: '_blank', rel: 'noopener' }, 'Finding JSON') : null,
            f.report ? el('a', { class: 'attr', href: f.report, target: '_blank', rel: 'noopener' }, 'Finding memo (text)') : null,
            primary ?? null),
          sources.length ? el('details', { class: 'finding-sources' },
            el('summary', {}, `Sources (${sources.length})`), el('div', { class: 'links2' }, ...sources)) : null);
      })) : el('p', { class: 'meta' }, 'No 24 h findings have been published.')));
  footer(latest);
  const followFinding = (focus: boolean) => {
    $('.finding[data-linked]')?.removeAttribute('data-linked');
    const finding = visibleFindings.find((item) => item.permalink.endsWith(location.hash) && location.hash);
    if (!finding) return;
    const target = document.getElementById(finding.id);
    if (!target) return;
    target.dataset.linked = '';
    target.scrollIntoView();
    if (focus) target.focus({ preventScroll: true });
  };
  followFinding(true);
  window.addEventListener('hashchange', () => followFinding(true));
  if (latest) void headerProof(latest, loadProof(latest, proofIndex)).then(() => followFinding(false));
})();
