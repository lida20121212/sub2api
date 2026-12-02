export const RECORD_KEY = 'qiaolu_acquisition_v1';
export const OPTOUT_KEY = 'qiaolu_acquisition_optout';
export const FIRST_TOUCH_TTL = 30 * 24 * 60 * 60 * 1000;
const LANDING_PAGES = new Set(['/', '/pricing/', '/guides/claude-code/', '/guides/base-url/', '/guides/usdt-trc20-recharge/']);
const SOURCES = new Set(['google_organic', 'other_search', 'referral', 'direct']);
const POSITIONS = new Set(['header', 'hero', 'guide_next', 'steps', 'footer', 'closing', 'other']);
// Deliberately explicit: lookalike domains and arbitrary subdomains are not Google.
const GOOGLE_DOMAINS = ['google.com', 'google.com.hk', 'google.com.tw', 'google.co.jp', 'google.co.uk', 'google.com.au', 'google.de', 'google.fr', 'google.ca', 'google.co.in', 'google.com.sg', 'google.co.kr', 'google.com.br', 'google.it', 'google.es', 'google.nl'];
const GOOGLE_HOSTS = new Set(GOOGLE_DOMAINS.flatMap(domain => [domain, 'www.' + domain]));
const OTHER_SEARCH_HOSTS = new Set(['bing.com', 'www.bing.com', 'cn.bing.com', 'duckduckgo.com', 'www.duckduckgo.com', 'search.yahoo.com', 'search.yahoo.co.jp', 'baidu.com', 'www.baidu.com', 'm.baidu.com', 'so.com', 'www.so.com', 'sogou.com', 'www.sogou.com', 'm.sogou.com', 'search.brave.com', 'yandex.com', 'www.yandex.com', 'yandex.ru', 'www.yandex.ru']);

export function classifySource(referrer, siteOrigin) {
  if (!referrer) return 'direct';
  try {
    const url = new URL(referrer);
    if (!['https:', 'http:'].includes(url.protocol)) return 'direct';
    if (url.origin === siteOrigin) return 'direct';
    if (GOOGLE_HOSTS.has(url.hostname)) return 'google_organic';
    if (OTHER_SEARCH_HOSTS.has(url.hostname)) return 'other_search';
    return 'referral';
  } catch { return 'direct'; }
}

export function validRecord(record, now) {
  return Boolean(record && record.v === 1 && /^[a-f0-9]{64}$/u.test(record.token) &&
    Number.isFinite(record.createdAt) && record.createdAt <= now && now - record.createdAt < FIRST_TOUCH_TTL &&
    SOURCES.has(record.source) && LANDING_PAGES.has(record.landing_page) &&
    Number.isInteger(record.visitAttempts) && record.visitAttempts >= 0 && record.visitAttempts <= 2 &&
    typeof record.visitSent === 'boolean' && (record.clickPosition === undefined || POSITIONS.has(record.clickPosition)));
}

export function clickPosition(link) {
  for (const [selector, position] of [['.site-header', 'header'], ['.hero', 'hero'], ['.article-next', 'guide_next'], ['.steps', 'steps'], ['.site-footer', 'footer'], ['.closing', 'closing']]) {
    if (link.closest(selector)) return position;
  }
  return 'other';
}

export function initAttribution(env) {
  const document = env.document;
  const notice = document.querySelector('[data-acquisition]');
  if (!notice) return;
  const button = notice.querySelector('[data-acquisition-toggle]');
  const status = notice.querySelector('[data-acquisition-status]');
  let storage;
  let record;
  let active = false;
  let pendingClick;
  let mode = 'off';
  const controllers = new Set();
  const retries = new Set();
  const links = new Map();
  const now = () => env.Date.now();
  const dnt = () => [env.navigator?.doNotTrack, env.navigator?.msDoNotTrack, env.doNotTrack].some(value => value === '1' || value === 'yes');
  const ui = (text, canToggle = false) => {
    if (status) status.textContent = text;
    if (button) {
      button.hidden = false;
      button.disabled = !canToggle;
      button.textContent = mode === 'active' ? '停用来源计量' : '恢复来源计量';
    }
  };
  const stop = (reason, text, canToggle = false) => {
    active = false;
    mode = reason;
    pendingClick = undefined;
    for (const timer of retries) env.clearTimeout(timer);
    retries.clear();
    for (const controller of controllers) controller.abort();
    controllers.clear();
    for (const [link, original] of links) link.setAttribute('href', original);
    ui(text, canToggle);
  };
  const allowed = () => {
    if (!active) return false;
    if (dnt()) { stop('dnt', '浏览器已开启 DNT，来源计量未启用。'); return false; }
    try {
      if (storage.getItem(OPTOUT_KEY) === '1') { stop('optout', '来源计量已停用。', true); return false; }
      return true;
    } catch { stop('storage', '浏览器存储不可用，来源计量未启用。'); return false; }
  };
  const persist = () => {
    try { storage.setItem(RECORD_KEY, JSON.stringify(record)); return true; }
    catch { stop('storage', '浏览器存储不可用，来源计量未启用。'); return false; }
  };
  const post = async (endpoint, body) => {
    if (!allowed()) return false;
    const controller = new env.AbortController();
    controllers.add(controller);
    const timeout = env.setTimeout(() => controller.abort(), 3000);
    try {
      const response = await env.fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), credentials: 'omit', keepalive: true, cache: 'no-store', referrerPolicy: 'no-referrer', signal: controller.signal });
      return response.ok;
    } catch { return false; }
    finally { env.clearTimeout(timeout); controllers.delete(controller); }
  };
  const submitVisit = () => {
    if (!allowed() || record.visitSent || record.visitAttempts >= 2) return;
    const sentRecord = record;
    record.visitAttempts++;
    if (!persist()) return;
    void post('/_acquisition/visits', { token: record.token, source: record.source, landing_page: record.landing_page }).then(success => {
      if (!active || record !== sentRecord || !allowed()) return;
      if (success) {
        record.visitSent = true;
        if (!persist()) return;
        if (pendingClick?.token === record.token) {
          const click = pendingClick;
          pendingClick = undefined;
          void post('/_acquisition/clicks', click);
        }
      } else if (record.visitAttempts < 2) {
        const retry = env.setTimeout(() => { retries.delete(retry); submitVisit(); }, 750);
        retries.add(retry);
      }
    });
  };
  let registerUrl;
  const decorate = () => {
    if (!allowed()) return;
    const destination = new URL(registerUrl);
    destination.searchParams.set('acquisition_token', record.token);
    for (const link of links.keys()) link.setAttribute('href', destination.href);
  };
  const start = () => {
    if (dnt()) { stop('dnt', '浏览器已开启 DNT，来源计量未启用。'); return; }
    try {
      storage = env.localStorage;
      if (storage.getItem(OPTOUT_KEY) === '1') { stop('optout', '来源计量已停用。', true); return; }
      if (!env.crypto?.getRandomValues || !env.fetch || !env.AbortController || env.isSecureContext === false) {
        stop('unsupported', '当前浏览器不支持来源计量，注册链接保持原样。'); return;
      }
      const saved = storage.getItem(RECORD_KEY);
      let existing;
      try { existing = JSON.parse(saved); } catch { /* Invalid records start a fresh period. */ }
      if (validRecord(existing, now())) record = existing;
      else {
        const bytes = env.crypto.getRandomValues(new Uint8Array(32));
        record = { v: 1, token: Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join(''), createdAt: now(), source: classifySource(document.referrer, env.location.origin), landing_page: env.location.pathname, visitAttempts: 0, visitSent: false };
      }
      active = true;
      mode = 'active';
      if (!persist()) return;
      decorate();
      ui('来源计量已启用，可随时停用。', true);
      submitVisit();
    } catch { stop('storage', '浏览器存储或随机标识不可用，来源计量未启用。'); }
  };

  try {
    const site = new URL(notice.dataset.siteOrigin);
    const registration = new URL(notice.dataset.registerUrl);
    const robots = document.querySelector('meta[name="robots"]');
    if (site.origin !== notice.dataset.siteOrigin || env.location.origin !== site.origin || site.protocol !== 'https:' || !LANDING_PAGES.has(env.location.pathname) || robots?.content?.includes('noindex')) {
      stop('environment', '当前预览或域名未启用来源计量。'); return;
    }
    if (registration.protocol !== 'https:' || registration.username || registration.password || registration.search || registration.hash) {
      stop('environment', '注册参数未启用来源计量。'); return;
    }
    registerUrl = registration.href;
    for (const link of document.querySelectorAll('a[href]')) {
      try {
        const original = link.getAttribute('href');
        if (new URL(original, env.location.origin).href === registerUrl) links.set(link, original);
      } catch { /* Non-URL anchors are not registration links. */ }
    }
    for (const link of links.keys()) {
      link.addEventListener('click', () => {
        // Navigation is native: never await a request or cancel the click.
        try {
          if (!allowed()) return;
          if (!validRecord(record, now())) start();
          if (!allowed()) return;
          if (!record.clickPosition) {
            record.clickPosition = clickPosition(link);
            if (!persist()) return;
          }
          const click = { token: record.token, position: record.clickPosition };
          if (!record.visitSent) pendingClick = click;
          void post('/_acquisition/clicks', click);
        } catch { stop('error', '来源计量暂不可用，注册链接保持原样。'); }
      });
    }
    button?.addEventListener('click', () => {
      if (dnt()) { stop('dnt', '浏览器已开启 DNT，来源计量未启用。'); return; }
      try {
        if (mode === 'active') {
          storage.setItem(OPTOUT_KEY, '1');
          storage.removeItem(RECORD_KEY);
          stop('optout', '来源计量已停用。', true);
        } else if (mode === 'optout') {
          storage.removeItem(OPTOUT_KEY);
          start();
        }
      } catch { stop('storage', '当前页计量已停用，但浏览器无法保存此选择。'); }
    });
    env.addEventListener('storage', event => {
      if (event.key === OPTOUT_KEY && event.newValue === '1') stop('optout', '来源计量已停用。', !dnt());
    });
    start();
  } catch { stop('error', '来源计量暂不可用，注册链接保持原样。'); }
}

if (typeof window !== 'undefined') {
  try { initAttribution(window); } catch { /* Attribution never blocks page use. */ }
}

