import assert from 'node:assert/strict';
import { readFile, writeFile, mkdtemp, rm, access } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { checkAttribution } from './check-attribution.mjs';
import { checkPricing, pricingFixture } from './check-pricing.mjs';
import { loadPricingSnapshot } from './pricing.mjs';
import { buildSite, validateConfig, defaultOutputDirectory, root, pages } from './build.mjs';

const fixture = JSON.parse(await readFile(join(root, 'site.config.json'), 'utf8'));
const temp = await mkdtemp(join(tmpdir(), 'sub2api-seo-check-'));
const output = join(temp, 'site');
const configPath = join(temp, 'config.json');
let checks = 0;
const check = (condition, message) => { assert.ok(condition, message); checks++; };
const reject = (changes, preview = false) => { assert.throws(() => validateConfig({ ...fixture, ...changes }, preview)); checks++; };
const routes = pages.map(page => page.path);
const pricingSnapshotPath = join(temp, 'pricing-fixture.json');
const pageFile = (directory, route) => join(directory, route.slice(1), 'index.html');
const decodeHtml = value => value.replace(/&#39;/gu, "'").replace(/&quot;/gu, '"').replace(/&lt;/gu, '<').replace(/&gt;/gu, '>').replace(/&amp;/gu, '&');
try {
  await loadPricingSnapshot(join(root, 'pricing.snapshot.json')); checks++;
  await writeFile(pricingSnapshotPath, JSON.stringify(pricingFixture()));
  checks += await checkPricing();
  const real = { ...fixture, siteUrl: 'https://landing.sub2api-demo.dev', apiBaseUrl: 'https://api.sub2api-demo.dev' };
  await writeFile(configPath, JSON.stringify(real));
  await buildSite({ pricingSnapshotPath, configPath, outputDir: output });
  const productionDirectory = defaultOutputDirectory(false, join(temp, 'separation'));
  const previewDirectory = defaultOutputDirectory(true, join(temp, 'separation'));
  check(defaultOutputDirectory(false) === join(root, 'dist') && defaultOutputDirectory(true) === join(root, 'dist-preview'), '正式与预览的默认目录必须独立');
  await buildSite({ pricingSnapshotPath, configPath, outputDir: productionDirectory });
  const beforeIndex = await readFile(join(productionDirectory, 'index.html'), 'utf8');
  const beforeSitemap = await readFile(join(productionDirectory, 'sitemap.xml'), 'utf8');
  const missingSnapshotPath = join(temp, 'absent-pricing.json');
  await assert.rejects(buildSite({ configPath, pricingSnapshotPath: missingSnapshotPath, outputDir: productionDirectory })); checks++;
  check(await readFile(join(productionDirectory, 'index.html'), 'utf8') === beforeIndex && await readFile(join(productionDirectory, 'sitemap.xml'), 'utf8') === beforeSitemap, '缺少核价快照时拒绝正式构建，保留旧产物供明确回滚');
  const unpricedOutput = join(temp, 'unpriced-preview');
  await buildSite({ configPath, pricingSnapshotPath: missingSnapshotPath, outputDir: unpricedOutput, preview: true });
  const unpriced = await readFile(pageFile(unpricedOutput, '/pricing/'), 'utf8');
  check(unpriced.includes('尚未核价') && !unpriced.includes('class="price-value"') && !unpriced.includes('attribution.js') && unpriced.includes('noindex, nofollow'), '无价预览明确说明状态，不伪造价格或跟踪');
  const beforeArticles = await Promise.all(routes.slice(1).map(route => readFile(pageFile(productionDirectory, route), 'utf8')));
  await buildSite({ pricingSnapshotPath, configPath, outputDir: previewDirectory, preview: true });
  check((await readFile(join(productionDirectory, 'index.html'), 'utf8')) === beforeIndex && beforeIndex.includes('rel="canonical"'), '预览构建不能修改正式 HTML 与 canonical');
  check((await readFile(join(productionDirectory, 'sitemap.xml'), 'utf8')) === beforeSitemap, '预览构建不能删除或修改正式 sitemap');
  for (const [index, route] of routes.slice(1).entries()) check((await readFile(pageFile(productionDirectory, route), 'utf8')) === beforeArticles[index], `预览不能改写正式文章：${route}`);
  const html = await readFile(join(output, 'index.html'), 'utf8');
  const robots = await readFile(join(output, 'robots.txt'), 'utf8');
  const sitemap = await readFile(join(output, 'sitemap.xml'), 'utf8');
  check(html.includes('content="index, follow"'), '正式版必须允许索引');
  check(html.includes('rel="canonical" href="https://landing.sub2api-demo.dev/"'), 'canonical 必须匹配正式地址');
  check(html.includes('property="og:url" content="https://landing.sub2api-demo.dev/"'), 'OG 地址必须匹配 canonical');
  check(robots.includes('Sitemap: https://landing.sub2api-demo.dev/sitemap.xml'), 'robots 必须引用正式 sitemap');
  check(sitemap.includes('<loc>https://landing.sub2api-demo.dev/</loc>'), 'sitemap 必须匹配 canonical');
  assert.deepEqual([...sitemap.matchAll(/<loc>([^<]+)<\/loc>/gu)].map(match => match[1]), routes.map(route => real.siteUrl + route)); checks++;
  const documents = new Map(await Promise.all(routes.map(async route => [route, await readFile(pageFile(output, route), 'utf8')])));
  const titles = new Set();
  const descriptions = new Set();
  const headings = new Set();
  for (const [route, document] of documents) {
    const title = document.match(/<title>([^<]+)<\/title>/u)?.[1];
    const description = document.match(/<meta name="description" content="([^"]+)">/u)?.[1];
    const headingMatches = [...document.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gu)];
    check(Boolean(title) && Boolean(description) && headingMatches.length === 1, `每页需要标题、描述及唯一 H1：${route}`);
    titles.add(title); descriptions.add(description); headings.add(headingMatches[0][1]);
    check((document.match(/rel="canonical"/gu) || []).length === 1 && document.includes(`rel="canonical" href="${real.siteUrl + route}"`), `规范地址应精确匹配尾斜线页面：${route}`);
    check(document.includes(`property="og:url" content="${real.siteUrl + route}"`) && document.includes('content="index, follow"'), `每页 OG 与索引属性：${route}`);
    check(!/\{\{[a-zA-Z]+\}\}/u.test(document), `模板必须完整渲染：${route}`);
    check(!document.includes('联系方式待补充') && !document.includes('>联系客服</a>') && !document.includes('t.me/'), `空联系渠道不得输出占位或 TG 地址：${route}`);
    const trackerDigest = createHash('sha256').update(await readFile(join(output, 'assets', 'attribution.js'))).digest('hex').slice(0, 12);
    check(document.includes('type="module" src="/assets/attribution.js?v=' + trackerDigest) && document.includes('data-acquisition-toggle') && document.includes('归因有效期为 30 天'), '正式开启时，每页加载内容版本化计量及停用控件：' + route);
    check(!document.includes('acquisition_token='), '静态注册目标不附统计token，禁用JS时保持原样：' + route);
    const header = document.match(/<header class="site-header[\s\S]*?<\/header>/u)?.[0] || '';
    check(header.includes(`href="${fixture.registerUrl}"`) && header.includes(`href="${fixture.consoleUrl}"`), `每页导航保留真实注册与登录入口：${route}`);
    if (route !== '/') {
      const next = document.match(/<section class="article-next"[\s\S]*?<\/section>/u)?.[0] || '';
      check(next.includes(`href="${fixture.registerUrl}"`) && next.includes('注册不赠送余额') && next.includes('10 USDT') && next.includes('尾数不计入余额'), `指南下一步入口明确费用与识别尾数规则：${route}`);
    }
    const ids = [...document.matchAll(/\bid="([^"]+)"/gu)].map(match => match[1]);
    check(new Set(ids).size === ids.length, `页面 id 不得重复：${route}`);
    const schema = JSON.parse(document.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/u)[1]);
    check(route === '/' ? schema['@type'] === 'WebSite' : schema['@type'] === 'BreadcrumbList' && schema.itemListElement.at(-1).item === real.siteUrl + route, `结构数据仅描述站点或可见面包屑：${route}`);
    for (const [, rawLink] of document.matchAll(/(?:href|src)="([^"]+)"/gu)) {
      const link = decodeHtml(rawLink);
      if (!link.startsWith('/') && !link.startsWith('#')) continue;
      const destination = new URL(link, real.siteUrl + route);
      const targetRoute = destination.pathname;
      if (targetRoute.startsWith('/assets/')) { await access(join(output, targetRoute.slice(1))); checks++; continue; }
      check(documents.has(targetRoute), `站内链接必须指向已生成的规范页面：${route} → ${link}`);
      if (destination.hash) check(documents.get(targetRoute).includes(`id="${destination.hash.slice(1)}"`), `跨页或当前页锚点必须存在：${route} → ${link}`);
    }
    for (const other of routes.filter(value => value !== route)) check(document.includes(`href="${other}"`), `首页、文章与相关文章需要互链：${route} → ${other}`);
    const codeBlocks = (document.match(/<pre\b/gu) || []).length;
    check((document.match(/data-copy/gu) || []).length === codeBlocks && (document.match(/role="status"/gu) || []).length === codeBlocks, `每段代码都有自己的复制按钮和反馈：${route}`);
  }
  check(titles.size === routes.length && descriptions.size === routes.length && headings.size === routes.length, '所有页面的标题、描述及 H1 必须各自唯一');
  check(documents.get('/guides/claude-code/').includes('ANTHROPIC_AUTH_TOKEN') && documents.get('/guides/claude-code/').includes('Remove-Item Env:ANTHROPIC_API_KEY') && documents.get('/guides/claude-code/').includes('set &quot;ANTHROPIC_API_KEY=&quot;') && documents.get('/guides/claude-code/').includes('unset ANTHROPIC_API_KEY'), 'CLI 示例只选 AUTH_TOKEN，并清理当前终端的旧 API_KEY');
  check(html.includes(`href="${fixture.registerUrl}"`) && html.includes('注册不赠送余额') && html.includes('10 USDT') && html.includes('COMPLETED'), '首页使用真实注册入口与充值条件');
  const hero = html.match(/<section class="hero[\s\S]*?<\/section>/u)?.[0] || '';
  check(hero.includes('注册不赠送余额') && hero.includes('10 USDT') && hero.includes('/guides/usdt-trc20-recharge/#order'), '首页首屏明确注册和充值条件并可查看详情');
  const cliDocument = documents.get('/guides/claude-code/');
  for (const terminal of ['powershell', 'cmd', 'bash']) check(cliDocument.includes(`href="#${terminal}"`) && cliDocument.includes(`id="${terminal}"`), `终端选择可直达配置：${terminal}`);
  const baseDocument = documents.get('/guides/base-url/');
  for (const terminal of ['http-powershell', 'http-bash']) check(baseDocument.includes(`href="#${terminal}"`) && baseDocument.includes(`id="${terminal}"`), `HTTP 终端可直达各自请求：${terminal}`);
  check(baseDocument.includes('Invoke-RestMethod @requestParams') && baseDocument.includes('UTF8.GetBytes($requestBody)') && baseDocument.includes('ConvertTo-Json -Depth 5') && baseDocument.includes('TimeoutSec = 60'), 'PowerShell HTTP 示例显式序列化 JSON、UTF-8 编码并限制超时');
  const httpPowerCode = decodeHtml(baseDocument.match(/<h3 id="http-powershell">[\s\S]*?<pre[^>]*><code>([\s\S]*?)<\/code>/u)[1]);
  check(httpPowerCode.includes("Uri = 'https://api.sub2api-demo.dev/v1/messages'") && httpPowerCode.includes("'x-api-key' = $API_KEY") && httpPowerCode.includes("'anthropic-version' = '2023-06-01'") && httpPowerCode.includes("ContentType = 'application/json; charset=utf-8'") && !httpPowerCode.includes('ANTHROPIC_AUTH_TOKEN'), 'HTTP 示例使用配置地址和完整 x-api-key 请求头，不混入 CLI 凭据');
  check(cliDocument.includes('href="#install-update"') && cliDocument.includes('id="install-update"') && cliDocument.includes('winget upgrade Anthropic.ClaudeCode') && cliDocument.includes('默认在后台自动更新'), '安装指南明确区分原生和 WinGet 更新方式并可直达');
  for (const document of [cliDocument, baseDocument]) check(document.includes('<time datetime="2026-12-10">2026-12-10</time>') && document.includes('本次核对'), '核对日期及范围固定可见，不使用构建时间冒充实测');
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
    if (link.startsWith('/assets/')) { await access(join(output, new URL(link, real.siteUrl).pathname.slice(1))); checks++; }
  }
  for (const file of ['styles.css', 'app.js']) {
    const digest = createHash('sha256').update(await readFile(join(output, 'assets', file))).digest('hex').slice(0, 12);
    for (const [route, document] of documents) check(document.includes(`/assets/${file}?v=${digest}`), `资源版本必须匹配实际内容并覆盖每页：${route} ${file}`);
  }
  check(html.includes('  --data @- &lt;&lt;JSON') && html.includes('&quot;model&quot;: &quot;${MODEL_ID}&quot;'), 'cURL JSON 必须保留 shell 环境变量和 here-document');
  check(html.includes('https://api.sub2api-demo.dev/v1/messages'), '请求地址必须来自 HTTPS 配置');
  check(!html.includes('YOUR_API_HOST'), '填写基础地址后，参数对照与请求示例都不能残留占位地址');
  await buildSite({ pricingSnapshotPath, configPath, outputDir: output, preview: true });
  const preview = await readFile(join(output, 'index.html'), 'utf8');
  check(preview.includes('content="noindex, nofollow"'), '预览必须 noindex');
  check(!preview.includes('application/ld+json'), '预览不能生成假地址的结构数据');
  check(!preview.includes('rel="canonical"') && !preview.includes('property="og:url"'), '预览不能生成 canonical 或 og:url');
  check(!(await readFile(join(output, 'robots.txt'), 'utf8')).includes('Disallow: /'), '预览 robots 不阻止读取 noindex');
  await assert.rejects(access(join(output, 'sitemap.xml'))); checks++;
  for (const route of routes) {
    const previewDocument = await readFile(pageFile(previewDirectory, route), 'utf8');
    check(previewDocument.includes('content="noindex, nofollow"') && !previewDocument.includes('rel="canonical"') && !previewDocument.includes('property="og:url"') && !previewDocument.includes('application/ld+json'), `所有预览页面必须排除索引与正式元数据：${route}`);
  }
  await assert.rejects(access(join(previewDirectory, 'assets', 'attribution.js'))); checks++;
  check((await readFile(join(productionDirectory, 'assets', 'attribution.js'), 'utf8')).includes('initAttribution'), '预览不能删除正式计量模块');
  for (const route of routes) check(!(await readFile(pageFile(previewDirectory, route), 'utf8')).includes('data-acquisition') && !(await readFile(pageFile(previewDirectory, route), 'utf8')).includes('attribution.js'), '预览不加载计量或停用控件：' + route);
  const disabledConfig = join(temp, 'disabled-config.json');
  const disabledOutput = join(temp, 'disabled');
  await writeFile(disabledConfig, JSON.stringify({ ...real, analytics: { enabled: false } }));
  await buildSite({ pricingSnapshotPath, configPath: disabledConfig, outputDir: disabledOutput });
  for (const route of routes) check(!(await readFile(pageFile(disabledOutput, route), 'utf8')).includes('attribution.js') && !(await readFile(pageFile(disabledOutput, route), 'utf8')).includes('data-acquisition'), '显式关闭计量时不输出脚本或控件：' + route);
  await assert.rejects(access(join(disabledOutput, 'assets', 'attribution.js'))); checks++;
  check(validateConfig({ ...real, analytics: undefined }).analytics.enabled === false, '未配置来源计量时默认关闭');
  for (const analytics of [null, true, [], { enabled: 'true' }, {}]) reject({ analytics });
  checks += await checkAttribution();
  reject({ siteUrl: '' });
  for (const siteUrl of ['http://landing.sub2api-demo.dev', 'https://example.com', 'https://sub.example.org', 'https://landing.test', 'https://127.0.0.1', 'https://localhost', 'https://YOUR_DOMAIN.com', 'https://name:pass@landing.sub2api-demo.dev', 'https://landing.sub2api-demo.dev/seo/', 'https://landing.sub2api-demo.dev/?q=1', 'https://landing.sub2api-demo.dev/#x']) reject({ siteUrl });
  for (const consoleUrl of ['javascript:alert(1)', 'data:text/html,x', 'https://name:pass@console.sub2api-demo.dev', 'https://console.sub2api-demo.dev/\n']) reject({ consoleUrl }, true);
  for (const registerUrl of ['javascript:alert(1)', 'http://console.sub2api-demo.dev/register', 'https://name:pass@console.sub2api-demo.dev/register', 'https://console.sub2api-demo.dev/register?q=1', 'https://console.sub2api-demo.dev/register#x', 'https://console.sub2api-demo.dev/register\n']) reject({ registerUrl }, true);
  check(validateConfig({ ...real, registerUrl: undefined, consoleUrl: 'https://console.sub2api-demo.dev/login' }).registerUrl === 'https://console.sub2api-demo.dev/register', '未配置注册入口时安全地从控制台 origin 推导 /register');
  reject({ apiBaseUrl: 'http://api.sub2api-demo.dev' }, true);
  reject({ apiBaseUrl: 'https://api.sub2api-demo.dev/v1/' }, true);
  reject({ apiBaseUrl: 'https://api.sub2api-demo.dev/v1/messages' }, true);
  reject({ googleSiteVerification: 'token\nheader' }, true);
  reject({ contact: { label: '联系', href: 'javascript:alert(1)' } }, true);
  const malicious = { ...real, brandName: '<script>alert("brand")</script>', description: '" onload="alert(1)', pricingNote: '<img src=x onerror=alert(1)>', contact: { label: '<b>联系</b>', href: 'https://contact.sub2api-demo.dev/?q="' }, apiBaseUrl: "https://api.sub2api-demo.dev/path'quoted" };
  await writeFile(configPath, JSON.stringify(malicious));
  await buildSite({ pricingSnapshotPath, configPath, outputDir: output, preview: true });
  const escaped = await readFile(join(output, 'index.html'), 'utf8');
  check(!escaped.includes('<script>alert(') && !escaped.includes('<img src=x') && !escaped.includes('<b>联系</b>'), '配置文本必须 HTML 转义');
  check(escaped.includes('&lt;script&gt;') && escaped.includes('&lt;img'), '转义后仍保留原文');
  const rawCode = escaped.match(/<code id="request-code">([\s\S]*?)<\/code>/u)[1].replace(/&#39;/gu, "'").replace(/&quot;/gu, '"').replace(/&lt;/gu, '<').replace(/&gt;/gu, '>').replace(/&amp;/gu, '&');
  check(rawCode.includes("path'\\''quoted/v1/messages'"), 'API URL 中单引号必须按 shell 规则转义');
  const escapedHttp = decodeHtml(await readFile(pageFile(output, '/guides/base-url/'), 'utf8'));
  check(escapedHttp.includes("Uri = 'https://api.sub2api-demo.dev/path''quoted/v1/messages'"), 'HTTP PowerShell 地址的单引号必须加倍，复制后仍为字面量');
  const escapedCli = await readFile(pageFile(output, '/guides/claude-code/'), 'utf8');
  check(decodeHtml(escapedCli).includes("$env:ANTHROPIC_BASE_URL = 'https://api.sub2api-demo.dev/path''quoted'"), 'PowerShell 地址必须使用单引号并将内部单引号加倍');
  check(decodeHtml(escapedCli).includes("export ANTHROPIC_BASE_URL='https://api.sub2api-demo.dev/path'\\''quoted'"), 'bash CLI 地址保留 shell 字面量转义');
  await writeFile(configPath, JSON.stringify({ ...real, apiBaseUrl: 'https://api.sub2api-demo.dev/$(echo-danger)%PATH%!TEMP!^' }));
  await buildSite({ pricingSnapshotPath, configPath, outputDir: output, preview: true });
  const shellAttack = decodeHtml(await readFile(pageFile(output, '/guides/claude-code/'), 'utf8'));
  check(shellAttack.includes("$env:ANTHROPIC_BASE_URL = 'https://api.sub2api-demo.dev/$(echo-danger)%PATH%!TEMP!^'"), 'PowerShell 不得将 URL 的 $() 放进可展开的双引号');
  const httpShellAttack = decodeHtml(await readFile(pageFile(output, '/guides/base-url/'), 'utf8'));
  check(httpShellAttack.includes("Uri = 'https://api.sub2api-demo.dev/$(echo-danger)%PATH%!TEMP!^/v1/messages'"), 'HTTP PowerShell 地址中的表达式语法不得展开执行');
  check(shellAttack.includes('set "ANTHROPIC_BASE_URL=https://YOUR_API_HOST"') && shellAttack.includes('此 CMD 片段未直接插入该地址'), 'CMD 不得插入可展开或转义的地址，必须标明安全占位');
  const metadataAttack = { ...real, brandName: '</script><script>alert("schema")</script>' + String.fromCharCode(0x2028, 0x2029) + 'end', googleSiteVerification: 'token" /><script>alert("verification")</script>' };
  await writeFile(configPath, JSON.stringify(metadataAttack));
  await buildSite({ pricingSnapshotPath, configPath, outputDir: output });
  const metadataHtml = await readFile(join(output, 'index.html'), 'utf8');
  const safeSchemaText = metadataHtml.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/u)[1];
  check(JSON.parse(safeSchemaText).name === metadataAttack.brandName && !safeSchemaText.includes('<') && !/[\u2028\u2029]/u.test(safeSchemaText), 'JSON-LD 必须可还原名称并安全转义 script 结束符与 Unicode 分隔符');
  check(metadataHtml.includes('name="google-site-verification" content="token&quot; /&gt;&lt;script&gt;') && !metadataHtml.includes('<script>alert("verification")'), '站点验证值必须安全转义为单个 meta 属性');
  await buildSite({ pricingSnapshotPath, configPath, outputDir: output, preview: true });
  check(!(await readFile(join(output, 'index.html'), 'utf8')).includes('application/ld+json'), '即使填写正式域名，预览仍不输出结构数据');
  for (const file of ['assets/app.js', 'assets/attribution.js', 'scripts/build.mjs', 'scripts/preview.mjs', 'scripts/check-attribution.mjs', 'scripts/pricing.mjs', 'scripts/sync-pricing.mjs', 'scripts/check-pricing.mjs']) {
    const result = spawnSync(process.execPath, ['--check', join(root, file)], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr); checks++;
  }
  console.log(`检查通过：${checks} 项（${routes.length} 页唯一元信息、sitemap、内链与锚点、预览隔离、第一方来源/停用/超时、URL、转义、资源和 JS 语法）。`);
} finally {
  const resolved = resolve(temp);
  const base = resolve(tmpdir()) + sep;
  if (resolved.startsWith(base) && resolved.split(sep).at(-1).startsWith('sub2api-seo-check-')) await rm(resolved, { recursive: true, force: true });
}
