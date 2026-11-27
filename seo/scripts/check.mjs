import assert from 'node:assert/strict';
import { readFile, writeFile, mkdtemp, rm, access } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { buildSite, validateConfig, defaultOutputDirectory, root } from './build.mjs';

const fixture = JSON.parse(await readFile(join(root, 'site.config.json'), 'utf8'));
const temp = await mkdtemp(join(tmpdir(), 'sub2api-seo-check-'));
const output = join(temp, 'site');
const configPath = join(temp, 'config.json');
let checks = 0;
const check = (condition, message) => { assert.ok(condition, message); checks++; };
const reject = (changes, preview = false) => { assert.throws(() => validateConfig({ ...fixture, ...changes }, preview)); checks++; };
try {
  const real = { ...fixture, siteUrl: 'https://landing.sub2api-demo.dev', apiBaseUrl: 'https://api.sub2api-demo.dev' };
  await writeFile(configPath, JSON.stringify(real));
  await buildSite({ configPath, outputDir: output });
  const productionDirectory = defaultOutputDirectory(false, join(temp, 'separation'));
  const previewDirectory = defaultOutputDirectory(true, join(temp, 'separation'));
  check(defaultOutputDirectory(false) === join(root, 'dist') && defaultOutputDirectory(true) === join(root, 'dist-preview'), '正式与预览的默认目录必须独立');
  await buildSite({ configPath, outputDir: productionDirectory });
  const beforeIndex = await readFile(join(productionDirectory, 'index.html'), 'utf8');
  const beforeSitemap = await readFile(join(productionDirectory, 'sitemap.xml'), 'utf8');
  await buildSite({ configPath, outputDir: previewDirectory, preview: true });
  check((await readFile(join(productionDirectory, 'index.html'), 'utf8')) === beforeIndex && beforeIndex.includes('rel="canonical"'), '预览构建不能修改正式 HTML 与 canonical');
  check((await readFile(join(productionDirectory, 'sitemap.xml'), 'utf8')) === beforeSitemap, '预览构建不能删除或修改正式 sitemap');
  const html = await readFile(join(output, 'index.html'), 'utf8');
  const robots = await readFile(join(output, 'robots.txt'), 'utf8');
  const sitemap = await readFile(join(output, 'sitemap.xml'), 'utf8');
  check(html.includes('content="index, follow"'), '正式版必须允许索引');
  check(html.includes('rel="canonical" href="https://landing.sub2api-demo.dev/"'), 'canonical 必须匹配正式地址');
  check(html.includes('property="og:url" content="https://landing.sub2api-demo.dev/"'), 'OG 地址必须匹配 canonical');
  check(robots.includes('Sitemap: https://landing.sub2api-demo.dev/sitemap.xml'), 'robots 必须引用正式 sitemap');
  check(sitemap.includes('<loc>https://landing.sub2api-demo.dev/</loc>'), 'sitemap 必须匹配 canonical');
  check((html.match(/<h1\b/gu) || []).length === 1, '只保留一个 H1');
  check(html.includes('lang="zh-CN"') && html.includes('<meta name="description"'), '语言与描述必须存在');
  check(html.includes('Claude Pro / Max') && html.includes('与 Anthropic 无隶属关系'), '保留真实服务边界');
  const schemaBlocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/gu)];
  check(schemaBlocks.length === 1, '正式版只生成一个站点结构数据');
  const website = JSON.parse(schemaBlocks[0][1]);
  const canonicalAddress = html.match(/rel="canonical" href="([^"]+)"/u)[1];
  check(website['@type'] === 'WebSite' && website['@context'] === 'https://schema.org' && website.inLanguage === 'zh-CN', '结构数据必须描述真实站点，不加入产品或评分');
  check(website.name === real.brandName && html.includes(`>${website.name}</span>`) && website.url === canonicalAddress, '站点结构数据名称与可见品牌一致，URL 与 canonical 一致');
  check(!html.includes('name="google-site-verification"'), '空验证配置不应输出 meta');
  const ids = new Set([...html.matchAll(/\bid="([^"]+)"/gu)].map(match => match[1]));
  const localLinks = [...html.matchAll(/(?:href|src)="([^"]+)"/gu)].map(match => match[1]);
  for (const link of localLinks) {
    if (link.startsWith('#') && link !== '#') check(ids.has(link.slice(1)), `内部锚点不存在：${link}`);
    if (link.startsWith('/assets/')) { await access(join(output, link.slice(1))); checks++; }
  }
  check(html.includes('  --data @- &lt;&lt;JSON') && html.includes('&quot;model&quot;: &quot;${MODEL_ID}&quot;'), 'cURL JSON 必须保留 shell 环境变量和 here-document');
  check(html.includes('https://api.sub2api-demo.dev/v1/messages'), '请求地址必须来自 HTTPS 配置');
  check(!html.includes('YOUR_API_HOST'), '填写基础地址后，参数对照与请求示例都不能残留占位地址');
  await buildSite({ configPath, outputDir: output, preview: true });
  const preview = await readFile(join(output, 'index.html'), 'utf8');
  check(preview.includes('content="noindex, nofollow"'), '预览必须 noindex');
  check(!preview.includes('application/ld+json'), '预览不能生成假地址的结构数据');
  check(!preview.includes('rel="canonical"') && !preview.includes('property="og:url"'), '预览不能生成 canonical 或 og:url');
  check(!(await readFile(join(output, 'robots.txt'), 'utf8')).includes('Disallow: /'), '预览 robots 不阻止读取 noindex');
  await assert.rejects(access(join(output, 'sitemap.xml'))); checks++;
  reject({ siteUrl: '' });
  for (const siteUrl of ['http://landing.sub2api-demo.dev', 'https://example.com', 'https://sub.example.org', 'https://landing.test', 'https://127.0.0.1', 'https://localhost', 'https://YOUR_DOMAIN.com', 'https://name:pass@landing.sub2api-demo.dev', 'https://landing.sub2api-demo.dev/seo/', 'https://landing.sub2api-demo.dev/?q=1', 'https://landing.sub2api-demo.dev/#x']) reject({ siteUrl });
  for (const consoleUrl of ['javascript:alert(1)', 'data:text/html,x', 'https://name:pass@console.sub2api-demo.dev', 'https://console.sub2api-demo.dev/\n']) reject({ consoleUrl }, true);
  reject({ apiBaseUrl: 'http://api.sub2api-demo.dev' }, true);
  reject({ apiBaseUrl: 'https://api.sub2api-demo.dev/v1/' }, true);
  reject({ apiBaseUrl: 'https://api.sub2api-demo.dev/v1/messages' }, true);
  reject({ googleSiteVerification: 'token\nheader' }, true);
  reject({ contact: { label: '联系', href: 'javascript:alert(1)' } }, true);
  const malicious = { ...real, brandName: '<script>alert("brand")</script>', description: '" onload="alert(1)', pricingNote: '<img src=x onerror=alert(1)>', contact: { label: '<b>联系</b>', href: 'https://contact.sub2api-demo.dev/?q="' }, apiBaseUrl: "https://api.sub2api-demo.dev/path'quoted" };
  await writeFile(configPath, JSON.stringify(malicious));
  await buildSite({ configPath, outputDir: output, preview: true });
  const escaped = await readFile(join(output, 'index.html'), 'utf8');
  check(!escaped.includes('<script>alert(') && !escaped.includes('<img src=x') && !escaped.includes('<b>联系</b>'), '配置文本必须 HTML 转义');
  check(escaped.includes('&lt;script&gt;') && escaped.includes('&lt;img'), '转义后仍保留原文');
  const rawCode = escaped.match(/<code id="request-code">([\s\S]*?)<\/code>/u)[1].replace(/&#39;/gu, "'").replace(/&quot;/gu, '"').replace(/&lt;/gu, '<').replace(/&gt;/gu, '>').replace(/&amp;/gu, '&');
  check(rawCode.includes("path'\\''quoted/v1/messages'"), 'API URL 中单引号必须按 shell 规则转义');
  const metadataAttack = { ...real, brandName: '</script><script>alert("schema")</script>' + String.fromCharCode(0x2028, 0x2029) + 'end', googleSiteVerification: 'token" /><script>alert("verification")</script>' };
  await writeFile(configPath, JSON.stringify(metadataAttack));
  await buildSite({ configPath, outputDir: output });
  const metadataHtml = await readFile(join(output, 'index.html'), 'utf8');
  const safeSchemaText = metadataHtml.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/u)[1];
  check(JSON.parse(safeSchemaText).name === metadataAttack.brandName && !safeSchemaText.includes('<') && !/[\u2028\u2029]/u.test(safeSchemaText), 'JSON-LD 必须可还原名称并安全转义 script 结束符与 Unicode 分隔符');
  check(metadataHtml.includes('name="google-site-verification" content="token&quot; /&gt;&lt;script&gt;') && !metadataHtml.includes('<script>alert("verification")'), '站点验证值必须安全转义为单个 meta 属性');
  await buildSite({ configPath, outputDir: output, preview: true });
  check(!(await readFile(join(output, 'index.html'), 'utf8')).includes('application/ld+json'), '即使填写正式域名，预览仍不输出结构数据');
  for (const file of ['assets/app.js', 'scripts/build.mjs', 'scripts/preview.mjs']) {
    const result = spawnSync(process.execPath, ['--check', join(root, file)], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr); checks++;
  }
  console.log(`检查通过：${checks} 项（正式与预览索引、URL、转义、资源、锚点和 JS 语法）。`);
} finally {
  const resolved = resolve(temp);
  const base = resolve(tmpdir()) + sep;
  if (resolved.startsWith(base) && resolved.split(sep).at(-1).startsWith('sub2api-seo-check-')) await rm(resolved, { recursive: true, force: true });
}