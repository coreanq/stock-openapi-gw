/**
 * 토스 시세 (src/brokers/toss/market.ts): 종목 시세·검색·상장 정보·차트·호가·지수.
 * 가짜 fetch 는 토스 명세(test/fixtures/toss-spec.json)의 예시로 답한다. 키는 지어낸 값이다.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OrderLog } from '../src/audit.ts';
import { createApp } from '../src/app.ts';
import { TOSS_GAPS_MS, TossClient, TossError, type TossGroup, type TossRequest } from '../src/brokers/toss/client.ts';
import { tossBroker, type TossCreds } from '../src/brokers/toss/index.ts';
import { decimal } from '../src/brokers/toss/market.ts';
import type { Ops } from '../src/brokers/ops.ts';
import { InputError, type ChartQuery } from '../src/input.ts';
import { Store, type User } from '../src/store.ts';
import { tossConsent } from './helpers.ts';
import { resolveRef, tossSpec } from './toss-spec-helper.ts';

const REST = 'https://toss.test';
const NO_GAPS = Object.fromEntries(Object.keys(TOSS_GAPS_MS).map((g) => [g, 0])) as Record<TossGroup, number>;
const CREDS: TossCreds = { clientId: 'made-up-client', clientSecret: 'made-up-secret', accountSeq: null };

/** 한국 시각 "2026-03-25T10:00:00" → ms */
const kst = (local: string) => Date.parse(`${local}+09:00`);

/** 명세의 200 응답 예시 하나 (본문 그대로) */
function example(path: string, name: string): any {
  return structuredClone(tossSpec.doc.paths[path].get.responses['200'].content['application/json'].examples[name].value);
}

/** 명세의 공통 응답(#/components/responses/...)의 예시 본문 */
function sharedExample(name: string): any {
  return structuredClone((resolveRef(`#/components/responses/${name}`) as any).content['application/json'].example);
}

const PRICES = '/api/v1/prices';
const CANDLES = '/api/v1/candles';
const ORDERBOOK = '/api/v1/orderbook';
const STOCKS = '/api/v1/stocks';
const STOCKS_ALL = '/api/v1/stocks/all';
const INDICATOR_PRICES = '/api/v1/market-indicators/prices';
const INDICATOR_CANDLES = '/api/v1/market-indicators/{symbol}/candles';

type Reply = { status?: number; body: unknown; delayMs?: number };

/** 가짜 토스. 토큰은 늘 주고, 그 밖에는 경로마다 줄 세운 답을 하나씩 준다 (없으면 418) */
class FakeToss {
  urls: string[] = [];
  private readonly queues = new Map<string, Reply[]>();

  reply(path: string, ...replies: Reply[]): void {
    this.queues.set(path, [...(this.queues.get(path) ?? []), ...replies]);
  }

  fetch = async (input: string | URL | Request): Promise<Response> => {
    const url = new URL(String(input));
    if (url.pathname === '/oauth2/token') return Response.json({ access_token: 'tok-made-up', token_type: 'Bearer', expires_in: 86_400 });
    this.urls.push(String(input));
    const r = this.queues.get(url.pathname)?.shift();
    if (!r) return Response.json({ error: { requestId: 'r', code: 'no-reply', message: `준비된 답 없음 ${url.pathname}` } }, { status: 418 });
    if (r.delayMs) await new Promise((resolve) => setTimeout(resolve, r.delayMs));
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200, headers: { 'content-type': 'application/json' } });
  };
}

interface Called {
  group: TossGroup;
  method: string;
  path: string;
  query: Record<string, string>;
}

type MarketOps = Required<Pick<Ops<TossCreds>, 'stockInfo' | 'stockChart' | 'orderbook' | 'stockProfile' | 'searchStocks' | 'indexInfo' | 'indexChart'>>;

/** 토스 브로커와 가짜 토스. calls 는 시세 함수가 client.call 에 넘긴 그룹·경로·질의 (토큰 발급은 빼고) */
function setup(nowMs = kst('2026-03-25T10:00:00')) {
  const fake = new FakeToss();
  const client = new TossClient({ rest: REST, fetch: fake.fetch, gapsMs: NO_GAPS });
  const calls: Called[] = [];
  const call = client.call.bind(client);
  client.call = (async (userId: string, creds: TossCreds, group: TossGroup, req: TossRequest) => {
    calls.push({ group, method: req.method, path: req.path, query: { ...req.query } });
    return call(userId, creds, group, req);
  }) as TossClient['call'];
  const clock = { now: nowMs };
  const broker = tossBroker({ client, now: () => clock.now });
  const ops = broker.ops as MarketOps;
  const ctx = (userId = 'u1') => ({ user: { id: userId, mode: 'real' } as unknown as User, creds: CREDS });
  return { fake, calls, clock, broker, ops, ctx };
}

const STOCK_INFO_NULLS = {
  upperLimit: null, lowerLimit: null, high250: null, low250: null, marketCap: null,
  per: null, pbr: null, eps: null, roe: null, sales: null, operatingProfit: null, netIncome: null,
};

// ── 숫자 읽기 ─────────────────────────────────────────

test('decimal reads decimal strings, and anything else is null, never NaN', () => {
  assert.equal(decimal('72000'), 72000);
  assert.equal(decimal('2812.45'), 2812.45);
  assert.equal(decimal('-1.5'), -1.5);
  assert.equal(decimal('+3'), 3);
  assert.equal(decimal(5), 5);
  for (const bad of ['', ' ', 'abc', '1e3', '0x10', 'Infinity', 'NaN', '1,000', '.', null, undefined, {}, true]) {
    assert.equal(decimal(bad), null, String(bad));
  }
});

// ── 종목 시세 ─────────────────────────────────────────

/** 종목 시세의 현재가·종목 정보 답 (삼성전자) */
function quote(fake: FakeToss) {
  fake.reply(PRICES, { body: example(PRICES, 'krStock') });
  fake.reply(STOCKS, { body: example(STOCKS, 'krxStock') });
}

test('stockInfo asks prices and stocks together, then the two latest daily candles, and maps today\'s candle', async () => {
  const { fake, calls, ops, ctx } = setup(kst('2026-03-25T10:00:00'));
  quote(fake);
  fake.reply(CANDLES, { body: example(CANDLES, 'dailyCandles') });
  const r = await ops.stockInfo(ctx(), '005930');
  assert.deepEqual(calls, [
    { group: 'MARKET_DATA', method: 'GET', path: PRICES, query: { symbols: '005930' } },
    { group: 'STOCK', method: 'GET', path: STOCKS, query: { symbols: '005930' } },
    { group: 'MARKET_DATA_CHART', method: 'GET', path: CANDLES, query: { symbol: '005930', interval: '1d', count: '2' } },
  ]);
  // 전일 종가 71600 (03-24 봉), 72000 - 71600 = 400, 400 / 71600 = 0.5586… %
  assert.deepEqual(r, {
    code: '005930', name: '삼성전자', price: 72000, change: 400, changeRate: 0.56,
    volume: 3521000, open: 71600, high: 72300, low: 71500, ...STOCK_INFO_NULLS,
  });
});

test('stockInfo sends the stocks call before the price call has answered', async () => {
  const { fake, calls, ops, ctx } = setup();
  fake.reply(PRICES, { body: example(PRICES, 'krStock'), delayMs: 30 });
  fake.reply(STOCKS, { body: example(STOCKS, 'krxStock') });
  fake.reply(CANDLES, { body: example(CANDLES, 'dailyCandles') });
  const pending = ops.stockInfo(ctx(), '005930');
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(calls.map((c) => c.path), [PRICES, STOCKS], 'both asked while the price answer is still on its way');
  await pending;
});

test('stockInfo leaves open, high, low and volume null when the newest candle is not today (KST)', async () => {
  // 03-26 08:59 KST: 새 일봉이 아직 없다. 전일대비는 그대로 두 봉에서
  const { fake, ops, ctx } = setup(kst('2026-03-26T08:59:00'));
  quote(fake);
  fake.reply(CANDLES, { body: example(CANDLES, 'dailyCandles') });
  assert.deepEqual(await ops.stockInfo(ctx(), '005930'), {
    code: '005930', name: '삼성전자', price: 72000, change: 400, changeRate: 0.56,
    volume: null, open: null, high: null, low: null, ...STOCK_INFO_NULLS,
  });
});

/** 삼성전자 현재가 한 줄 (시각·가격만 바꿔서) */
const priceRow = (timestamp: unknown, lastPrice: string) => ({ result: [{ symbol: '005930', timestamp, lastPrice, currency: 'KRW' }] });

test('stockInfo with a price stamped on a later day than the newest candle takes that candle\'s close as the previous close', async () => {
  // 03-26 08:10 KST (NXT 프리마켓): 최신 일봉은 03-25 (종가 72000)
  const { fake, ops, ctx } = setup(kst('2026-03-26T08:10:00'));
  fake.reply(PRICES, { body: priceRow('2026-03-26T08:10:00+09:00', '72500') });
  fake.reply(STOCKS, { body: example(STOCKS, 'krxStock') });
  fake.reply(CANDLES, { body: example(CANDLES, 'dailyCandles') });
  // 72500 - 72000 = 500, 500 / 72000 = 0.6944… %
  assert.deepEqual(await ops.stockInfo(ctx(), '005930'), {
    code: '005930', name: '삼성전자', price: 72500, change: 500, changeRate: 0.69,
    volume: null, open: null, high: null, low: null, ...STOCK_INFO_NULLS,
  });
});

test('stockInfo without a readable price time gives no change, and keeps today\'s candle', async () => {
  for (const timestamp of [null, 'soon', undefined]) {
    const { fake, ops, ctx } = setup(kst('2026-03-25T10:00:00'));
    fake.reply(PRICES, { body: priceRow(timestamp, '72000') });
    fake.reply(STOCKS, { body: example(STOCKS, 'krxStock') });
    fake.reply(CANDLES, { body: example(CANDLES, 'dailyCandles') });
    assert.deepEqual(await ops.stockInfo(ctx(), '005930'), {
      code: '005930', name: '삼성전자', price: 72000, change: null, changeRate: null,
      volume: 3521000, open: 71600, high: 72300, low: 71500, ...STOCK_INFO_NULLS,
    }, String(timestamp));
  }
});

test('stockInfo with a price older than the newest candle gives no change', async () => {
  const { fake, ops, ctx } = setup(kst('2026-03-25T10:00:00'));
  fake.reply(PRICES, { body: priceRow('2026-03-24T15:30:00+09:00', '71600') });
  fake.reply(STOCKS, { body: example(STOCKS, 'krxStock') });
  fake.reply(CANDLES, { body: example(CANDLES, 'dailyCandles') });
  const r = await ops.stockInfo(ctx(), '005930');
  assert.deepEqual([r.change, r.changeRate], [null, null]);
});

test('stockInfo reads the candle date in Korean time: 00:30 KST on the 25th is still the 25th', async () => {
  const { fake, ops, ctx } = setup(kst('2026-03-25T00:30:00'));
  quote(fake);
  fake.reply(CANDLES, { body: example(CANDLES, 'dailyCandles') });
  assert.equal((await ops.stockInfo(ctx(), '005930')).open, 71600);
});

test('stockInfo with one candle of the price\'s own day has no previous close, and no stocks row means no name', async () => {
  const { fake, ops, ctx } = setup(kst('2026-03-20T15:00:00'));
  fake.reply(PRICES, { body: priceRow('2026-03-20T14:50:00+09:00', '71000') });
  fake.reply(STOCKS, { body: { result: [] } });
  fake.reply(CANDLES, { body: example(CANDLES, 'lastPage') });
  assert.deepEqual(await ops.stockInfo(ctx(), '005930'), {
    code: '005930', name: null, price: 71000, change: null, changeRate: null,
    volume: 2112000, open: 70800, high: 71200, low: 70500, ...STOCK_INFO_NULLS,
  });
});

test('stockInfo with an unreadable price has no price and no change', async () => {
  const { fake, ops, ctx } = setup(kst('2026-03-25T10:00:00'));
  fake.reply(PRICES, { body: priceRow('2026-03-25T09:30:00+09:00', 'N/A') });
  fake.reply(STOCKS, { body: example(STOCKS, 'krxStock') });
  fake.reply(CANDLES, { body: example(CANDLES, 'dailyCandles') });
  const r = await ops.stockInfo(ctx(), '005930');
  assert.deepEqual([r.price, r.change, r.changeRate, r.open], [null, null, null, 71600]);
});

test('stockInfo fails as a whole with the Toss error when the candle call fails after the price call', async () => {
  const { fake, calls, ops, ctx } = setup();
  quote(fake);
  fake.reply(CANDLES, { status: 500, body: sharedExample('InternalErrorMarketData') });
  await assert.rejects(ops.stockInfo(ctx(), '005930'), (e: unknown) => {
    assert.ok(e instanceof TossError);
    assert.equal(e.message, '토스 오류: 처리 중 문제가 생겼어요. 잠시 후 다시 시도해주세요.');
    return true;
  });
  assert.deepEqual(calls.map((c) => c.path), [PRICES, STOCKS, CANDLES]);
});

test('stockInfo fails as a whole with the Toss error when the stocks call fails, and asks for no candles', async () => {
  const { fake, calls, ops, ctx } = setup();
  fake.reply(PRICES, { body: example(PRICES, 'krStock') });
  fake.reply(STOCKS, { status: 500, body: sharedExample('InternalErrorStock') });
  await assert.rejects(ops.stockInfo(ctx(), '005930'), (e: unknown) => e instanceof TossError && e.status === 500);
  assert.deepEqual(calls.map((c) => c.path), [PRICES, STOCKS]);
});

// ── 미국 종목 시세 (달러) ───────────────────────────────

/** 미국 일봉 한 개. 토스 일봉의 시각은 "현지 자정" 이라 오프셋을 받는다 (거래일은 적힌 날짜) */
const usDaily = (date: string, close: string, offset = '-04:00') => ({
  timestamp: `${date}T00:00:00${offset}`, openPrice: '184.90', highPrice: '186.20', lowPrice: '184.10', closePrice: close, volume: '51200300', currency: 'USD',
});
const US_CANDLES = { result: { candles: [usDaily('2026-03-25', '185.70'), usDaily('2026-03-24', '184.20')], nextBefore: null } };

/** 애플의 현재가(시각을 바꿀 수 있다)·종목 정보·일봉 두 개 */
function usQuote(fake: FakeToss, timestamp = '2026-03-25T22:30:00.456+09:00', candles: unknown = US_CANDLES) {
  const prices = example(PRICES, 'usStock');
  prices.result[0].timestamp = timestamp;
  fake.reply(PRICES, { body: prices });
  fake.reply(STOCKS, { body: example(STOCKS, 'usStock') });
  fake.reply(CANDLES, { body: candles });
}

// 전일 종가 184.20 (03-24 봉), 185.70 − 184.20 = 1.5, 1.5 / 184.20 = 0.8143… %
const AAPL_QUOTE = {
  code: 'AAPL', name: '애플', price: 185.7, change: 1.5, changeRate: 0.81,
  volume: 51200300, open: 184.9, high: 186.2, low: 184.1, ...STOCK_INFO_NULLS, currency: 'USD',
};

test('stockInfo answers a US stock in dollars with currency "USD"; a won answer carries no currency', async () => {
  const { fake, calls, ops, ctx } = setup(kst('2026-03-25T23:00:00'));
  usQuote(fake);
  assert.deepEqual(await ops.stockInfo(ctx(), 'AAPL'), AAPL_QUOTE);
  assert.deepEqual(calls.map((c) => [c.path, c.query]), [
    [PRICES, { symbols: 'AAPL' }], [STOCKS, { symbols: 'AAPL' }], [CANDLES, { symbol: 'AAPL', interval: '1d', count: '2' }],
  ]);
  quote(fake);
  fake.reply(CANDLES, { body: example(CANDLES, 'dailyCandles') });
  assert.equal('currency' in (await ops.stockInfo(ctx(), '005930')), false);
});

test('a US price stamped after Korean midnight still belongs to that US trading day', async () => {
  // 03-26 02:00 KST = 미국 03-25 정규장. 한국 날짜로 고르면 03-25 봉(오늘 봉)을 전일 종가로 잘못 쓴다
  const { fake, ops, ctx } = setup(kst('2026-03-26T02:00:00'));
  usQuote(fake, '2026-03-26T02:00:00.000+09:00');
  assert.deepEqual(await ops.stockInfo(ctx(), 'AAPL'), AAPL_QUOTE);
});

test('a US daily candle\'s trading day is the date written in it, whatever offset it carries', async () => {
  const { fake, ops, ctx } = setup(kst('2026-03-25T23:00:00'));
  usQuote(fake, undefined, { result: { candles: [usDaily('2026-03-25', '185.70', '+09:00'), usDaily('2026-03-24', '184.20', '+09:00')], nextBefore: null } });
  assert.deepEqual(await ops.stockInfo(ctx(), 'AAPL'), AAPL_QUOTE);
});

test('a US price from the next trading day (the Korean-daytime session) is compared with the newest candle, and today\'s values are null', async () => {
  // 03-26 09:30 KST 는 미국 03-26 거래일의 데이마켓. 최신 봉은 아직 03-25 → 전일 종가 185.70
  const { fake, ops, ctx } = setup(kst('2026-03-26T09:31:00'));
  const prices = example(PRICES, 'usStock');
  Object.assign(prices.result[0], { timestamp: '2026-03-26T09:30:00.000+09:00', lastPrice: '186.20' });
  fake.reply(PRICES, { body: prices });
  fake.reply(STOCKS, { body: example(STOCKS, 'usStock') });
  fake.reply(CANDLES, { body: US_CANDLES });
  assert.deepEqual(await ops.stockInfo(ctx(), 'AAPL'), {
    ...AAPL_QUOTE, price: 186.2, change: 0.5, changeRate: 0.27, volume: null, open: null, high: null, low: null,
  });
});

test('stockInfo refuses a currency that is neither won nor dollar with a 400 before asking for candles', async () => {
  const { fake, calls, ops, ctx } = setup();
  const prices = example(PRICES, 'usStock');
  prices.result[0].currency = 'JPY';
  fake.reply(PRICES, { body: prices });
  fake.reply(STOCKS, { body: example(STOCKS, 'usStock') });
  await assert.rejects(ops.stockInfo(ctx(), 'AAPL'), (e: unknown) => e instanceof InputError && e.message.includes('JPY'));
  assert.deepEqual(calls.map((c) => c.path), [PRICES, STOCKS]);
});

test('stockInfo answers 400 when Toss has no price row for the code', async () => {
  const { fake, ops, ctx } = setup();
  fake.reply(PRICES, { body: { result: [] } });
  fake.reply(STOCKS, { body: { result: [] } });
  await assert.rejects(ops.stockInfo(ctx(), '999999'), (e: unknown) => e instanceof InputError && e.message.includes('999999'));
});

// ── 종목 검색 ─────────────────────────────────────────

const KOSDAQ_LIST = {
  result: [
    { symbol: '247540', name: '에코프로비엠', securityType: 'STOCK', isCommonShare: true, isinCode: 'KR7247540004' },
    { symbol: '091990', name: '셀트리온헬스케어', securityType: 'STOCK', isCommonShare: true, isinCode: 'KR7091990002' },
  ],
};

/** 첫 검색의 두 번 다운로드 (코스피, 코스닥) */
function lists(fake: FakeToss, times = 1) {
  for (let i = 0; i < times; i += 1) {
    fake.reply(STOCKS_ALL, { body: example(STOCKS_ALL, 'kospi') }, { body: KOSDAQ_LIST });
  }
}

test('searchStocks downloads the KOSPI and KOSDAQ lists and matches like Kiwoom', async () => {
  const { fake, calls, ops, ctx } = setup();
  lists(fake);
  assert.deepEqual(await ops.searchStocks(ctx(), 'kodex'), { query: 'kodex', items: [{ code: '069500', name: 'KODEX 200', market: 'ETF' }], truncated: false });
  assert.deepEqual(calls, [
    { group: 'STOCK_ALL', method: 'GET', path: STOCKS_ALL, query: { market: 'KOSPI' } },
    { group: 'STOCK_ALL', method: 'GET', path: STOCKS_ALL, query: { market: 'KOSDAQ' } },
    // 티커처럼 생긴 검색어는 미국 종목인지 한 번 물어본다 (답이 없으면 국내 결과만)
    { group: 'STOCK', method: 'GET', path: STOCKS, query: { symbols: 'KODEX' } },
  ]);
  assert.deepEqual((await ops.searchStocks(ctx(), '삼성')).items, [{ code: '005930', name: '삼성전자', market: '코스피' }]);
  assert.deepEqual((await ops.searchStocks(ctx(), '247540')).items, [{ code: '247540', name: '에코프로비엠', market: '코스닥' }]);
  assert.deepEqual((await ops.searchStocks(ctx(), '2475')).items, [], 'a code matches only whole, as in Kiwoom');
  assert.equal(calls.length, 3, 'later searches the same day use the cached list, and a Korean word or a number asks nothing more');
});

test('searchStocks finds a US stock by its ticker with one /stocks call, first in the list, and a failed lookup leaves the Korean results', async () => {
  const { fake, calls, ops, ctx } = setup();
  lists(fake);
  fake.reply(STOCKS, { body: example(STOCKS, 'usStock') });
  assert.deepEqual(await ops.searchStocks(ctx(), 'aapl'), { query: 'aapl', items: [{ code: 'AAPL', name: '애플', market: 'NASDAQ' }], truncated: false });
  assert.deepEqual(calls.at(-1), { group: 'STOCK', method: 'GET', path: STOCKS, query: { symbols: 'AAPL' } });
  // 국내 종목이 답으로 오면 (원화) 미국 종목으로 넣지 않는다
  fake.reply(STOCKS, { body: example(STOCKS, 'krxStock') });
  assert.deepEqual((await ops.searchStocks(ctx(), 'abc')).items, []);
  // 토스가 실패해도 국내 검색은 그대로
  fake.reply(STOCKS, { status: 500, body: sharedExample('InternalErrorStock') });
  assert.deepEqual((await ops.searchStocks(ctx(), 'KODEX')).items, [{ code: '069500', name: 'KODEX 200', market: 'ETF' }]);
});

test('searchStocks puts an exact name first and returns at most 20 with truncated', async () => {
  const { fake, ops, ctx } = setup();
  const many = Array.from({ length: 25 }, (_, i) => ({ symbol: String(100000 + i), name: `테스트${i}`, securityType: 'STOCK', isCommonShare: true, isinCode: 'x' }));
  fake.reply(STOCKS_ALL, { body: { result: [...many, { symbol: '200000', name: '테스트', securityType: 'STOCK', isCommonShare: true, isinCode: 'x' }] } }, { body: { result: [] } });
  const r = await ops.searchStocks(ctx(), '테스트');
  assert.equal(r.items.length, 20);
  assert.equal(r.truncated, true);
  assert.deepEqual(r.items[0], { code: '200000', name: '테스트', market: '코스피' });
  assert.deepEqual(r.items[1], { code: '100000', name: '테스트0', market: '코스피' });
});

test('the stock list is cached per user for the KST day, refreshed on the next day and dropped with the user', async () => {
  const { fake, calls, clock, broker, ops, ctx } = setup(kst('2026-03-25T23:00:00'));
  lists(fake, 4);
  await ops.searchStocks(ctx('u1'), '삼성');
  await ops.searchStocks(ctx('u1'), '삼성');
  assert.equal(calls.length, 2, 'the second search of the same user makes no call');
  await ops.searchStocks(ctx('u2'), '삼성');
  assert.equal(calls.length, 4, 'another user makes its own download');
  broker.dropUser('u1');
  await ops.searchStocks(ctx('u1'), '삼성');
  assert.equal(calls.length, 6, 'dropUser drops the cached list');
  await ops.searchStocks(ctx('u2'), '삼성');
  assert.equal(calls.length, 6, 'the other user keeps its list');
  clock.now = kst('2026-03-26T00:01:00');
  await ops.searchStocks(ctx('u1'), '삼성');
  assert.equal(calls.length, 8, 'a new KST day downloads again');
});

test('the day\'s list is not cached when either market\'s download is empty', async () => {
  const { fake, calls, ops, ctx } = setup();
  fake.reply(STOCKS_ALL, { body: example(STOCKS_ALL, 'kospi') }, { body: { result: [] } });
  fake.reply(STOCKS_ALL, { body: { result: [] } }, { body: KOSDAQ_LIST });
  lists(fake);
  assert.deepEqual((await ops.searchStocks(ctx(), '삼성')).items, [{ code: '005930', name: '삼성전자', market: '코스피' }], 'an empty KOSDAQ list');
  assert.deepEqual((await ops.searchStocks(ctx(), '247540')).items, [{ code: '247540', name: '에코프로비엠', market: '코스닥' }], 'an empty KOSPI list');
  assert.equal(calls.length, 4, 'each search downloaded again');
  await ops.searchStocks(ctx(), '삼성');
  await ops.searchStocks(ctx(), '삼성');
  assert.equal(calls.length, 6, 'a complete list is cached');
});

test('concurrent first searches of one user share one download', async () => {
  const { fake, calls, ops, ctx } = setup();
  fake.reply(STOCKS_ALL, { body: example(STOCKS_ALL, 'kospi'), delayMs: 20 }, { body: KOSDAQ_LIST });
  const [a, b] = await Promise.all([ops.searchStocks(ctx(), '삼성'), ops.searchStocks(ctx(), 'KODEX')]);
  assert.equal(a.items[0].code, '005930');
  assert.equal(b.items[0].code, '069500');
  assert.equal(calls.filter((c) => c.path === STOCKS_ALL).length, 2);
});

test('a failed download is not cached, and one that lands after dropUser is not kept', async () => {
  const { fake, calls, broker, ops, ctx } = setup();
  fake.reply(STOCKS_ALL, { status: 500, body: sharedExample('InternalErrorStock') });
  await assert.rejects(ops.searchStocks(ctx(), '삼성'), TossError);
  lists(fake);
  assert.equal((await ops.searchStocks(ctx(), '삼성')).items.length, 1);
  assert.equal(calls.length, 3, 'the failed download is fetched again');

  broker.dropUser('u1');
  fake.reply(STOCKS_ALL, { body: example(STOCKS_ALL, 'kospi'), delayMs: 20 }, { body: KOSDAQ_LIST });
  const pending = ops.searchStocks(ctx(), '삼성');
  broker.dropUser('u1');
  assert.equal((await pending).items.length, 1, 'the caller still gets its answer');
  assert.equal(calls.length, 5);
  lists(fake);
  await ops.searchStocks(ctx(), '삼성');
  assert.equal(calls.length, 7, 'the download that landed after dropUser was not cached');
});

// ── 종목 상장 정보 ─────────────────────────────────────

/** 종목 상장 정보에서 토스가 같은 뜻으로 주지 않는 값 (발행주식수는 상장주식수가 아니다) */
const PROFILE_NULLS = { state: null, auditInfo: null, listedShares: null, lastPrice: null, orderWarning: null };

test('stockProfile maps /stocks: name, market and listing date; state and listed shares are null', async () => {
  const { fake, calls, ops, ctx } = setup();
  fake.reply(STOCKS, { body: example(STOCKS, 'krxStock') });
  assert.deepEqual(await ops.stockProfile(ctx(), '005930'), {
    code: '005930', name: '삼성전자', market: '코스피', listedDate: '19750611', ...PROFILE_NULLS,
  });
  assert.deepEqual(calls, [{ group: 'STOCK', method: 'GET', path: STOCKS, query: { symbols: '005930' } }]);
});

test('stockProfile puts the halt flags nowhere, reads KOSDAQ, and an unknown market or a null listing date is null', async () => {
  const { fake, ops, ctx } = setup();
  const row = {
    ...example(STOCKS, 'krxStock').result[0], symbol: '123456', name: '어떤종목', market: 'KOSDAQ', status: 'DELISTED',
    listDate: null, koreanMarketDetail: { liquidationTrading: true, nxtSupported: true, krxTradingSuspended: true, nxtTradingSuspended: true },
  };
  fake.reply(STOCKS, { body: { result: [row] } }, { body: { result: [{ ...row, market: 'KR_ETC', listDate: '2001-02-03' }] } });
  assert.deepEqual(await ops.stockProfile(ctx(), '123456'), { code: '123456', name: '어떤종목', market: '코스닥', listedDate: null, ...PROFILE_NULLS });
  assert.deepEqual(await ops.stockProfile(ctx(), '123456'), { code: '123456', name: '어떤종목', market: null, listedDate: '20010203', ...PROFILE_NULLS });
});

test('stockProfile answers 400 for an empty answer, and a US stock with its market and currency "USD"', async () => {
  const { fake, ops, ctx } = setup();
  fake.reply(STOCKS, { body: { result: [] } }, { body: example(STOCKS, 'usStock') });
  await assert.rejects(ops.stockProfile(ctx(), '999999'), (e: unknown) => e instanceof InputError && e.message.includes('999999'));
  assert.deepEqual(await ops.stockProfile(ctx(), 'AAPL'), {
    code: 'AAPL', name: '애플', market: 'NASDAQ', listedDate: '19801212', ...PROFILE_NULLS, currency: 'USD',
  });
});

// ── 호가 ─────────────────────────────────────────────

test('orderbook maps the levels (asks cheapest first, bids dearest first) and the KST time; totals are null', async () => {
  const { fake, calls, ops, ctx } = setup();
  fake.reply(ORDERBOOK, { body: example(ORDERBOOK, 'krStock') });
  assert.deepEqual(await ops.orderbook(ctx(), '005930'), {
    code: '005930', time: '093000',
    asks: [{ price: 72100, qty: 8500 }, { price: 72200, qty: 3400 }, { price: 72300, qty: 1200 }],
    bids: [{ price: 72000, qty: 5200 }, { price: 71900, qty: 4100 }, { price: 71800, qty: 2700 }],
    totalAskQty: null, totalBidQty: null,
  });
  assert.deepEqual(calls, [{ group: 'MARKET_DATA', method: 'GET', path: ORDERBOOK, query: { symbol: '005930' } }]);
});

test('orderbook drops levels without a price, keeps 10 per side, and a null time stays null', async () => {
  const { fake, ops, ctx } = setup();
  const asks = Array.from({ length: 12 }, (_, i) => ({ price: String(72_300 - i * 100), volume: String(i) }));
  fake.reply(ORDERBOOK, { body: { result: { timestamp: null, currency: 'KRW', asks: [...asks, { price: '0', volume: '9' }, { price: 'x', volume: '9' }], bids: [{ price: '72000', volume: 'x' }] } } });
  const r = await ops.orderbook(ctx(), '005930');
  assert.equal(r.time, null);
  assert.deepEqual(r.asks.map((l) => l.price), [71200, 71300, 71400, 71500, 71600, 71700, 71800, 71900, 72000, 72100]);
  assert.deepEqual(r.bids, [{ price: 72000, qty: null }]);
});

test('orderbook answers a US stock with decimal prices, the Korean time and currency "USD"; another currency is a 400', async () => {
  const { fake, ops, ctx } = setup();
  fake.reply(ORDERBOOK, { body: example(ORDERBOOK, 'usStock') });
  assert.deepEqual(await ops.orderbook(ctx(), 'AAPL'), {
    code: 'AAPL', time: '223000',
    asks: [{ price: 185.7, qty: 410 }, { price: 185.75, qty: 250 }],
    bids: [{ price: 185.65, qty: 180 }, { price: 185.6, qty: 320 }],
    totalAskQty: null, totalBidQty: null, currency: 'USD',
  });
  const other = example(ORDERBOOK, 'usStock');
  other.result.currency = 'JPY';
  fake.reply(ORDERBOOK, { body: other });
  await assert.rejects(ops.orderbook(ctx(), 'AAPL'), (e: unknown) => e instanceof InputError && e.message.includes('JPY'));
});

// ── 차트 ─────────────────────────────────────────────

const day = (count: number, date: string | null): ChartQuery => ({ period: 'day', unit: null, count, date });
const minute = (count: number, date: string | null = null): ChartQuery => ({ period: 'minute', unit: 1, count, date });

const dailyCandle = (date: string, close: string) => ({
  timestamp: `${date}T00:00:00+09:00`, openPrice: close, highPrice: close, lowPrice: close, closePrice: close, volume: '100', currency: 'KRW',
});

test('stockChart day pages with before / nextBefore, drops the repeated seam candle, and maps rows like Kiwoom', async () => {
  const { fake, calls, ops, ctx } = setup();
  fake.reply(CANDLES, { body: example(CANDLES, 'dailyCandles') });
  fake.reply(CANDLES, { body: { result: { candles: [dailyCandle('2026-03-24', '71600'), dailyCandle('2026-03-23', '71000')], nextBefore: '2026-03-23T00:00:00+09:00' } } });
  const r = await ops.stockChart(ctx(), '005930', day(3, '20260325'));
  assert.deepEqual(calls, [
    { group: 'MARKET_DATA_CHART', method: 'GET', path: CANDLES, query: { symbol: '005930', interval: '1d', count: '3', before: '2026-03-25T23:59:59+09:00' } },
    { group: 'MARKET_DATA_CHART', method: 'GET', path: CANDLES, query: { symbol: '005930', interval: '1d', count: '2', before: '2026-03-24T00:00:00+09:00' } },
  ]);
  assert.ok(fake.urls[0].includes('before=2026-03-25T23%3A59%3A59%2B09%3A00'), fake.urls[0]);
  assert.deepEqual(r, {
    code: '005930', period: 'day', unit: null, truncated: false,
    rows: [
      { date: '20260325', open: 71600, high: 72300, low: 71500, close: 72000, volume: 3521000, amount: null },
      { date: '20260324', open: 71200, high: 71800, low: 71000, close: 71600, volume: 2984000, amount: null },
      { date: '20260323', open: 71000, high: 71000, low: 71000, close: 71000, volume: 100, amount: null },
    ],
  });
});

test('stockChart minute asks 1m candles without before when there is no date, and gives the bar start in KST', async () => {
  const { fake, calls, ops, ctx } = setup();
  fake.reply(CANDLES, { body: example(CANDLES, 'minuteCandles') });
  const r = await ops.stockChart(ctx(), '005930', minute(2));
  assert.deepEqual(calls, [{ group: 'MARKET_DATA_CHART', method: 'GET', path: CANDLES, query: { symbol: '005930', interval: '1m', count: '2' } }]);
  // 토스 종목 1분봉의 timestamp 는 봉 끝 ([timestamp - 1분, timestamp)): 09:32 봉 = 09:31 에 시작
  assert.deepEqual(r, {
    code: '005930', period: 'minute', unit: 1, truncated: false,
    rows: [
      { time: '20260325093100', open: 72000, high: 72100, low: 71950, close: 72050, volume: 15200 },
      { time: '20260325093000', open: 71950, high: 72050, low: 71900, close: 72000, volume: 18400 },
    ],
  });
});

test('stockChart minute pages with Toss\'s own before / nextBefore; only the public time moves to the bar start', async () => {
  const { fake, calls, ops, ctx } = setup();
  const bar = (end: string, close: string) => ({ timestamp: `2026-03-25T${end}:00+09:00`, openPrice: close, highPrice: close, lowPrice: close, closePrice: close, volume: '10', currency: 'KRW' });
  fake.reply(CANDLES, { body: example(CANDLES, 'minuteCandles') });
  fake.reply(CANDLES, { body: { result: { candles: [bar('09:31', '72000'), bar('09:30', '71900')], nextBefore: '2026-03-25T09:30:00+09:00' } } });
  const r = await ops.stockChart(ctx(), '005930', minute(3));
  assert.deepEqual(calls.map((c) => c.query), [
    { symbol: '005930', interval: '1m', count: '3' },
    { symbol: '005930', interval: '1m', count: '2', before: '2026-03-25T09:31:00+09:00' },
  ]);
  assert.deepEqual(r.rows.map((x) => ('time' in x ? x.time : '')), ['20260325093100', '20260325093000', '20260325092900']);
  assert.equal(r.truncated, false);
});

test('a stock minute bar ending at midnight starts on the day before', async () => {
  const { fake, ops, ctx } = setup();
  fake.reply(CANDLES, { body: { result: { candles: [{ ...dailyCandle('2026-03-26', '1'), timestamp: '2026-03-26T00:00:00+09:00' }], nextBefore: null } } });
  const r = await ops.stockChart(ctx(), '005930', minute(1));
  assert.deepEqual(r.rows.map((x) => ('time' in x ? x.time : '')), ['20260325235900']);
});

test('stockChart minute with a date asks before the end of that day', async () => {
  const { fake, calls, ops, ctx } = setup();
  fake.reply(CANDLES, { body: example(CANDLES, 'minuteCandles') });
  await ops.stockChart(ctx(), '005930', minute(1, '20260325'));
  assert.equal(calls[0].query.before, '2026-03-25T23:59:59+09:00');
});

test('stockChart stops when nextBefore is null (not truncated)', async () => {
  const { fake, calls, ops, ctx } = setup();
  fake.reply(CANDLES, { body: example(CANDLES, 'lastPage') });
  const r = await ops.stockChart(ctx(), '005930', day(60, '20260325'));
  assert.equal(calls.length, 1);
  assert.deepEqual(r.rows, [{ date: '20260320', open: 70800, high: 71200, low: 70500, close: 71000, volume: 2112000, amount: null }]);
  assert.equal(r.truncated, false);
});

test('stockChart makes at most 4 calls and then says truncated', async () => {
  const { fake, calls, ops, ctx } = setup();
  for (const d of ['2026-03-25', '2026-03-24', '2026-03-23', '2026-03-20', '2026-03-19']) {
    fake.reply(CANDLES, { body: { result: { candles: [dailyCandle(d, '70000')], nextBefore: `${d}T00:00:00+09:00` } } });
  }
  const r = await ops.stockChart(ctx(), '005930', day(500, '20260325'));
  assert.equal(calls.length, 4);
  assert.deepEqual(calls.map((c) => c.query.count), ['200', '200', '200', '200']);
  assert.deepEqual(r.rows.map((x) => ('date' in x ? x.date : '')), ['20260325', '20260324', '20260323', '20260320']);
  assert.equal(r.truncated, true);
});

test('stockChart stops when nextBefore does not move (the same page would come again)', async () => {
  const { fake, calls, ops, ctx } = setup();
  fake.reply(CANDLES, { body: example(CANDLES, 'dailyCandles') }, { body: example(CANDLES, 'dailyCandles') });
  const r = await ops.stockChart(ctx(), '005930', day(10, '20260325'));
  assert.equal(calls.length, 2);
  assert.equal(r.rows.length, 2);
  assert.equal(r.truncated, true);
});

test('stockChart answers US candles in dollars: the day is the date written in the candle, minutes are Korean time, currency "USD"', async () => {
  const { fake, ops, ctx } = setup();
  fake.reply(CANDLES, { body: US_CANDLES });
  const daily = await ops.stockChart(ctx(), 'AAPL', day(2, null));
  assert.deepEqual(daily, {
    code: 'AAPL', period: 'day', unit: null, truncated: false, currency: 'USD',
    rows: [
      { date: '20260325', open: 184.9, high: 186.2, low: 184.1, close: 185.7, volume: 51200300, amount: null },
      { date: '20260324', open: 184.9, high: 186.2, low: 184.1, close: 184.2, volume: 51200300, amount: null },
    ],
  });
  // 1분봉의 timestamp 는 봉 끝 시각: 22:31 KST 에 끝난 봉은 22:30 에 시작
  fake.reply(CANDLES, { body: { result: { candles: [{ ...usDaily('2026-03-25', '185.70'), timestamp: '2026-03-25T22:31:00+09:00' }], nextBefore: null } } });
  const minute = await ops.stockChart(ctx(), 'AAPL', { period: 'minute', unit: 1, count: 1, date: null });
  assert.equal(minute.currency, 'USD');
  assert.equal((minute.rows[0] as { time: string }).time, '20260325223000');
});

test('stockChart refuses a currency it does not handle and candles of two currencies, and an unreadable timestamp is an unreadable answer', async () => {
  const { fake, ops, ctx } = setup();
  fake.reply(CANDLES, { body: { result: { candles: [{ ...dailyCandle('2026-03-25', '185.7'), currency: 'JPY' }], nextBefore: null } } });
  await assert.rejects(ops.stockChart(ctx(), 'AAPL', day(1, '20260325')), (e: unknown) => e instanceof InputError && e.message.includes('JPY'));
  fake.reply(CANDLES, { body: { result: { candles: [usDaily('2026-03-25', '185.70'), dailyCandle('2026-03-24', '72000')], nextBefore: null } } });
  await assert.rejects(ops.stockChart(ctx(), 'AAPL', day(2, null)), (e: unknown) => e instanceof TossError && e.message === '토스 응답을 읽지 못했습니다 (HTTP 200)');
  fake.reply(CANDLES, { body: { result: { candles: [{ ...dailyCandle('2026-03-25', '1'), timestamp: 'yesterday' }], nextBefore: null } } });
  await assert.rejects(ops.stockChart(ctx(), '005930', day(1, '20260325')), (e: unknown) => e instanceof TossError && e.message === '토스 응답을 읽지 못했습니다 (HTTP 200)');
});

// ── 지수 ─────────────────────────────────────────────

/** 지수 시세에서 토스가 주지 않는 값 */
const INDEX_NULLS = { volume: null, amount: null, rising: null, unchanged: null, falling: null, upperLimit: null, lowerLimit: null };
const KOSPI_CANDLES = '/api/v1/market-indicators/KOSPI/candles';
const KOSDAQ_CANDLES = '/api/v1/market-indicators/KOSDAQ/candles';

const indicatorCandle = (date: string, close: string) => ({
  timestamp: `${date}T09:00:00+09:00`, openPrice: close, highPrice: close, lowPrice: close, closePrice: close, volume: '1000',
});

test('indexInfo maps 001 to KOSPI: the current value, then the two latest daily candles for the change and today\'s candle', async () => {
  const { fake, calls, ops, ctx } = setup(kst('2026-06-11T10:00:00'));
  fake.reply(INDICATOR_PRICES, { body: example(INDICATOR_PRICES, 'indices') });
  fake.reply(KOSPI_CANDLES, { body: example(INDICATOR_CANDLES, 'dailyCandles') });
  // 전일 종가 2798.1 (06-10 봉), 2812.45 - 2798.1 = 14.35 (부동소수 오차 없이), 14.35 / 2798.1 = 0.5128… %
  assert.deepEqual(await ops.indexInfo(ctx(), '001'), {
    code: '001', name: '코스피', price: 2812.45, change: 14.35, changeRate: 0.51, open: 2798.32, high: 2820.15, low: 2790.1, ...INDEX_NULLS,
  });
  assert.deepEqual(calls, [
    { group: 'MARKET_INDICATOR', method: 'GET', path: INDICATOR_PRICES, query: { symbols: 'KOSPI' } },
    { group: 'MARKET_INDICATOR_CHART', method: 'GET', path: KOSPI_CANDLES, query: { interval: '1d', count: '2' } },
  ]);
});

test('indexInfo maps 101 to KOSDAQ and leaves open, high and low null when the newest candle is not today (KST)', async () => {
  const { fake, calls, ops, ctx } = setup(kst('2026-06-12T08:00:00'));
  fake.reply(INDICATOR_PRICES, { body: example(INDICATOR_PRICES, 'indices') });
  fake.reply(KOSDAQ_CANDLES, { body: { result: { candles: [indicatorCandle('2026-06-11', '845.32'), indicatorCandle('2026-06-10', '840.5')], nextBefore: '2026-06-10T09:00:00+09:00' } } });
  // 845.32 - 840.5 = 4.82, 4.82 / 840.5 = 0.5734… %
  assert.deepEqual(await ops.indexInfo(ctx(), ' 101 '), {
    code: '101', name: '코스닥', price: 845.32, change: 4.82, changeRate: 0.57, open: null, high: null, low: null, ...INDEX_NULLS,
  });
  assert.deepEqual(calls.map((c) => [c.group, c.path, c.query]), [
    ['MARKET_INDICATOR', INDICATOR_PRICES, { symbols: 'KOSDAQ' }],
    ['MARKET_INDICATOR_CHART', KOSDAQ_CANDLES, { interval: '1d', count: '2' }],
  ]);
});

/** KOSPI 현재가 한 줄 (시각·값만 바꿔서) */
const kospiPrice = (timestamp: unknown, lastPrice: string) => ({ result: [{ symbol: 'KOSPI', timestamp, lastPrice }] });

test('indexInfo with one candle of the price\'s own day has no previous close', async () => {
  const { fake, ops, ctx } = setup(kst('2026-06-05T15:00:00'));
  fake.reply(INDICATOR_PRICES, { body: kospiPrice('2026-06-05T14:50:00+09:00', '2768.9') });
  fake.reply(KOSPI_CANDLES, { body: example(INDICATOR_CANDLES, 'lastPage') });
  assert.deepEqual(await ops.indexInfo(ctx(), '001'), {
    code: '001', name: '코스피', price: 2768.9, change: null, changeRate: null, open: 2750.4, high: 2772.3, low: 2748.15, ...INDEX_NULLS,
  });
});

test('indexInfo with a price stamped on a later day than the newest candle takes that candle\'s close as the previous close', async () => {
  const { fake, ops, ctx } = setup(kst('2026-06-12T08:10:00'));
  fake.reply(INDICATOR_PRICES, { body: kospiPrice('2026-06-12T08:10:00+09:00', '2820.00') });
  fake.reply(KOSPI_CANDLES, { body: example(INDICATOR_CANDLES, 'dailyCandles') });
  // 2820.00 - 2812.45 = 7.55, 7.55 / 2812.45 = 0.2684… %
  assert.deepEqual(await ops.indexInfo(ctx(), '001'), {
    code: '001', name: '코스피', price: 2820, change: 7.55, changeRate: 0.27, open: null, high: null, low: null, ...INDEX_NULLS,
  });
});

test('indexInfo without a readable price time gives no change, and keeps today\'s candle', async () => {
  for (const timestamp of [null, 'soon']) {
    const { fake, ops, ctx } = setup(kst('2026-06-11T10:00:00'));
    fake.reply(INDICATOR_PRICES, { body: kospiPrice(timestamp, '2812.45') });
    fake.reply(KOSPI_CANDLES, { body: example(INDICATOR_CANDLES, 'dailyCandles') });
    assert.deepEqual(await ops.indexInfo(ctx(), '001'), {
      code: '001', name: '코스피', price: 2812.45, change: null, changeRate: null, open: 2798.32, high: 2820.15, low: 2790.1, ...INDEX_NULLS,
    }, String(timestamp));
  }
});

test('indexInfo answers without the index row: the message names the index, not a stock code', async () => {
  const { fake, ops, ctx } = setup();
  fake.reply(INDICATOR_PRICES, { body: { result: [] } });
  await assert.rejects(ops.indexInfo(ctx(), '001'), (e: unknown) => {
    assert.ok(e instanceof InputError);
    assert.ok(e.message.includes('코스피') && !e.message.includes('종목코드'), e.message);
    return true;
  });
});

test('indexInfo fails as a whole with the Toss error when the candle call fails after the price call', async () => {
  const { fake, calls, ops, ctx } = setup();
  fake.reply(INDICATOR_PRICES, { body: example(INDICATOR_PRICES, 'indices') });
  fake.reply(KOSPI_CANDLES, { status: 500, body: sharedExample('InternalErrorMarketIndicators') });
  await assert.rejects(ops.indexInfo(ctx(), '001'), (e: unknown) => e instanceof TossError && e.status === 500);
  assert.deepEqual(calls.map((c) => c.path), [INDICATOR_PRICES, KOSPI_CANDLES]);
});

test('any other index code is a 400 naming 001 and 101, with no call', async () => {
  const { calls, ops, ctx } = setup();
  for (const code of ['002', 'KOSPI', 'KR_BOND_10Y', '../stocks', '']) {
    await assert.rejects(async () => ops.indexInfo(ctx(), code), (e: unknown) => e instanceof InputError && e.message.includes('001') && e.message.includes('101'), code);
    await assert.rejects(async () => ops.indexChart(ctx(), code, day(1, '20260611')), InputError, code);
  }
  assert.deepEqual(calls, []);
});

test('indexChart day asks the KOSPI candles with before and maps the points; volume and amount are null', async () => {
  const { fake, calls, ops, ctx } = setup();
  fake.reply('/api/v1/market-indicators/KOSPI/candles', { body: example(INDICATOR_CANDLES, 'dailyCandles') });
  const r = await ops.indexChart(ctx(), '001', day(2, '20260611'));
  assert.deepEqual(calls, [
    { group: 'MARKET_INDICATOR_CHART', method: 'GET', path: '/api/v1/market-indicators/KOSPI/candles', query: { interval: '1d', count: '2', before: '2026-06-11T23:59:59+09:00' } },
  ]);
  assert.deepEqual(r, {
    code: '001', name: '코스피', period: 'day', unit: null, truncated: false,
    rows: [
      { date: '20260611', open: 2798.32, high: 2820.15, low: 2790.1, close: 2812.45, volume: null, amount: null },
      { date: '20260610', open: 2785.6, high: 2801.22, low: 2779.85, close: 2798.1, volume: null, amount: null },
    ],
  });
});

test('indexChart minute asks the KOSDAQ 1m candles and passes the bar start through as the KST time', async () => {
  const { fake, calls, ops, ctx } = setup();
  const candle = { timestamp: '2026-06-11T09:01:00+09:00', openPrice: '845.1', highPrice: '845.9', lowPrice: '844.8', closePrice: '845.32', volume: '1200000' };
  fake.reply('/api/v1/market-indicators/KOSDAQ/candles', { body: { result: { candles: [candle], nextBefore: null } } });
  const r = await ops.indexChart(ctx(), '101', minute(5));
  assert.deepEqual(calls[0], { group: 'MARKET_INDICATOR_CHART', method: 'GET', path: '/api/v1/market-indicators/KOSDAQ/candles', query: { interval: '1m', count: '5' } });
  assert.deepEqual(r, {
    code: '101', name: '코스닥', period: 'minute', unit: 1, truncated: false,
    rows: [{ time: '20260611090100', open: 845.1, high: 845.9, low: 844.8, close: 845.32, volume: null }],
  });
});

// ── createApp 로 ─────────────────────────────────────

/** 토스 사용자(정보·조건검색 권한)와 앱. 키 증명과 계좌 목록은 기본 답으로 */
function appSetup() {
  const dir = mkdtempSync(join(tmpdir(), 'kgw-toss-market-'));
  const store = new Store(join(dir, 'users.json'));
  const fake = new FakeToss();
  const fetch = async (input: string | URL | Request): Promise<Response> => {
    const path = new URL(String(input)).pathname;
    if (path === '/api/v1/accounts') return Response.json({ result: [{ accountNo: '111-11-111111', accountSeq: 1, accountType: 'BROKERAGE' }] });
    return fake.fetch(input);
  };
  const toss = tossBroker({ client: new TossClient({ rest: REST, fetch, gapsMs: NO_GAPS }), now: () => kst('2026-03-25T10:00:00') });
  const app = createApp({
    store, brokers: { toss }, orderLog: new OrderLog(join(dir, 'orders.jsonl')),
    admin: { verify: async () => null }, site: { publicOrigin: 'https://gw.test', serverIp: '127.0.0.1' },
  });
  const user = store.createUser({ name: '토스사용자', mode: 'real', permissions: ['info', 'condition'], broker: 'toss' });
  const { token } = store.redeemInvite(store.createInvite(user.id))!;
  store.updateUser(user.id, { consent: tossConsent() });
  const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64url');
  const key = [token, b64(CREDS.clientId), b64(CREDS.clientSecret)].join('.');
  const get = async (path: string) => {
    const r = await app.request(path, { headers: { authorization: `Bearer ${key}` } });
    return { status: r.status, body: (await r.json()) as any };
  };
  return { fake, get };
}

test('a Toss user gets 400 NOT_SUPPORTED with allowed for chart periods and units Toss lacks, and 501 for conditions', async () => {
  const { fake, get } = appSetup();
  assert.deepEqual(await get('/api/stocks/005930/chart?period=week'), {
    status: 400,
    body: { error: '토스증권의 차트에서는 minute:1, day 만 됩니다.', code: 'NOT_SUPPORTED', broker: 'toss', feature: 'chart', allowed: ['minute:1', 'day'] },
  });
  assert.equal((await get('/api/stocks/005930/chart?period=minute&unit=5')).body.code, 'NOT_SUPPORTED');
  assert.deepEqual((await get('/api/index/001/chart?period=minute&unit=3')).body.allowed, ['minute:1', 'day']);
  assert.deepEqual(await get('/api/conditions'), {
    status: 501,
    body: { error: '토스증권에는 조건검색 기능이 없습니다.', code: 'NOT_SUPPORTED', broker: 'toss', feature: 'conditions' },
  });
  assert.deepEqual(fake.urls, [], 'nothing was asked of Toss');
});

test('a Toss user gets results for the seven market-data operations through the app', async () => {
  const { fake, get } = appSetup();
  fake.reply(PRICES, { body: example(PRICES, 'krStock') });
  fake.reply(CANDLES, { body: example(CANDLES, 'dailyCandles') }, { body: example(CANDLES, 'minuteCandles') });
  fake.reply(STOCKS_ALL, { body: example(STOCKS_ALL, 'kospi') }, { body: KOSDAQ_LIST });
  fake.reply(STOCKS, { body: example(STOCKS, 'krxStock') }, { body: example(STOCKS, 'krxStock') });
  fake.reply(ORDERBOOK, { body: example(ORDERBOOK, 'krStock') });
  fake.reply(INDICATOR_PRICES, { body: example(INDICATOR_PRICES, 'indices') });
  fake.reply(KOSPI_CANDLES, { body: example(INDICATOR_CANDLES, 'dailyCandles') }, { body: example(INDICATOR_CANDLES, 'dailyCandles') });

  const info = await get('/api/stocks/005930');
  assert.equal(info.status, 200);
  assert.deepEqual(info.body, {
    code: '005930', name: '삼성전자', price: 72000, change: 400, changeRate: 0.56, volume: 3521000, open: 71600, high: 72300, low: 71500, ...STOCK_INFO_NULLS,
  });
  assert.deepEqual(await get('/api/stocks/search?q=%EC%82%BC%EC%84%B1'), {
    status: 200, body: { query: '삼성', items: [{ code: '005930', name: '삼성전자', market: '코스피' }], truncated: false },
  });
  assert.deepEqual(await get('/api/stocks/005930/profile'), {
    status: 200, body: { code: '005930', name: '삼성전자', market: '코스피', listedDate: '19750611', ...PROFILE_NULLS },
  });
  const chart = await get('/api/stocks/005930/chart?period=minute&count=2');
  assert.equal(chart.status, 200);
  assert.deepEqual(chart.body.rows.map((r: { time: string }) => r.time), ['20260325093100', '20260325093000']);
  const book = await get('/api/stocks/005930/orderbook');
  assert.equal(book.status, 200);
  assert.deepEqual(book.body.asks[0], { price: 72100, qty: 8500 });
  // 앱의 토스 브로커는 2026-03-25 이라 06-11 봉은 오늘이 아니다: 시가·고가·저가 null
  assert.deepEqual(await get('/api/index/001'), {
    status: 200, body: { code: '001', name: '코스피', price: 2812.45, change: 14.35, changeRate: 0.51, open: null, high: null, low: null, ...INDEX_NULLS },
  });
  const indexChart = await get('/api/index/001/chart?period=day&count=2&date=20260611');
  assert.equal(indexChart.status, 200);
  assert.deepEqual(indexChart.body.rows.map((r: { date: string }) => r.date), ['20260611', '20260610']);
  assert.deepEqual(await get('/api/index/002'), { status: 400, body: { error: '업종 지수 코드는 001(코스피) 또는 101(코스닥) 입니다.' } });
});

test('a Toss refusal during a market-data call reaches the client as 422 with the Toss message', async () => {
  const { fake, get } = appSetup();
  fake.reply(PRICES, { status: 404, body: sharedExample('NotFound') });
  fake.reply(STOCKS, { body: { result: [] } });
  assert.deepEqual(await get('/api/stocks/005930'), {
    status: 422, body: { error: '토스 오류: 종목을 찾을 수 없습니다.', brokerCode: 'stock-not-found' },
  });
});
