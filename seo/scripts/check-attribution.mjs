import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { pages } from './build.mjs';
import { initAttribution, classifySource, validRecord, RECORD_KEY, OPTOUT_KEY, FIRST_TOUCH_TTL } from '../assets/attribution.js';

const site = 'https://qiaoluapi.com';
const register = 'https://api.qiaoluapi.com/register';
const login = 'https://api.qiaoluapi.com/login';
const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };

function element(href, selector) {
  const listeners = new Map();
  return {
    href, hidden: true, disabled: false, textContent: '',
    getAttribute(name) { return name === 'href' ? this.href : null; },
    setAttribute(name, value) { this[name] = value; },
    closest(value) { return value === selector ? this : null; },
    addEventListener(type, handler) { listeners.set(type, handler); },
    fire(type, event = {}) { return listeners.get(type)?.(event); }
  };
}

function browser(options = {}) {
  const values = options.values || new Map();
  const requests = [];
  const timers = new Map();
  const events = new Map();
  const clock = { now: options.now ?? 1800000000000 };
  let nextTimer = 0;
  let reads = 0;
  const storage = {
    getItem(key) { reads++; if (options.readFails) throw new Error('denied'); return values.get(key) ?? null; },
    setItem(key, value) { if (options.writeFails) throw new Error('quota'); values.set(key, value); },
    removeItem(key) { if (options.writeFails) throw new Error('denied'); values.delete(key); }
  };
  const signup = ['.site-header', '.hero', '.article-next', '.steps', '.site-footer', '.closing', ''].map(selector => element(register, selector));
  const loginLink = element(login, '.site-header');
  const unrelated = element('https://elsewhere.test/register', '.hero');
  const button = element();
  const status = element();
  const notice = { dataset: { siteOrigin: site, registerUrl: register }, querySelector(selector) { return selector === '[data-acquisition-toggle]' ? button : status; } };
  const location = { origin: options.origin ?? site, pathname: options.pathname ?? '/' };
  Object.defineProperty(location, 'search', { get() { throw new Error('Do not read page query, aff, promo, gclid, or supplied acquisition_token'); } });
  const env = {
    location, isSecureContext: true, localStorage: storage,
    navigator: { doNotTrack: options.dnt }, Date: { now: () => clock.now },
    crypto: options.noCrypto ? undefined : webcrypto, AbortController,
    document: {
      referrer: options.referrer ?? 'https://www.google.com/search?q=private-search-term',
      querySelector(selector) { return selector === '[data-acquisition]' ? (options.noNotice ? null : notice) : { content: options.noindex ? 'noindex, nofollow' : 'index, follow' }; },
      querySelectorAll() { return [...signup, loginLink, unrelated]; }
    },
    addEventListener(type, callback) { events.set(type, callback); },
    setTimeout(callback, delay) { const id = ++nextTimer; timers.set(id, { callback, at: clock.now + delay }); return id; },
    clearTimeout(id) { timers.delete(id); },
    fetch(endpoint, request) {
      requests.push({ endpoint, ...request, payload: JSON.parse(request.body) });
      return options.fetch ? options.fetch(endpoint, request) : Promise.resolve({ ok: true });
    }
  };
  return {
    env, values, requests, signup, loginLink, unrelated, button, status, clock,
    get reads() { return reads; },
    emit(type, event) { events.get(type)?.(event); },
    async advance(ms) {
      clock.now += ms;
      for (const [id, timer] of [...timers]) if (timer.at <= clock.now) { timers.delete(id); timer.callback(); }
      await flush();
    }
  };
}

export async function checkAttribution() {
  let checks = 0;
  const ok = (condition, message) => { assert.ok(condition, message); checks++; };
  const equal = (actual, expected, message) => { assert.deepEqual(actual, expected, message); checks++; };
  for (const referrer of ['https://google.com/', 'https://www.google.com/', 'https://www.google.com.hk/search?q=hidden', 'https://www.google.co.jp/']) equal(classifySource(referrer, site), 'google_organic', 'Allow explicitly listed Google hosts');
  for (const referrer of ['https://google.com.evil.test/', 'https://evilgoogle.com/', 'https://www.google.com@evil.test/', 'https://news.google.com.evil.test/', 'https://fake.google.com/']) equal(classifySource(referrer, site), 'referral', 'Do not manufacture Google traffic from lookalike hosts');
  for (const referrer of ['https://www.bing.com/search?q=hidden', 'https://duckduckgo.com/', 'https://www.baidu.com/']) equal(classifySource(referrer, site), 'other_search', 'Classify explicit other search hosts');
  equal(classifySource('', site), 'direct', 'An empty referrer is direct');
  equal(classifySource(site + '/guides/base-url/?aff=ignored', site), 'direct', 'Internal navigation cannot invent a new search source');
  equal(classifySource('not a URL', site), 'direct', 'Malformed input is not search');
  equal(classifySource('https://community.test/topic', site), 'referral', 'Other websites are referral');

  for (const page of pages) {
    const landing = browser({ pathname: page.path });
    initAttribution(landing.env);
    await flush();
    equal(landing.requests[0]?.payload.landing_page, page.path, 'Every generated canonical page is an allowed first-touch landing');
    const next = browser({ values: landing.values, pathname: '/' });
    initAttribution(next.env); await flush();
    equal(JSON.parse(next.values.get(RECORD_KEY)).landing_page, page.path, 'Navigation retains the actual first landing');
  }
  const first = browser();
  initAttribution(first.env);
  const immediately = first.signup.map(link => link.href);
  ok(immediately.every(href => /^[a-f0-9]{64}$/u.test(new URL(href).searchParams.get('acquisition_token'))), 'Every real registration link gets a crypto token before navigation');
  equal(first.loginLink.href, login, 'Login links remain unchanged');
  equal(first.unrelated.href, 'https://elsewhere.test/register', 'Other registration destinations remain unchanged');
  const token = new URL(immediately[0]).searchParams.get('acquisition_token');
  equal([...new URL(immediately[0]).searchParams.keys()], ['acquisition_token'], 'Only the fixed token parameter is appended; aff and promo are not attribution');
  await flush();
  equal(first.requests.length, 1, 'A first-touch record submits one visit');
  equal(first.requests[0].payload, { token, source: 'google_organic', landing_page: '/' }, 'The visit body contains only the agreed category and pathname');
  for (const request of first.requests) {
    ok(request.credentials === 'omit' && request.keepalive === true && request.referrerPolicy === 'no-referrer' && request.signal instanceof AbortSignal, 'Requests omit credentials and referrer, survive navigation, and can time out');
    ok(!request.body.includes('private-search-term') && !request.body.includes('?') && !request.body.includes('aff') && !request.body.includes('promo'), 'Never send search terms, page query or full referrer');
  }
  const saved = JSON.parse(first.values.get(RECORD_KEY));
  ok(saved.visitSent && validRecord(saved, first.clock.now), 'Successful visits persist an acknowledgement');
  const returned = browser({ values: first.values, pathname: '/guides/base-url/', referrer: site + '/', now: first.clock.now + FIRST_TOUCH_TTL - 1 });
  initAttribution(returned.env);
  await flush();
  equal(returned.requests.length, 0, 'Internal navigation and returning visitors do not submit another acknowledged visit');
  equal(new URL(returned.signup[0].href).searchParams.get('acquisition_token'), token, 'Token remains the first touch throughout the 30-day period');
  equal(JSON.parse(returned.values.get(RECORD_KEY)).source, 'google_organic', 'A return visit preserves its initial source');
  const expired = browser({ values: new Map(first.values), referrer: '', now: first.clock.now + FIRST_TOUCH_TTL });
  initAttribution(expired.env);
  await flush();
  ok(expired.requests[0].payload.token !== token, 'The exact 30-day boundary starts a new random record');
  equal(expired.requests[0].payload.source, 'direct', 'An expired Google touch does not fabricate another Google visit');
  ok(!validRecord({ ...saved, createdAt: first.clock.now + 1 }, first.clock.now), 'Future timestamps are not a valid local lifetime');
  ok(!validRecord({ ...saved, token: 'a'.repeat(63) }, first.clock.now), 'Malformed tokens cannot be reused');

  const dnt = browser({ dnt: '1', readFails: true });
  initAttribution(dnt.env);
  dnt.signup[0].fire('click');
  equal(dnt.reads, 0, 'DNT is checked before storage is read');
  equal(dnt.requests.length, 0, 'DNT sends no attribution');
  equal(dnt.signup[0].href, register, 'DNT leaves original links untouched');
  ok(dnt.button.disabled, 'DNT cannot be overridden by the page control');

  const optedOut = browser({ values: new Map([[OPTOUT_KEY, '1']]) });
  initAttribution(optedOut.env);
  equal(optedOut.requests.length, 0, 'Saved opt-out survives a new page');
  equal(optedOut.signup[0].href, register, 'Opt-out has no URL tag');
  optedOut.button.fire('click');
  await flush();
  equal(optedOut.requests.length, 1, 'The native button can restore measurement');
  optedOut.button.fire('click');
  equal(optedOut.values.get(OPTOUT_KEY), '1', 'Stopping persists the opt-out');
  ok(!optedOut.values.has(RECORD_KEY), 'Stopping removes the browser touch record');
  equal(optedOut.signup[0].href, register, 'Stopping restores all original registration targets');
  const stoppedRequests = optedOut.requests.length;
  optedOut.signup[0].fire('click');
  await flush();
  equal(optedOut.requests.length, stoppedRequests, 'Stopping suppresses subsequent click requests');

  for (const options of [{ readFails: true }, { writeFails: true }, { noCrypto: true }]) {
    const unavailable = browser(options);
    initAttribution(unavailable.env);
    let prevented = false;
    unavailable.signup[0].fire('click', { preventDefault() { prevented = true; } });
    equal(unavailable.requests.length, 0, 'No storage or crypto means no measurement');
    equal(unavailable.signup[0].href, register, 'Failure retains working registration links');
    ok(!prevented, 'Unavailable storage cannot cancel registration');
  }
  for (const options of [{ origin: 'http://127.0.0.1:4194' }, { noindex: true }, { noNotice: true }, { pathname: '/unknown/' }]) {
    const preview = browser(options);
    initAttribution(preview.env);
    equal(preview.requests.length, 0, 'Preview, noindex, and unlisted paths send nothing');
    equal(preview.signup[0].href, register, 'Preview never carries a source token');
  }

  const failure = browser({ fetch: () => Promise.reject(new Error('offline')) });
  initAttribution(failure.env);
  await flush();
  equal(failure.requests.length, 1, 'A failed visit does not spin in a retry loop');
  await failure.advance(750);
  equal(failure.requests.length, 2, 'A failed visit retries only once in the background');
  const retryReload = browser({ values: failure.values });
  initAttribution(retryReload.env);
  await flush();
  equal(retryReload.requests.length, 0, 'Exhausted attempts do not recur on each page');
  ok(failure.signup[0].href.startsWith(register + '?acquisition_token='), 'An unavailable collector does not break registration');

  const timeout = browser({ fetch: (_url, request) => new Promise((_resolve, reject) => request.signal.addEventListener('abort', () => reject(new Error('timeout')))) });
  initAttribution(timeout.env);
  await timeout.advance(3000);
  ok(timeout.requests[0].signal.aborted, 'Requests have a finite timeout');
  await timeout.advance(750);
  await timeout.advance(3000);
  equal(timeout.requests.length, 2, 'A timeout has at most one retry');

  const clicked = browser();
  initAttribution(clicked.env);
  await flush();
  let prevented = false;
  const result = clicked.signup[0].fire('click', { preventDefault() { prevented = true; } });
  clicked.signup[1].fire('click');
  ok(!prevented && result === undefined, 'Click handling does not await collection or cancel the native link');
  await flush();
  const clicks = clicked.requests.filter(request => request.endpoint === '/_acquisition/clicks');
  equal(clicks.length, 2, 'Repeated clicks are sent for server-side token idempotency');
  equal(clicks.map(request => request.payload), [{ token: JSON.parse(clicked.values.get(RECORD_KEY)).token, position: 'header' }, { token: JSON.parse(clicked.values.get(RECORD_KEY)).token, position: 'header' }], 'Repeat clicks keep the same token and first position, not a client count');

  let resolveVisit;
  const quick = browser({ fetch: endpoint => endpoint.endsWith('/visits') ? new Promise(resolve => { resolveVisit = resolve; }) : Promise.resolve({ ok: true }) });
  initAttribution(quick.env);
  quick.signup[2].fire('click');
  equal(quick.requests.length, 2, 'A fast registration click is sent immediately while the visit is pending');
  resolveVisit({ ok: true });
  await flush();
  equal(quick.requests.length, 3, 'After the visit succeeds, a fast click can be supplemented once without blocking navigation');
  equal(quick.requests[2].payload.position, 'guide_next', 'Supplemented clicks use the first CTA position');
  equal(quick.requests[1].payload.token, quick.requests[2].payload.token, 'The backend can deduplicate the supplemented click');

  const crossTab = browser();
  initAttribution(crossTab.env);
  await flush();
  crossTab.values.set(OPTOUT_KEY, '1');
  crossTab.emit('storage', { key: OPTOUT_KEY, newValue: '1' });
  crossTab.signup[0].fire('click');
  equal(crossTab.requests.length, 1, 'An opt-out in another tab stops subsequent tracking');
  equal(crossTab.signup[0].href, register, 'Cross-tab opt-out also restores registration links');
  const changedDnt = browser();
  initAttribution(changedDnt.env);
  await flush();
  changedDnt.env.navigator.doNotTrack = '1';
  changedDnt.signup[0].fire('click');
  equal(changedDnt.requests.length, 1, 'DNT is rechecked on click');
  equal(changedDnt.signup[0].href, register, 'A new DNT signal removes the URL tag');

  return checks;
}

