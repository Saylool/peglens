import { el, scrollTable, tableHead } from './lib';

// The snapshot generator emits headings, paragraphs, bullet lists and one pipe table.
// Build text nodes for everything else, including any HTML in the source file.
export function renderReport(text: string): HTMLElement {
  const body = el('div', { class: 'report', id: 'report' });
  const inline = (line: string) => line.split(/(\*\*[^*]+\*\*)/g)
    .map((part) => part.startsWith('**') && part.endsWith('**') ? el('strong', {}, part.slice(2, -2)) : part);
  const cells = (line: string) => line.slice(1, -1).split('|').map((cell) => cell.trim());
  for (const block of text.trim().split(/\r?\n\s*\r?\n/)) {
    const lines = block.split(/\r?\n/);
    if (block.startsWith('# ')) {
      body.append(el('h3', {}, ...inline(block.slice(2))));
    } else if (lines.every((line) => line.startsWith('- '))) {
      body.append(el('ul', {}, ...lines.map((line) => el('li', {}, ...inline(line.slice(2))))));
    } else if (lines.length > 2 && lines.every((line) => line.startsWith('|') && line.endsWith('|'))
      && cells(lines[1]).every((cell) => /^:?-{3,}:?$/.test(cell))) {
      const rows = lines.slice(2).map((line) => {
        const [token, ...values] = cells(line);
        return el('tr', {}, el('th', { scope: 'row' }, ...inline(token)), ...values.map((value) => el('td', {}, ...inline(value))));
      });
      body.append(scrollTable(el('table', {}, tableHead(...cells(lines[0])), el('tbody', {}, ...rows)), 'Snapshot market quotes'));
    } else {
      body.append(el('p', {}, ...inline(lines.join(' '))));
    }
  }
  return body;
}
