import { $, el, loadLatest, loadReport, nav, footer, copyButton, sampleBanner, loadFindings, findingHref, pageHeading, snapshotMeta } from './lib';
import { erratumBadge, erratumNote, erratumReport, loadErrata } from './errata';
import { headerProof } from './proof';

nav('reports');
footer(null);
const app = $('#app');

(async () => {
  const [latest, findings, errata] = await Promise.all([
    loadLatest().catch(() => null), loadFindings(), loadErrata(),
  ]);
  const dailyPath = latest?.reports?.daily ?? (latest ? `report/${latest.generatedAt.slice(0, 10)}.md` : undefined);
  const [report, frozen] = await Promise.all([loadReport(latest?.reports?.latest), loadReport(dailyPath)]);
  const corrections = latest?.sample ? [] : errata;
  const frozenErratum = corrections.find((entry) => entry.affected.includes(`data/${dailyPath}`));
  const visibleFindings = findings.filter((f) => f.sample === Boolean(latest?.sample));

  app.replaceChildren(sampleBanner(latest) ?? '',
    pageHeading('Reports', 'Snapshot reports, daily archives and their supporting data.', latest ? snapshotMeta(latest) : null),
    el('section', { class: 'report-panel', 'aria-labelledby': 'report-title' },
      el('h2', { id: 'report-title' }, 'Snapshot report'),
      report ? el('details', { class: 'report-detail' },
        el('summary', {}, 'Read the snapshot report'), el('pre', { class: 'report', id: 'report' }, report.text)) : null,
      report ? el('div', { class: 'cardfoot' },
        el('a', { class: 'attr', href: report.href, target: '_blank', rel: 'noopener' }, 'Snapshot report (text)'),
        copyButton('Copy report', () => report.text)) : el('p', { class: 'meta' }, 'The report for this snapshot is unavailable.')),
    el('section', { class: 'report-panel', 'aria-labelledby': 'archive-title' },
      el('h2', { id: 'archive-title' }, 'Daily archive'),
      ...corrections.map(erratumNote),
      frozen ? el('div', { class: 'cardfoot' },
        el('a', { class: 'attr', href: frozen.href, target: '_blank', rel: 'noopener' }, 'Frozen daily report (text)', frozenErratum ? erratumBadge() : null),
        frozenErratum ? copyButton('Copy frozen report', () => erratumReport(frozenErratum, frozen.text)) : null,
        el('a', { class: 'attr', href: './method.html#attest' }, 'Verify the daily snapshot'))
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
          el('div', { class: 'links2' }, ...links,
            f.json ? el('a', { class: 'attr', href: f.json, target: '_blank', rel: 'noopener' }, 'Finding JSON') : null,
            f.report ? el('a', { class: 'attr', href: f.report, target: '_blank', rel: 'noopener' }, 'Finding memo (text)') : null,
            f.memo ? el('a', { class: 'attr', href: f.memo, target: '_blank', rel: 'noopener' }, 'Devnet attestation') : null));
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
  if (latest) void headerProof(latest).then(() => followFinding(false));
})();
