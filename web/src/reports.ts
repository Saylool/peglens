import { $, el, loadLatest, loadReport, nav, footer, copyButton, sampleBanner, loadFindings, findingHref, pageHeading, snapshotMeta, loadArchive, loadAttest } from './lib';
import { erratumBadge, erratumNote, erratumReport, loadErrata } from './errata';
import { headerProof, loadProof } from './proof';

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
  const attestations = latest?.sample ? [] : attestationIndex.items;
  const latestDay = dailyPath?.match(/^report\/(\d{4}-\d{2}-\d{2})\.md$/)?.[1];
  const archiveDays = [...new Set([...dates, ...attestations.map((proof) => proof.date), ...(frozen && latestDay ? [latestDay] : [])])]
    .filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(date)).sort().reverse();
  const visibleFindings = findings.filter((f) => f.sample === Boolean(latest?.sample));

  app.replaceChildren(sampleBanner(latest) ?? '',
    pageHeading('Reports', 'Snapshot reports, daily archives and their supporting data.', latest ? snapshotMeta(latest) : null),
    el('section', { class: 'report-panel', 'aria-labelledby': 'report-title' },
      el('h2', { id: 'report-title' }, 'Snapshot report'),
      report ? el('details', { class: 'report-detail', open: '' },
        el('summary', {}, 'Read the snapshot report'), el('pre', { class: 'report', id: 'report', tabindex: '0' }, report.text)) : null,
      report ? el('div', { class: 'cardfoot' },
        el('a', { class: 'attr', href: report.href, target: '_blank', rel: 'noopener' }, 'Snapshot report (text)'),
        copyButton('Copy report', () => report.text)) : el('p', { class: 'meta' }, 'The report for this snapshot is unavailable.')),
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
            correction ? copyButton('Copy frozen report', async () => {
              const entry = date === latestDay ? frozen : await loadReport(path);
              return entry ? erratumReport(correction, entry.text) : null;
            }) : null,
            ...memos.map((memo, i) => el('a', { class: 'attr', href: memo.explorerUrl, target: '_blank', rel: 'noopener' },
              `Devnet memo · ${date}${i > 0 ? ` (${i + 1})` : ''}`))));
      }),
      archiveDays.length ? el('a', { class: 'attr', href: './method.html#attest' }, 'How to verify a daily snapshot')
        : el('p', { class: 'meta' }, 'No frozen daily report available.')),
    el('section', { class: 'report-panel', 'aria-labelledby': 'findings-title' },
      el('h2', { id: 'findings-title' }, '24 h findings'),
      visibleFindings.length ? el('div', { id: 'findings' }, ...visibleFindings.map((f) => {
        const links = f.inputs.map((x) => {
          const corrected = corrections.some((entry) => entry.affected.some((affected) => {
            const path = affected.startsWith('daily ') ? `data/history/${affected.slice(6)}.json` : affected;
            return findingHref(path) === x.href;
          }));
          return el('a', { class: 'attr', href: x.href, target: '_blank', rel: 'noopener' },
            `Input: ${x.label}`, corrected ? erratumBadge() : null);
        });
        return el('article', { class: 'finding', id: f.id, tabindex: '-1' },
          el('div', { class: 'meta' }, f.date, f.sample ? el('span', { class: 'status' }, 'Sample finding') : null),
          el('b', {}, f.title),
          el('p', {}, f.summary),
          f.comparison ? el('p', {}, f.comparison) : null,
          el('div', { class: 'links2' }, ...links,
            f.json ? el('a', { class: 'attr', href: f.json, target: '_blank', rel: 'noopener' }, 'Finding JSON') : null,
            f.report ? el('a', { class: 'attr', href: f.report, target: '_blank', rel: 'noopener' }, 'Finding memo (text)') : null,
            ...f.attestations.map((proof, i) => el('a', {
              class: 'attr', href: proof.explorerUrl, target: '_blank', rel: 'noopener',
              ...(proof.signature === f.primarySignature ? { 'data-primary-attestation': '' } : {}),
            }, `Devnet attestation · ${proof.date}${f.attestations.slice(0, i).some((other) => other.date === proof.date) ? ' · Additional memo' : ''}${proof.dailySha256Matches ? '' : ' · Hash mismatch'}`))));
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
