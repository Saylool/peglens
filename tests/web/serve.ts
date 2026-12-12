// Tiny static server for dist/ with /data/ mapped to the first available data source. Test/QA helper only.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const MIME: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.md': 'text/plain', '.svg': 'image/svg+xml', '.png': 'image/png' };

export function dataDir(): string {
  for (const d of ['data', 'data-fixtures', 'web/dev-sample']) {
    if (fs.existsSync(path.join(root, d, 'latest.json'))) return path.join(root, d);
  }
  throw new Error('no data source with latest.json found');
}

export function serve(port = 0, { data = dataDir(), devFindings = true } = {}): Promise<{ url: string; close: () => void }> {
  const server = http.createServer((req, res) => {
    const u = decodeURIComponent((req.url ?? '/').split('?')[0]);
    let file = u.startsWith('/data/') ? path.join(data, u.slice(6)) : path.join(root, 'dist', u);
    // Dev only: findings fall back to the flagged sample index until lane B writes data/findings/index.json.
    if (devFindings && u.startsWith('/data/findings/') && !fs.existsSync(file)) file = path.join(root, 'web/dev-sample', u.slice(6));
    if (file.endsWith(path.sep) || (fs.existsSync(file) && fs.statSync(file).isDirectory())) file = path.join(file, 'index.html');
    if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404).end('not found'); return; }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => {
    const p = (server.address() as { port: number }).port;
    resolve({ url: `http://127.0.0.1:${p}`, close: () => server.close() });
  }));
}
