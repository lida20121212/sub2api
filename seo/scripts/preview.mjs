import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { resolve, join, extname, sep } from 'node:path';
import { buildSite, root } from './build.mjs';

const args = process.argv.slice(2);
let port = 4173;
if (args.length) {
  if (args.length !== 2 || args[0] !== '--port' || !/^\d+$/u.test(args[1])) {
    console.error('用法：node scripts/preview.mjs [--port 4173]');
    process.exit(1);
  }
  port = Number(args[1]);
  if (port < 1 || port > 65535) { console.error('端口必须在 1–65535 之间。'); process.exit(1); }
}
const result = await buildSite({ preview: true });
const directory = result.outputDir;
const contentTypes = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.xml': 'application/xml; charset=utf-8', '.txt': 'text/plain; charset=utf-8' };
const server = createServer(async (request, response) => {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.setHeader('X-Robots-Tag', 'noindex, nofollow');
  response.setHeader('Cache-Control', 'no-store');
  if (!['GET', 'HEAD'].includes(request.method)) { response.writeHead(405, { Allow: 'GET, HEAD' }); response.end(); return; }
  try {
    const pathname = decodeURIComponent(new URL(request.url, 'http://127.0.0.1').pathname);
    let file = resolve(directory, `.${pathname}`);
    if (file !== directory && !file.startsWith(directory + sep)) throw new Error('Invalid path');
    if ((await stat(file)).isDirectory()) {
      if (!pathname.endsWith('/')) {
        response.writeHead(301, { Location: encodeURI(pathname + '/') });
        response.end();
        return;
      }
      file = join(file, 'index.html');
    }
    const data = await readFile(file);
    response.writeHead(200, { 'Content-Type': contentTypes[extname(file)] || 'application/octet-stream' });
    response.end(request.method === 'HEAD' ? undefined : data);
  } catch {
    response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end(request.method === 'HEAD' ? undefined : '404 Not Found');
  }
});
server.on('error', error => { console.error(`预览启动失败：${error.message}`); process.exitCode = 1; });
server.listen(port, '127.0.0.1', () => console.log(`Local: http://127.0.0.1:${port}/ (preview / noindex)`));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close());
