import { el } from './lib';

interface Erratum {
  date: string;
  affected: string[];
  tokens: string[];
  summary: string;
  fixCommit: string;
}

export async function loadErrata(): Promise<Erratum[]> {
  const response = await fetch('./errata.json', { cache: 'no-cache' }).catch(() => null);
  if (!response?.ok) return [];
  const entries: unknown = await response.json().catch(() => null);
  return Array.isArray(entries) ? entries as Erratum[] : [];
}

export const erratumBadge = () => el('span', { class: 'tag erratum' }, 'Erratum');

const fixUrl = (erratum: Erratum) => `https://github.com/Saylool/peglens/commit/${erratum.fixCommit}`;

export function erratumNote(erratum: Erratum, showDate = true): HTMLElement {
  return el('details', { class: 'erratum-note' },
    el('summary', {}, ...(showDate ? [erratumBadge(), ' ', el('time', { datetime: erratum.date }, erratum.date), ' · '] : []), 'Venue prices corrected'),
    el('p', {}, erratum.summary),
    el('a', { class: 'attr', href: fixUrl(erratum), target: '_blank', rel: 'noopener' }, 'Venue selection fix'),
  );
}

export function erratumReport(erratum: Erratum, text: string): string {
  return `Erratum (${erratum.date})\n${erratum.summary}\nVenue selection fix: ${fixUrl(erratum)}\n\n${text}`;
}
