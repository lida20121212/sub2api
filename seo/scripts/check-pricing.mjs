import assert from 'node:assert/strict';
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { validatePricingSnapshot, renderPricingSnapshot, loadPricingSnapshot, REQUEST_MODELS } from './pricing.mjs';
import { syncPricing, pricingEndpoint } from './sync-pricing.mjs';

// Synthetic numbers live only in tests; never write this fixture to the site snapshot.
export function pricingFixture() {
  const tier = (min_tokens, max_tokens) => ({ min_tokens, max_tokens, input: 1.25, output: 7.75, cache_write_5m: 0, cache_write_1h: null, cache_write_12h: null, cache_read: 0.125 });
  return { schema_version: 1, checked_at: '2026-11-30T00:00:00Z', currency: 'USD', unit: 'per_million_tokens', group: { id: 2, name: 'Test public group', platform: 'anthropic', subscription_type: 'standard', rate_multiplier: 2, long_context_pricing_enabled: true }, models: REQUEST_MODELS.map(request_model => ({ request_model, basis: 'whole_request', tiers: [tier(0, 200000), tier(200000, null)] })) };
}
export async function checkPricing() {
  let checks = 0;
  const ok = (condition, label) => { assert.ok(condition, label); checks++; };
  const bad = mutate => { const value = pricingFixture(); mutate(value); assert.throws(() => validatePricingSnapshot(value)); checks++; };
  const value = pricingFixture();
  const valid = validatePricingSnapshot(value);
  ok(valid.models[0].tiers[0].cache_write_5m === 0 && valid.models[0].tiers[0].cache_write_1h === null, 'Zero prices and unknown prices remain distinct');
  const rendered = renderPricingSnapshot(valid);
  ok(rendered.includes('>0.00</span>') && rendered.includes('aria-label="未提供价格">—'), 'Zero is numeric while null is an explicitly unavailable price');
  ok(rendered.includes('>1.25</span>') && !rendered.includes('>2.5</span>'), 'Already multiplied million-token prices are not multiplied again');
  ok(rendered.includes('(0, 200,000]') && rendered.includes('(200,000, ∞)') && rendered.includes('整单按档位计价'), 'Every whole-request tier boundary is rendered');
  for (const id of REQUEST_MODELS) ok(rendered.includes(id), 'Every verified request ID is visible');
  const hostile = pricingFixture(); hostile.group.name = '<img src=x onerror="alert(1)">&';
  const safe = renderPricingSnapshot(hostile);
  ok(!safe.includes('<img') && safe.includes('&lt;img') && safe.includes('&quot;'), 'Public group labels are HTML escaped');
  const extra = pricingFixture(); extra.private_key = 'DO_NOT_PUBLISH'; extra.group.account = 'DO_NOT_PUBLISH'; extra.models[0].tiers[0].channel = 'DO_NOT_PUBLISH';
  ok(!JSON.stringify(validatePricingSnapshot(extra)).includes('DO_NOT_PUBLISH'), 'Strict projection drops unrecognized nested and root fields');
  for (const price of [-1, NaN, Infinity, '1', undefined]) bad(v => { v.models[0].tiers[0].input = price; });
  for (const key of ['input', 'output']) bad(v => { v.models[0].tiers[0][key] = null; });
  bad(v => { delete v.models[0].tiers[0].cache_read; });
  bad(v => { v.currency = 'CNY'; }); bad(v => { v.unit = 'per_token'; }); bad(v => { v.schema_version = 2; });
  bad(v => { v.group.id = 3; }); bad(v => { v.group.subscription_type = 'subscription'; }); bad(v => { v.group.platform = 'openai'; }); bad(v => { v.group.rate_multiplier = 0; });
  for (const checked_at of ['2026-02-30T12:00:00Z', '2026-11-30', 'not-a-date', '2099-01-01T00:00:00Z']) bad(v => { v.checked_at = checked_at; });
  bad(v => { v.models[1].request_model = v.models[0].request_model; }); bad(v => { v.models[0].request_model = 'unverified-model'; }); bad(v => { v.models.pop(); });
  bad(v => { v.models[0].basis = 'progressive'; }); bad(v => { v.models[0].tiers = []; });
  for (const minimum of [199999, 200001]) bad(v => { v.models[0].tiers[1].min_tokens = minimum; });
  bad(v => { v.models[0].tiers[0].min_tokens = 1; }); bad(v => { v.models[0].tiers[0].max_tokens = null; }); bad(v => { v.models[0].tiers[1].max_tokens = 300000; });
  for (const url of ['http://api.test', 'https://u:p@api.test', 'https://api.test/v1', 'https://api.test/?key=x', 'https://api.test/#x', 'javascript:alert(1)']) { assert.throws(() => pricingEndpoint(url)); checks++; }
  ok(pricingEndpoint('https://api.qiaoluapi.com') === 'https://api.qiaoluapi.com/api/v1/public-pricing', 'Only the fixed public quote endpoint is requested');
  const temp = await mkdtemp(join(tmpdir(), 'sub2api-pricing-check-'));
  try {
    const configPath = join(temp, 'config.json'); const snapshotPath = join(temp, 'pricing.json');
    await writeFile(configPath, JSON.stringify({ apiBaseUrl: 'https://api.qiaoluapi.com' }));
    await assert.rejects(loadPricingSnapshot(snapshotPath)); checks++;
    ok(await loadPricingSnapshot(snapshotPath, { preview: true }) === null && renderPricingSnapshot(null).includes('尚未核价'), 'Missing preview data is explicit and contains no invented prices');
    await writeFile(snapshotPath, '{bad-json');
    await assert.rejects(loadPricingSnapshot(snapshotPath)); checks++;
    ok(await loadPricingSnapshot(snapshotPath, { preview: true }) === null, 'Malformed snapshots cannot silently publish');
    let request;
    const result = await syncPricing({ configPath, snapshotPath, fetchImpl: async (url, options) => { request = { url, ...options }; return new Response(JSON.stringify({ code: 0, data: extra }), { status: 200 }); } });
    ok(request.url.endsWith('/api/v1/public-pricing') && request.method === 'GET' && request.credentials === 'omit' && request.redirect === 'error' && request.signal instanceof AbortSignal && Object.keys(request.headers).join() === 'Accept', 'Public fetch is bounded, unauthenticated and cannot follow redirects');
    const before = await readFile(snapshotPath, 'utf8');
    ok(!before.includes('DO_NOT_PUBLISH') && result.snapshot.models.length === 3, 'Successful sync saves only validated public data');
    for (const fetchImpl of [async () => new Response('unavailable', { status: 503 }), async () => new Response('invalid-json'), async () => new Response(JSON.stringify({ code: 0, data: {} })), async () => new Response(JSON.stringify({ code: 500, data: extra })), async () => { throw new Error('network timeout'); }, async () => new Response('x'.repeat(1024 * 1024 + 1))]) {
      await assert.rejects(syncPricing({ configPath, snapshotPath, fetchImpl })); checks++;
      ok(await readFile(snapshotPath, 'utf8') === before, 'Failed sync never replaces the last valid snapshot');
    }
    let aborted = false;
    await assert.rejects(syncPricing({ configPath, snapshotPath, timeoutMs: 5, fetchImpl: (_url, options) => new Promise((_resolve, reject) => { const keepAlive = setTimeout(() => reject(new Error('test deadline')), 200); options.signal.addEventListener('abort', () => { aborted = true; clearTimeout(keepAlive); reject(new Error('aborted')); }); }) })); checks++;
    ok(aborted && await readFile(snapshotPath, 'utf8') === before, 'Timeout aborts the request and preserves prior data');
  } finally { await rm(temp, { recursive: true, force: true }); }
  return checks;
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) console.log(`Pricing checks passed: ${await checkPricing()}`);