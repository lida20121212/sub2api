import { readFile, writeFile, mkdir, copyFile, rm } from 'node:fs/promises';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isIP } from 'node:net';
import { createHash } from 'node:crypto';
import { loadPricingSnapshot, renderPricingSnapshot } from './pricing.mjs';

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
  const register = webUrl(input.registerUrl ?? new URL('/register', config.consoleUrl).href, 'registerUrl', true);
  if (register.search || register.hash) throw new Error('registerUrl 不能含 query 或 hash。');
  config.registerUrl = register.href;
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
  if (input.analytics !== undefined && (!input.analytics || typeof input.analytics !== 'object' || Array.isArray(input.analytics) || typeof input.analytics.enabled !== 'boolean')) throw new Error('analytics 必须是包含布尔 enabled 的对象。');
  config.analytics = { enabled: input.analytics?.enabled === true };
  return config;
}

export const defaultOutputDirectory = (preview, base = root) => join(base, preview ? 'dist-preview' : 'dist');

export const pages = [
  { path: '/', template: 'index.html', label: '首页' },
  { path: '/pricing/', template: 'pricing.html', label: 'Claude API 公开价格', title: 'Claude API 中转价格：输入输出与缓存分档计费', description: '查看桥路 API 已核验公开标准分组的 Claude API 中转报价快照：精确请求模型 ID、输入侧上下文档位、输入输出与各类缓存 USD/百万 Token 单价，以及核价时间和适用范围。', summary: '按实际公开分组核对输入、输出、缓存与上下文档位。', action: '查看价格' },
  { path: '/guides/claude-code/', template: 'claude-code.html', label: 'Claude Code 安装与中转配置', title: 'Claude Code 安装与中转 API 配置教程', description: '从 Windows PowerShell、CMD 到 macOS/Linux 的 Claude Code 安装教程，说明 API Key 配置、Base URL、用户 settings.json、实际调用验证与 Not logged in、401/403/404/429 排错。', summary: '安装 CLI，配置中转地址与 API Key，验证实际回复并排查登录和请求错误。' },
  { path: '/guides/base-url/', template: 'base-url.html', label: 'Claude API Base URL 怎么填', title: 'Claude API Base URL 怎么填：根地址与 /v1/messages', description: '分清 Claude API 根地址、Base URL 与 /v1/messages 完整路径，了解客户端追加路径的差异，用最小 cURL 请求检查密钥、模型 ID 和响应。', summary: '分清根地址与请求路径，发送一条最小 HTTP 请求。' },
  { path: '/guides/usdt-trc20-recharge/', template: 'usdt-trc20-recharge.html', label: '桥路 API USDT TRC20 充值', title: 'Claude API 中转充值：USDT TRC20 金额与到账', description: '使用桥路 API 的 Claude API 中转或 Claude Code 接入前，核对 USDT TRC20 充值流程、10 USDT 最低面额与完整应付金额的区别、随机尾数、COMPLETED 状态及充值后创建平台 API Key 的步骤。', summary: '核对网络、精确金额与订单状态，避免重复支付。' }
];

const shellQuote = value => "'" + value.replace(/'/gu, "'\\''") + "'";
const powershellQuote = value => "'" + value.replace(/'/gu, "''") + "'";
const serializeJson = value => JSON.stringify(value).replace(/[<\u2028\u2029]/gu, character => String.fromCharCode(92) + 'u' + character.charCodeAt(0).toString(16).padStart(4, '0'));
const render = (template, values) => template.replace(/\{\{([a-zA-Z]+)\}\}/gu, (_, key) => {
  if (!(key in values)) throw new Error(`未知模板变量：${key}`);
  return values[key];
});
const cards = list => `<div class="guide-grid">${list.map(page => `<a class="guide-card" href="${page.path}"><h3>${escapeHtml(page.label)}</h3><p>${escapeHtml(page.summary)}</p><span class="text-link">${escapeHtml(page.action || '阅读指南')}</span></a>`).join('')}</div>`;
const codePanel = (label, code, hint = '先替换示例参数') => `<div class="code-panel"><div class="code-toolbar"><span class="mono">${escapeHtml(label)}</span><button type="button" data-copy>复制示例</button></div><pre tabindex="0" aria-label="${escapeHtml(label)} 配置示例"><code>${escapeHtml(code)}</code></pre><div class="code-footer"><span>${escapeHtml(hint)}</span><span class="copy-status" role="status" aria-live="polite"></span></div></div>`;

export async function buildSite({ configPath = join(root, 'site.config.json'), pricingSnapshotPath = join(root, 'pricing.snapshot.json'), outputDir, preview = false } = {}) {
  outputDir ??= defaultOutputDirectory(preview);
  const config = validateConfig(JSON.parse(await readFile(configPath, 'utf8')), preview);
  const pricingSnapshot = await loadPricingSnapshot(pricingSnapshotPath, { preview });
  const pricingQuote = renderPricingSnapshot(pricingSnapshot);
  const layout = await readFile(join(root, 'src', 'layout.html'), 'utf8');
  const tracking = !preview && config.analytics.enabled;
  const assetVersions = Object.fromEntries(await Promise.all(['styles.css', 'app.js', ...(tracking ? ['attribution.js'] : [])].map(async file => [file, createHash('sha256').update(await readFile(join(root, 'assets', file))).digest('hex').slice(0, 12)])));
  const apiOrigin = config.apiBaseUrl || 'https://YOUR_API_HOST';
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
  const httpPowershell = [
    "$API_KEY = 'YOUR_API_KEY_FROM_CONSOLE'",
    "$MODEL_ID = 'YOUR_MODEL_ID_FROM_CONSOLE'",
    '',
    '$requestBody = @{',
    '  model = $MODEL_ID',
    '  max_tokens = 128',
    "  messages = @(@{ role = 'user'; content = 'Hello' })",
    '} | ConvertTo-Json -Depth 5',
    '',
    '$requestParams = @{',
    `  Uri = ${powershellQuote(`${apiOrigin}/v1/messages`)}`,
    "  Method = 'Post'",
    '  Headers = @{',
    "    'x-api-key' = $API_KEY",
    "    'anthropic-version' = '2023-06-01'",
    '  }',
    "  ContentType = 'application/json; charset=utf-8'",
    '  Body = [System.Text.Encoding]::UTF8.GetBytes($requestBody)',
    '  TimeoutSec = 60',
    '  UseBasicParsing = $true',
    '}',
    '$response = Invoke-RestMethod @requestParams',
    '$response | ConvertTo-Json -Depth 10'
  ].join('\n');
  const verification = config.googleSiteVerification ? `<meta name="google-site-verification" content="${escapeHtml(config.googleSiteVerification)}">` : '';
  const contactMarkup = config.contact.href ? `<a href="${escapeHtml(config.contact.href)}">${escapeHtml(config.contact.label)}</a>` : '';
  const values = Object.fromEntries(textKeys.map(key => [key, escapeHtml(config[key])]));
  const credentials = "YOUR_API_KEY_FROM_CONSOLE";
  const model = "YOUR_MODEL_ID_FROM_CONSOLE";
  // CMD expansion depends on shell options; only insert a URL with literal-safe characters.
  // Other valid URL forms remain supported in the HTTP, bash and PowerShell examples.
  const cmdSafe = /^https:\/\/[a-z\d.-]+(?::\d+)?(?:\/[a-z\d._~/-]*)?$/iu.test(apiOrigin);
  const cmdBase = cmdSafe ? apiOrigin : 'https://YOUR_API_HOST';
  const powershell = ["Remove-Item Env:ANTHROPIC_API_KEY -ErrorAction SilentlyContinue", `$env:ANTHROPIC_BASE_URL = ${powershellQuote(apiOrigin)}`, `$env:ANTHROPIC_AUTH_TOKEN = '${credentials}'`, `$env:ANTHROPIC_MODEL = '${model}'`, 'claude'].join('\n');
  const cmd = ['set "ANTHROPIC_API_KEY="', `set "ANTHROPIC_BASE_URL=${cmdBase}"`, `set "ANTHROPIC_AUTH_TOKEN=${credentials}"`, `set "ANTHROPIC_MODEL=${model}"`, 'claude'].join('\n');
  const bash = ['unset ANTHROPIC_API_KEY', `export ANTHROPIC_BASE_URL=${shellQuote(apiOrigin)}`, `export ANTHROPIC_AUTH_TOKEN='${credentials}'`, `export ANTHROPIC_MODEL='${model}'`, 'claude'].join('\n');
  const settings = JSON.stringify({ env: { ANTHROPIC_BASE_URL: apiOrigin, ANTHROPIC_AUTH_TOKEN: credentials, ANTHROPIC_MODEL: model } }, null, 2);
  Object.assign(values, {
    installPowershellCode: codePanel('PowerShell 原生安装', 'irm https://claude.ai/install.ps1 | iex', '仅在 PowerShell 中执行'),
    installWingetCode: codePanel('Windows WinGet 安装', 'winget install Anthropic.ClaudeCode', 'CMD / PowerShell，选一种安装方式'),
    installBashCode: codePanel('macOS / Linux 原生安装', 'curl -fsSL https://claude.ai/install.sh | bash', '在对应系统的终端执行'),
    updateWingetCode: codePanel('WinGet 更新', 'winget upgrade Anthropic.ClaudeCode', '仅用于通过 WinGet 安装的版本；先退出 CLI'),
    installCheckCode: codePanel('安装检查', 'claude --version\nclaude doctor', '在安装后新开的终端中执行'),
    reviewedDate: '2026-12-10',
    httpPowershellCode: codePanel('HTTP / PowerShell 5.1 与 7', httpPowershell, '先替换密钥和模型 ID；执行会产生用量费用'),
    settingsCode: codePanel('用户 settings.json 的 env 示例', settings, '先替换占位值，再合并；勿覆盖现有文件')
  });
  Object.assign(values, { pricingQuote, consoleUrl: escapeHtml(config.consoleUrl), registerUrl: escapeHtml(config.registerUrl), stylesUrl: `/assets/styles.css?v=${assetVersions['styles.css']}`, appUrl: `/assets/app.js?v=${assetVersions['app.js']}`, contactMarkup, verification, apiBaseExample: escapeHtml(apiOrigin), apiBaseLabel: config.apiBaseUrl ? '已配置的基础地址' : '示例地址，需替换', robots: preview ? 'noindex, nofollow' : 'index, follow', snippet: escapeHtml(snippet), httpCode: codePanel('cURL / bash', snippet), powershellCode: codePanel('Windows PowerShell', powershell), cmdCode: codePanel('Windows CMD', cmd), bashCode: codePanel('bash / zsh', bash), guideCards: cards(pages.slice(1)), exampleLabel: config.apiBaseUrl ? '请求结构示例' : '示例地址 · 请先替换为 HTTPS 接口地址', previewNotice: preview ? '<div class="preview-notice" role="note">页面预览 · 此版本不参与搜索收录。</div>' : '' });
  values.cmdFallbackNote = cmdSafe ? '' : '<p class="article-note">当前配置的地址含 CMD 可能特殊处理的字符，此 CMD 片段未直接插入该地址，改用占位值。请优先选择上面的 PowerShell 或下面的 bash 示例；不要未经核对运行占位地址。</p>';
  values.attributionScript = tracking ? '<script type="module" src="/assets/attribution.js?v=' + assetVersions['attribution.js'] + '"></script>' : '';
  values.attributionNotice = tracking ? '<div class="attribution-settings" data-acquisition data-site-origin="' + escapeHtml(config.siteUrl) + '" data-register-url="' + escapeHtml(config.registerUrl) + '"><p>本站使用第一方来源计量，随机标识的归因有效期为 30 天；不读取搜索词或页面查询参数。</p><div class="attribution-controls"><button type="button" data-acquisition-toggle aria-controls="acquisition-status" hidden>停用来源计量</button><span id="acquisition-status" data-acquisition-status aria-live="polite">你可随时停用计量。</span></div><noscript>当前未启用 JavaScript，不参与来源计量，注册链接保持原样。</noscript></div>' : '';
  // Render every page before writing, so an unknown template cannot leave a half-rendered build.
  const renderedPages = await Promise.all(pages.map(async page => {
    const address = config.siteUrl + page.path;
    const canonical = preview ? '' : `<link rel="canonical" href="${escapeHtml(address)}">\n  <meta property="og:url" content="${escapeHtml(address)}">`;
    const schema = page.path === '/' ? { '@context': 'https://schema.org', '@type': 'WebSite', name: config.brandName, url: address, inLanguage: 'zh-CN' } : { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: '首页', item: config.siteUrl + '/' }, { '@type': 'ListItem', position: 2, name: page.label, item: address }] };
    const pageValues = { ...values, pageTitle: page.title ? escapeHtml(`${page.title} - ${config.brandName}`) : values.pageTitle, description: page.description ? escapeHtml(page.description) : values.description, canonical, structuredData: preview ? '' : `<script type="application/ld+json">${serializeJson(schema)}</script>`, breadcrumbs: `<nav class="breadcrumbs" aria-label="面包屑"><ol><li><a href="/">首页</a></li><li aria-current="page">${escapeHtml(page.label)}</li></ol></nav>`, relatedGuides: `<section class="related-guides" aria-labelledby="related-title"><h2 id="related-title">继续阅读</h2>${cards(pages.slice(1).filter(related => related.path !== page.path))}<p><a href="/">返回首页：服务来源、开始使用与计费说明</a></p></section>` };
    const content = render(await readFile(join(root, 'src', page.template), 'utf8'), pageValues);
    return { path: page.path, html: render(layout, { ...pageValues, content }) };
  }));
  await mkdir(join(outputDir, 'assets'), { recursive: true });
  for (const page of renderedPages) {
    const directory = join(outputDir, page.path.slice(1));
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, 'index.html'), page.html);
  }
  for (const asset of ['styles.css', 'app.js', 'favicon.svg', ...(tracking ? ['attribution.js'] : [])]) await copyFile(join(root, 'assets', asset), join(outputDir, 'assets', asset));
  if (!tracking) await rm(join(outputDir, 'assets', 'attribution.js'), { force: true });
  await writeFile(join(outputDir, 'robots.txt'), preview ? 'User-agent: *\nAllow: /\n' : `User-agent: *\nAllow: /\nSitemap: ${config.siteUrl}/sitemap.xml\n`);
  if (preview) await rm(join(outputDir, 'sitemap.xml'), { force: true });
  else await writeFile(join(outputDir, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${pages.map(page => `  <url><loc>${escapeHtml(config.siteUrl + page.path)}</loc></url>`).join('\n')}\n</urlset>\n`);
  return { outputDir, preview, siteUrl: config.siteUrl, pageCount: pages.length };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    const flags = process.argv.slice(2);
    if (flags.some(flag => flag !== '--preview')) throw new Error('仅支持 --preview 参数。');
    const result = await buildSite({ preview: flags.includes('--preview') });
    console.log(`${result.preview ? '预览构建完成（noindex）' : '正式构建完成'}：${result.outputDir}（${result.pageCount} 页）`);
  } catch (error) { console.error(`构建失败：${error.message}`); process.exitCode = 1; }
}
