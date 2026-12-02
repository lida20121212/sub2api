import { readFile } from 'node:fs/promises';

export const PRICING_GROUP_ID = 2;
export const REQUEST_MODELS = Object.freeze(['claude-haiku-4-5-20251001', 'claude-sonnet-5-5', 'claude-opus-5-5']);
export const PRICE_FIELDS = Object.freeze(['input', 'output', 'cache_write_5m', 'cache_write_1h', 'cache_write_12h', 'cache_read']);
const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const object = (value, label) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label} 必须是对象。`);
  return value;
};
const finite = (value, label) => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new Error(`${label} 必须是非负有限数值或明确的 null。`);
  return value;
};
const plainText = (value, label) => {
  if (typeof value !== 'string' || !value.trim() || value.length > 200 || /[\u0000-\u001f\u007f]/u.test(value)) throw new Error(`${label} 无效。`);
  return value;
};
function checkedTime(value) {
  const match = typeof value === 'string' && value.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?Z$/u);
  const date = match && new Date(value);
  if (!date || !Number.isFinite(date.getTime()) || [date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate(), date.getUTCHours(), date.getUTCMinutes(), date.getUTCSeconds()].some((part, index) => part !== Number(match[index + 1])) || date.getTime() > Date.now() + 5 * 60 * 1000) throw new Error('checked_at 必须是有效的 UTC 核价时间。');
  return value;
}

// Project only the narrow, public billing quote contract. Unknown fields never
// enter the published snapshot (including account/channel/credential data).
export function validatePricingSnapshot(value) {
  object(value, '报价');
  if (value.schema_version !== 1 || value.currency !== 'USD' || value.unit !== 'per_million_tokens') throw new Error('报价版本、币种或百万 Token 单位不受支持。');
  const group = object(value.group, '公开分组');
  if (group.id !== PRICING_GROUP_ID || group.platform !== 'anthropic' || group.subscription_type !== 'standard' || typeof group.long_context_pricing_enabled !== 'boolean') throw new Error('报价必须来自已核验的公开标准分组。');
  const multiplier = finite(group.rate_multiplier, '分组倍率');
  if (multiplier <= 0) throw new Error('分组倍率必须大于零。');
  if (!Array.isArray(value.models) || value.models.length !== REQUEST_MODELS.length) throw new Error('报价必须完整包含白名单中的三个请求模型。');
  const models = new Map();
  for (const raw of value.models) {
    object(raw, '模型');
    if (!REQUEST_MODELS.includes(raw.request_model) || models.has(raw.request_model) || raw.basis !== 'whole_request') throw new Error('请求模型重复、未核验或不支持该计费依据。');
    if (!Array.isArray(raw.tiers) || raw.tiers.length === 0 || raw.tiers.length > 20) throw new Error('模型必须提供完整价格档位。');
    let expectedMinimum = 0;
    const tiers = raw.tiers.map((tier, index) => {
      object(tier, '价格档位');
      if (!Number.isSafeInteger(tier.min_tokens) || tier.min_tokens !== expectedMinimum || tier.min_tokens < 0) throw new Error('价格档位必须从零开始，单调且连续无缝。');
      const last = index === raw.tiers.length - 1;
      if ((last && tier.max_tokens !== null) || (!last && (!Number.isSafeInteger(tier.max_tokens) || tier.max_tokens <= tier.min_tokens))) throw new Error('档位上限必须递增，最后一档必须明确为无上限 null。');
      expectedMinimum = tier.max_tokens;
      const result = { min_tokens: tier.min_tokens, max_tokens: tier.max_tokens };
      for (const key of PRICE_FIELDS) {
        if (!own(tier, key)) throw new Error(`档位缺少 ${key}，未知价格必须明确为 null。`);
        result[key] = tier[key] === null ? null : finite(tier[key], key);
      }
      if (result.input === null || result.output === null) throw new Error('每个档位都必须有有效输入和输出报价。');
      return result;
    });
    models.set(raw.request_model, { request_model: raw.request_model, basis: 'whole_request', tiers });
  }
  return {
    schema_version: 1,
    checked_at: checkedTime(value.checked_at),
    currency: 'USD',
    unit: 'per_million_tokens',
    group: { id: PRICING_GROUP_ID, name: plainText(group.name, '分组名称'), platform: 'anthropic', subscription_type: 'standard', rate_multiplier: multiplier, long_context_pricing_enabled: group.long_context_pricing_enabled },
    models: REQUEST_MODELS.map(id => models.get(id))
  };
}

export async function loadPricingSnapshot(path, { preview = false } = {}) {
  try { return validatePricingSnapshot(JSON.parse(await readFile(path, 'utf8'))); }
  catch (error) {
    if (preview) return null;
    throw new Error(`价格快照不可发布：${error.message} 请先同步真实公开报价。`);
  }
}
const html = value => String(value).replace(/[&<>"']/gu, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
const price = value => value === null ? '<span class="price-unavailable" aria-label="未提供价格">—</span>' : `<span class="price-value">${html(value === 0 ? '0.00' : String(value))}</span>`;
const tokenCount = value => new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(value);

export function renderPricingSnapshot(snapshot) {
  if (!snapshot) return '<section class="pricing-unavailable article-note" role="status"><h2>尚未核价</h2><p>当前预览没有可用的真实报价快照，因此不展示价格数字。请先完成核价；正式发布会拒绝缺失或无效的报价。</p></section>';
  const quote = validatePricingSnapshot(snapshot);
  const meta = `<section class="pricing-meta" aria-label="报价适用范围"><dl><div><dt>核价时间</dt><dd><time datetime="${html(quote.checked_at)}">${html(quote.checked_at.replace('T', ' ').replace('Z', ' UTC'))}</time></dd></div><div><dt>公开分组</dt><dd>${html(quote.group.name)} <span class="secondary">（余额计费）</span></dd></div><div><dt>分组倍率</dt><dd>${html(quote.group.rate_multiplier)}× <span class="secondary">已计入下表，不需再乘</span></dd></div><div><dt>计价单位</dt><dd>USD / 百万 Token</dd></div></dl><p>标准时段、所选公开分组适用。长上下文分档计价：${quote.group.long_context_pricing_enabled ? '启用' : '未启用'}。本表是核价时点快照，不表示实时价格或模型实时可用状态。</p></section>`;
  const tables = quote.models.map((model, index) => `<section class="model-pricing" aria-labelledby="pricing-model-${index}"><h2 id="pricing-model-${index}"><span>请求模型 ID</span><code>${html(model.request_model)}</code></h2><div class="pricing-table-scroll" tabindex="0" aria-label="${html(model.request_model)} 价格表，可横向滚动"><table class="pricing-table"><caption>${html(model.request_model)} · USD / 百万 Token · 整单按档位计价</caption><thead><tr><th scope="col">Token 档位</th><th scope="col">输入</th><th scope="col">输出</th><th scope="col">缓存写入 5 分钟</th><th scope="col">缓存写入 1 小时</th><th scope="col">缓存写入 12 小时</th><th scope="col">缓存读取</th></tr></thead><tbody>${model.tiers.map(tier => `<tr><th scope="row">(${tokenCount(tier.min_tokens)}, ${tier.max_tokens === null ? '∞)' : tokenCount(tier.max_tokens) + ']'}</th>${PRICE_FIELDS.map(key => `<td>${price(tier[key])}</td>`).join('')}</tr>`).join('')}</tbody></table></div></section>`).join('');
  return meta + tables;
}