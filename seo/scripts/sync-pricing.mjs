import { readFile, writeFile, rename, rm } from 'node:fs/promises';
import { dirname, basename, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomBytes } from 'node:crypto';
import { validatePricingSnapshot } from './pricing.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export function pricingEndpoint(apiBaseUrl) {
  let base;
  try { base = new URL(apiBaseUrl); } catch { throw new Error('apiBaseUrl 必须是有效 HTTPS 根地址。'); }
  if (base.protocol !== 'https:' || base.username || base.password || base.pathname !== '/' || base.search || base.hash) throw new Error('报价同步只允许无凭据、无查询参数的 HTTPS API 根地址。');
  return new URL('/api/v1/public-pricing', base.origin).href;
}
async function readResponse(response) {
  if (!response.body) throw new Error('公开报价响应为空。');
  const reader = response.body.getReader();
  let size = 0;
  const chunks = [];
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 1024 * 1024) throw new Error('公开报价响应超过允许大小。');
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
export async function syncPricing({ configPath = join(root, 'site.config.json'), snapshotPath = join(root, 'pricing.snapshot.json'), fetchImpl = globalThis.fetch, timeoutMs = 10000 } = {}) {
  const config = JSON.parse(await readFile(configPath, 'utf8'));
  const endpoint = pricingEndpoint(config.apiBaseUrl);
  const response = await fetchImpl(endpoint, { method: 'GET', headers: { Accept: 'application/json' }, credentials: 'omit', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`公开报价读取失败（HTTP ${response.status}）；旧快照保留。`);
  const envelope = await readResponse(response);
  if (!envelope || typeof envelope !== 'object' || !Object.prototype.hasOwnProperty.call(envelope, 'data') || (envelope.code !== undefined && envelope.code !== 0 && envelope.code !== 200)) throw new Error('公开报价响应不是成功的数据包装；旧快照保留。');
  const snapshot = validatePricingSnapshot(envelope.data);
  const temporary = join(dirname(snapshotPath), '.' + basename(snapshotPath) + '.tmp-' + randomBytes(8).toString('hex'));
  try {
    await writeFile(temporary, JSON.stringify(snapshot, null, 2) + '\n', { encoding: 'utf8', flag: 'wx' });
    await rename(temporary, snapshotPath);
  } finally { await rm(temporary, { force: true }); }
  return { snapshot, endpoint, snapshotPath };
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    if (process.argv.length > 2) throw new Error('同步脚本不接受 URL 或鉴权参数；请使用 site.config.json 的 apiBaseUrl。');
    const result = await syncPricing();
    console.log(`已同步公开报价：${result.snapshot.checked_at}，${result.snapshot.models.length} 个请求模型；请重新构建后发布。`);
  } catch (error) { console.error(`价格同步失败：${error.message}`); process.exitCode = 1; }
}