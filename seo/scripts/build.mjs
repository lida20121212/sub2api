import { readFile, writeFile, mkdir, copyFile, rm } from 'node:fs/promises';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isIP } from 'node:net';

export const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const textKeys = ['brandName', 'pageTitle', 'description', 'pricingNote'];
export const escapeHtml = value => String(value).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
const cleanText = (value, key) => {
  if (typeof value !== 'string' || !value.trim() || /[\u0000-\u001f\u007f]/u.test(value)) throw new Error(`${key} 必须是非空、无控制字符的字符串。`);
  return value.trim();
};
const webUrl = (value, key, secure = false) => {
  if (typeof value !== 'string' || !value || /[\s\u0000-\u001f\u007f]/u.test(value)) throw new Error(`${key} 必须是完整 URL。`);
  let url;
  try { url = new URL(value); } catch { throw new Error(`${key} 不是有效 URL。`); }
  if (!['http:', 'https:'].includes(url.protocol) || (secure && url.protocol !== 'https:') || url.username || url.password) throw new Error(`${key} 仅允许${secure ? ' HTTPS' : ' HTTP/HTTPS'} 且不能含用户名或密码。`);
  return url;
};
export function validateConfig(input, preview = false) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('配置必须为 JSON 对象。');
  const config = {};
  for (const key of textKeys) config[key] = cleanText(input[key], key);
  config.googleSiteVerification = input.googleSiteVerification === undefined || input.googleSiteVerification === '' ? '' : cleanText(input.googleSiteVerification, 'googleSiteVerification');
  config.consoleUrl = webUrl(input.consoleUrl, 'consoleUrl').href;
  config.apiBaseUrl = '';
  if (input.apiBaseUrl !== '') {
    const api = webUrl(input.apiBaseUrl, 'apiBaseUrl', true);
    if (api.search || api.hash) throw new Error('apiBaseUrl 不能含 query 或 hash。');
    if (/\/v1(?:\/messages)?\/?$/iu.test(api.pathname)) throw new Error('apiBaseUrl 不应以 /v1 或 /v1/messages 结尾；本页 cURL 示例会自行追加 /v1/messages，请填写基础地址。');
    config.apiBaseUrl = api.href.replace(/\/$/u, '');
  }
  config.siteUrl = '';
  if (!preview) {
    const site = webUrl(input.siteUrl, 'siteUrl', true);
    if (site.pathname !== '/' || site.search || site.hash) throw new Error('siteUrl 必须是 HTTPS 根域名，不能含子路径、query 或 hash。');
    const host = site.hostname.toLowerCase();
    const reserved = /(^|\.)(example\.(com|org|net)|localhost|invalid|test|example|local)$/u.test(host) || /(^|[.-])(your|placeholder|changeme)([.-]|$)/u.test(host) || host === 'yourdomain.com';
    if (reserved || isIP(host.replace(/^\[|\]$/gu, '')) || !host.includes('.') || host.length > 253 || host.split('.').some(label => !/^(?!-)[a-z0-9-]{1,63}(?<!-)$/u.test(label))) throw new Error('siteUrl 必须替换为真实正式域名；不接受 IP 或示例域名。');
    config.siteUrl = site.origin;
  }
  const contact = input.contact;
  if (!contact || typeof contact !== 'object' || Array.isArray(contact)) throw new Error('contact 必须是包含 label / href 的对象。');
  config.contact = { label: cleanText(contact.label, 'contact.label'), href: '' };
  if (typeof contact.href !== 'string') throw new Error('contact.href 必须是字符串，可留空。');
  if (contact.href) {
    if (/^mailto:[^\s?<>]+@[^\s?<>]+$/u.test(contact.href) || /^tel:\+?[0-9 ()-]{3,}$/u.test(contact.href)) config.contact.href = contact.href;
    else config.contact.href = webUrl(contact.href, 'contact.href').href;
  }
  return config;
}

export const defaultOutputDirectory = (preview, base = root) => join(base, preview ? 'dist-preview' : 'dist');

export async function buildSite({ configPath = join(root, 'site.config.json'), outputDir, preview = false } = {}) {
  outputDir ??= defaultOutputDirectory(preview);
  const config = validateConfig(JSON.parse(await readFile(configPath, 'utf8')), preview);
  const template = await readFile(join(root, 'src', 'index.html'), 'utf8');
  const apiOrigin = config.apiBaseUrl || 'https://YOUR_API_HOST';
  const shellQuote = value => "'" + value.replace(/'/gu, "'\\''") + "'";
  const snippet = [
    "export API_KEY='替换为你的服务密钥'",
    "export MODEL_ID='替换为控制台可用的模型 ID'",
    '',
    `curl ${shellQuote(`${apiOrigin}/v1/messages`)} \\`,
    '  -H "x-api-key: ${API_KEY}" \\',
    "  -H 'anthropic-version: 2023-06-01' \\",
    "  -H 'content-type: application/json' \\",
    '  --data @- <<JSON',
    '{',
    '  "model": "${MODEL_ID}",',
    '  "max_tokens": 128,',
    '  "messages": [{"role": "user", "content": "Hello"}]',
    '}',
    'JSON'
  ].join('\n');
  const canonical = preview ? '' : `<link rel="canonical" href="${escapeHtml(config.siteUrl)}/">\n  <meta property="og:url" content="${escapeHtml(config.siteUrl)}/">`;
  const verification = config.googleSiteVerification ? `<meta name="google-site-verification" content="${escapeHtml(config.googleSiteVerification)}">` : '';
  const website = preview ? null : { '@context': 'https://schema.org', '@type': 'WebSite', name: config.brandName, url: `${config.siteUrl}/`, inLanguage: 'zh-CN' };
  const serializedWebsite = website ? JSON.stringify(website).replace(/[<\u2028\u2029]/gu, character => String.fromCharCode(92) + 'u' + character.charCodeAt(0).toString(16).padStart(4, '0')) : '';
  const structuredData = website ? `<script type="application/ld+json">${serializedWebsite}</script>` : '';
  const contactMarkup = config.contact.href ? `<a href="${escapeHtml(config.contact.href)}">${escapeHtml(config.contact.label)}</a>` : `<span>${escapeHtml(config.contact.label)}</span>`;
  const values = Object.fromEntries(textKeys.map(key => [key, escapeHtml(config[key])]));
  Object.assign(values, { consoleUrl: escapeHtml(config.consoleUrl), contactMarkup, canonical, verification, structuredData, apiBaseExample: escapeHtml(apiOrigin), apiBaseLabel: config.apiBaseUrl ? '已配置的基础地址' : '示例地址，需替换', robots: preview ? 'noindex, nofollow' : 'index, follow', snippet: escapeHtml(snippet), exampleLabel: config.apiBaseUrl ? '请求结构示例' : '示例地址 · 请先替换为 HTTPS 接口地址', previewNotice: preview ? '<div class="preview-notice" role="note">页面预览 · 品牌、域名、价格与联系方式可替换；此版本不参与搜索收录。</div>' : '' });
  const html = template.replace(/\{\{([a-zA-Z]+)\}\}/gu, (_, key) => {
    if (!(key in values)) throw new Error(`未知模板变量：${key}`);
    return values[key];
  });
  if (/\{\{[a-zA-Z]+\}\}/u.test(html)) throw new Error('模板变量未完全替换。');
  await mkdir(join(outputDir, 'assets'), { recursive: true });
  await writeFile(join(outputDir, 'index.html'), html);
  for (const asset of ['styles.css', 'app.js', 'favicon.svg']) await copyFile(join(root, 'assets', asset), join(outputDir, 'assets', asset));
  await writeFile(join(outputDir, 'robots.txt'), preview ? 'User-agent: *\nAllow: /\n' : `User-agent: *\nAllow: /\nSitemap: ${config.siteUrl}/sitemap.xml\n`);
  if (preview) await rm(join(outputDir, 'sitemap.xml'), { force: true });
  else await writeFile(join(outputDir, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${escapeHtml(config.siteUrl)}/</loc></url></urlset>\n`);
  return { outputDir, preview, siteUrl: config.siteUrl };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    const flags = process.argv.slice(2);
    if (flags.some(flag => flag !== '--preview')) throw new Error('仅支持 --preview 参数。');
    const result = await buildSite({ preview: flags.includes('--preview') });
    console.log(`${result.preview ? '预览构建完成（noindex）' : '正式构建完成'}：${result.outputDir}`);
  } catch (error) { console.error(`构建失败：${error.message}`); process.exitCode = 1; }
}
