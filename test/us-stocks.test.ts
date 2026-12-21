/**
 * 미국 종목 (티커): 어느 주소가 티커를 받는가. 그 사용자의 증권사가 미국 종목을 하는 기능에서만 받고,
 * 나머지는 증권사를 부르기 전에 400 이다. 가짜 fetch 는 토스 명세의 예시로 답한다. 키는 지어낸 값이다.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OrderLog } from '../src/audit.ts';
import { createApp } from '../src/app.ts';
import { TOSS_GAPS_MS, TossClient, type TossGroup } from '../src/brokers/toss/client.ts';
import { tossBroker } from '../src/brokers/toss/index.ts';
import { InputError, parseAvailable, parseOrder, parseSymbol } from '../src/input.ts';
import { Store } from '../src/store.ts';
import { tossConsent } from './helpers.ts';
import { tossSpec } from './toss-spec-helper.ts';

const NO_GAPS = Object.fromEntries(Object.keys(TOSS_GAPS_MS).map((g) => [g, 0])) as Record<TossGroup, number>;
const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64url');

function example(path: string, name: string): any {
  return structuredClone(tossSpec.doc.paths[path].get.responses['200'].content['application/json'].examples[name].value);
}

const usCandle = (date: string, close: string) => ({
  timestamp: `${date}T00:00:00-04:00`, openPrice: close, highPrice: close, lowPrice: close, closePrice: close, volume: '100', currency: 'USD',
});

/** 토스가 가진 애플 지정가 매수 주문 (3주, 185.5달러, 대기) */
const US_ORDER = {
  orderId: 'ord-us-1', symbol: 'AAPL', side: 'BUY', orderType: 'LIMIT', timeInForce: 'DAY', status: 'PENDING',
  price: '185.5', quantity: '3', orderAmount: null, currency: 'USD', orderedAt: '2026-03-25T23:00:00+09:00', canceledAt: null,
  execution: { filledQuantity: '0', averageFilledPrice: null, filledAmount: null, commission: null, tax: null, filledAt: null, settlementDate: null },
};

/** 토스 사용자와 앱. 가짜 토스는 애플(AAPL)의 예시만 답한다. posted 는 토스에 보낸 주문 본문 */
function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'kgw-us-'));
  const store = new Store(join(dir, 'users.json'));
  const asked: string[] = [];
  const posted: { path: string; body: Record<string, unknown> }[] = [];
  const fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    if (url.pathname === '/oauth2/token') return Response.json({ access_token: 'tok-made-up', token_type: 'Bearer', expires_in: 86_400 });
    asked.push(`${init?.method ?? 'GET'} ${url.pathname}${url.search}`);
    if (init?.method === 'POST') {
      posted.push({ path: url.pathname, body: JSON.parse(String(init.body ?? '{}')) });
      return Response.json({ result: { orderId: url.pathname === '/api/v1/orders' ? 'ord-us-1' : 'ord-us-2' } });
    }
    if (url.pathname === '/api/v1/orders/ord-us-1') return Response.json({ result: US_ORDER });
    if (url.pathname === '/api/v1/buying-power') return Response.json(example('/api/v1/buying-power', 'usd'));
    if (url.pathname === '/api/v1/accounts') return Response.json({ result: [{ accountNo: '111-11-111111', accountSeq: 1, accountType: 'BROKERAGE' }] });
    if (url.pathname === '/api/v1/prices') return Response.json(example('/api/v1/prices', 'usStock'));
    if (url.pathname === '/api/v1/stocks') return Response.json(example('/api/v1/stocks', 'usStock'));
    if (url.pathname === '/api/v1/orderbook') return Response.json(example('/api/v1/orderbook', 'usStock'));
    if (url.pathname === '/api/v1/candles') return Response.json({ result: { candles: [usCandle('2026-03-25', '185.70'), usCandle('2026-03-24', '184.20')], nextBefore: null } });
    return Response.json({ error: { requestId: 'r', code: 'not-found', message: '없음' } }, { status: 404 });
  };
  const toss = tossBroker({ client: new TossClient({ rest: 'https://toss.test', fetch, gapsMs: NO_GAPS }), fillCheckWaitsMs: [0] });
  const app = createApp({
    store, brokers: { toss }, orderLog: new OrderLog(join(dir, 'orders.jsonl')),
    admin: { verify: async () => null }, site: { publicOrigin: 'https://gw.test', serverIp: '127.0.0.1' },
  });
  const user = store.createUser({ name: '토스사용자', mode: 'real', permissions: ['info', 'balance', 'buy', 'sell'], broker: 'toss' });
  const { token } = store.redeemInvite(store.createInvite(user.id))!;
  store.updateUser(user.id, { consent: tossConsent() });
  const headers = { authorization: `Bearer ${[token, b64('made-up-id'), b64('made-up-secret')].join('.')}` };
  const get = (path: string) => app.request(path, { headers });
  const post = (path: string, body: unknown) =>
    app.request(path, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { get, post, asked, posted };
}

test('parseSymbol takes a 6-character code always, and a US ticker only when told US is allowed', () => {
  assert.equal(parseSymbol(' 005930 ', false), '005930');
  assert.equal(parseSymbol('0101n0', true), '0101N0');
  for (const [raw, want] of [['nvda', 'NVDA'], ['A', 'A'], ['BRK.B', 'BRK.B'], ['bf-b', 'BF-B']]) assert.equal(parseSymbol(raw, true), want);
  assert.throws(() => parseSymbol('NVDA', false), (e: unknown) => e instanceof InputError && e.message === '종목코드는 6자리여야 합니다 (예: 005930).');
  for (const bad of ['5930', '', 'NVDA1', 'TOOLONGX', 'BRK.', '.B', 'A B', 'AAPL/', '삼성전자']) {
    assert.throws(() => parseSymbol(bad, true), (e: unknown) => e instanceof InputError && /6자리[^\n]*미국 티커/.test(e.message), bad);
  }
});

test('me lists the features that take a US ticker (usFeatures)', async () => {
  const { get } = setup();
  const me = (await (await get('/api/me')).json()) as { usFeatures: string[] };
  assert.deepEqual(me.usFeatures, ['search', 'stock', 'chart', 'orderbook', 'profile', 'balance', 'orders', 'available', 'order', 'amend']);
});

test('a Toss user gets a US stock by its ticker on the four quote addresses, in dollars', async () => {
  const { get, asked } = setup();
  const stock = await get('/api/stocks/aapl');
  assert.equal(stock.status, 200);
  const body = (await stock.json()) as Record<string, unknown>;
  assert.deepEqual([body.code, body.name, body.price, body.currency], ['AAPL', '애플', 185.7, 'USD']);
  assert.ok(asked.includes('GET /api/v1/prices?symbols=AAPL'), asked.join(' | '));
  for (const path of ['/api/stocks/AAPL/orderbook', '/api/stocks/AAPL/profile', '/api/stocks/AAPL/chart?period=day&count=2']) {
    const r = await get(path);
    assert.equal(r.status, 200, path);
    assert.equal(((await r.json()) as { currency?: string }).currency, 'USD', path);
  }
});

test('parseOrder reads a US order only when told US is allowed: a ticker, whole shares, a dollar price', () => {
  const limit = { code: 'nvda', qty: 3, type: 'limit', price: 185.5 };
  assert.deepEqual(parseOrder(limit, true), { code: 'NVDA', qty: 3, type: 'limit', price: 185.5, confirm: false, waitSec: 0, confirmHighValue: false, currency: 'USD' });
  assert.equal(parseOrder({ code: 'NVDA', qty: 1, type: 'limit', price: 0.1234 }, true).price, 0.1234, 'under one dollar: four decimals');
  assert.equal(parseOrder({ code: 'NVDA', qty: 1, type: 'market' }, true).price, null);
  assert.throws(() => parseOrder(limit, false), (e: unknown) => e instanceof InputError && e.message === '종목코드는 6자리여야 합니다 (예: 005930).');
  const refused = (body: unknown, re: RegExp) => assert.throws(() => parseOrder(body, true), (e: unknown) => e instanceof InputError && re.test(e.message), JSON.stringify(body));
  refused({ ...limit, price: 185.555 }, /달러[^\n]*둘째 자리/);
  refused({ ...limit, price: 0.12345 }, /달러[^\n]*넷째 자리/);
  refused({ ...limit, price: 0 }, /달러/);
  refused({ ...limit, price: '185.5' }, /달러/);
  refused({ ...limit, qty: 1.5 }, /qty 는 1 이상의 정수/);
  refused({ code: 'NVDA', qty: 1, type: 'market', price: 185.5 }, /price 를 넣지 않습니다/);
  // 국내 종목은 그대로: 정수 가격만, currency 없음
  assert.equal('currency' in parseOrder({ code: '005930', qty: 1, type: 'limit', price: 70000 }, true), false);
  assert.throws(() => parseOrder({ code: '005930', qty: 1, type: 'limit', price: 70000.5 }, true), InputError);
});

test('parseAvailable reads a dollar price for a ticker only when told US is allowed', () => {
  assert.deepEqual(parseAvailable({ code: 'aapl', side: 'buy', price: '185.5' }, true), { code: 'AAPL', side: 'buy', price: 185.5 });
  assert.throws(() => parseAvailable({ code: 'AAPL', side: 'buy', price: '185.5' }, false), InputError);
  assert.throws(() => parseAvailable({ code: 'AAPL', side: 'buy', price: '185.555' }, true), (e: unknown) => e instanceof InputError && /달러/.test(e.message));
  assert.throws(() => parseAvailable({ code: '005930', side: 'buy', price: '70000.5' }, true), InputError);
});

test('a Toss user asks the dollar buying power for a US ticker', async () => {
  const { get, asked } = setup();
  const r = await get('/api/orders/available?side=buy&code=AAPL&price=185.5');
  assert.equal(r.status, 200);
  const body = (await r.json()) as Record<string, unknown>;
  assert.deepEqual([body.code, body.price, body.orderableCash, body.currency], ['AAPL', 185.5, 3500.5, 'USD']);
  assert.ok(asked.includes('GET /api/v1/buying-power?currency=USD'), asked.join(' | '));
});

test('a US buy is previewed in dollars with nothing sent, then sent once with the ticker and the decimal price', async () => {
  const { post, posted } = setup();
  const order = { code: 'aapl', qty: 3, type: 'limit', price: 185.5 };
  const preview = await post('/api/orders/buy', order);
  assert.equal(preview.status, 200);
  const shown = (await preview.json()) as { preview: boolean; order: Record<string, unknown> };
  assert.equal(shown.preview, true);
  assert.deepEqual(shown.order, { side: 'buy', code: 'AAPL', qty: 3, type: 'limit', price: 185.5, mode: 'real', currency: 'USD' });
  assert.equal(posted.length, 0, 'a preview sends nothing');

  const sent = await post('/api/orders/buy', { ...order, confirm: true });
  assert.equal(sent.status, 200);
  const done = (await sent.json()) as { outcome: string; orderNo: string; order: Record<string, unknown>; fill: Record<string, unknown> };
  assert.deepEqual([done.outcome, done.orderNo, done.order.currency], ['accepted', 'ord-us-1', 'USD']);
  assert.deepEqual([done.fill.status, done.fill.filledQty, done.fill.remainingQty], ['open', 0, 3]);
  assert.equal(posted.length, 1);
  const { clientOrderId, ...body } = posted[0].body;
  assert.equal(posted[0].path, '/api/v1/orders');
  assert.deepEqual(body, { symbol: 'AAPL', side: 'BUY', orderType: 'LIMIT', quantity: '3', price: '185.5' });
  assert.equal(typeof clientOrderId, 'string');
});

test('a US market sell sends whole shares and no price', async () => {
  const { post, posted } = setup();
  const sent = await post('/api/orders/sell', { code: 'AAPL', qty: 2, type: 'market', confirm: true });
  assert.equal(sent.status, 200);
  const { clientOrderId, ...body } = posted[0].body;
  assert.deepEqual(body, { symbol: 'AAPL', side: 'SELL', orderType: 'MARKET', quantity: '2' });
});

test('a US modify changes the price only: no quantity is sent to Toss, and a quantity other than the order\'s is refused before sending', async () => {
  const { post, posted } = setup();
  const wrong = await post('/api/orders/modify', { orderNo: 'ord-us-1', code: 'AAPL', qty: 2, price: 186, confirm: true });
  assert.equal(wrong.status, 400);
  assert.match(((await wrong.json()) as { error: string }).error, /미국 주식[^\n]*가격만[^\n]*qty[^\n]*3/);
  const bad = await post('/api/orders/modify', { orderNo: 'ord-us-1', code: 'AAPL', qty: 3, price: 186.123, confirm: true });
  assert.equal(bad.status, 400);
  assert.equal(posted.length, 0, 'nothing was sent');

  const preview = await post('/api/orders/modify', { orderNo: 'ord-us-1', code: 'AAPL', qty: 3, price: 186.25 });
  const shown = (await preview.json()) as { preview: boolean; message: string; order: Record<string, unknown> };
  assert.equal(shown.preview, true);
  assert.match(shown.message, /지정가 186\.25달러로 정정[^\n]*수량은 바꾸지 않습니다/);
  assert.equal(shown.order.currency, 'USD');

  const sent = await post('/api/orders/modify', { orderNo: 'ord-us-1', code: 'AAPL', qty: 3, price: 186.25, confirm: true });
  assert.equal(sent.status, 200);
  assert.deepEqual(posted, [{ path: '/api/v1/orders/ord-us-1/modify', body: { orderType: 'LIMIT', price: '186.25' } }]);
  const done = (await sent.json()) as { orderNo: string; originalOrderNo: string };
  assert.deepEqual([done.orderNo, done.originalOrderNo], ['ord-us-2', 'ord-us-1']);
});

test('order-status takes a ticker and answers the US order in dollars', async () => {
  const { get } = setup();
  const r = await get('/api/orders/ord-us-1?code=aapl');
  assert.equal(r.status, 200);
  const body = (await r.json()) as Record<string, unknown>;
  assert.deepEqual([body.code, body.status, body.orderQty, body.remainingQty, body.currency], ['AAPL', 'open', 3, 3, 'USD']);
});

test('a US cancel cancels the whole remaining quantity with an empty body', async () => {
  const { post, posted } = setup();
  const sent = await post('/api/orders/cancel', { orderNo: 'ord-us-1', code: 'AAPL', confirm: true });
  assert.equal(sent.status, 200);
  assert.deepEqual(posted, [{ path: '/api/v1/orders/ord-us-1/cancel', body: {} }]);
});
