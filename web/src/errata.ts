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

export const erratumBadge = () => el('span', { class: 'tag erratum' }, 'erratum');

const fixUrl = (erratum: Erratum) => `https://github.com/Saylool/peglens/commit/${erratum.fixCommit}`;

export function erratumNote(erratum: Erratum): HTMLElement {
  return el('aside', { class: 'erratum-note', role: 'note' },
    el('p', {}, erratumBadge(), ' ', el('time', { datetime: erratum.date }, erratum.date)),
    el('p', {}, erratum.summary),
    el('a', { class: 'attr', href: fixUrl(erratum), target: '_blank', rel: 'noopener' }, 'Venue selection fix'),
  );
}

export function erratumReport(erratum: Erratum, text: string): string {
  return `Erratum (${erratum.date})\n${erratum.summary}\nVenue selection fix: ${fixUrl(erratum)}\n\n${text}`;
}
