/**
 * 토스 계좌·주문 조회 (src/brokers/toss/account.ts): 잔고, 주문가능금액, 미체결·체결 목록, 지난 날짜 체결, 주문 상태.
 * 가짜 fetch 는 토스 명세(test/fixtures/toss-spec.json)의 예시로 답한다. 키는 지어낸 값이다.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OrderLog } from '../src/audit.ts';
import { createApp } from '../src/app.ts';
import { parseOrderId, refineRemaining, statusOf } from '../src/brokers/toss/account.ts';
import { TOSS_GAPS_MS, TossClient, TossError, type TossGroup, type TossRequest } from '../src/brokers/toss/client.ts';
import { tossBroker, type TossCreds } from '../src/brokers/toss/index.ts';
import type { Ops } from '../src/brokers/ops.ts';
import { InputError } from '../src/input.ts';
import { Store, type Permission, type User } from '../src/store.ts';
import { tossConsent } from './helpers.ts';
import { resolveRef, tossSpec } from './toss-spec-helper.ts';

const REST = 'https://toss.test';
const NO_GAPS = Object.fromEntries(Object.keys(TOSS_GAPS_MS).map((g) => [g, 0])) as Record<TossGroup, number>;
const CREDS: TossCreds = { clientId: 'made-up-client', clientSecret: 'made-up-secret', accountSeq: null };
const ONE_ACCOUNT = [{ accountNo: '111-11-111111', accountSeq: 1, accountType: 'BROKERAGE' }];

/** 한국 시각 "2026-03-28T16:00:00" → ms */
const kst = (local: string) => Date.parse(`${local}+09:00`);

const HOLDINGS = '/api/v1/holdings';
const BUYING_POWER = '/api/v1/buying-power';
const SELLABLE = '/api/v1/sellable-quantity';
const ORDERS = '/api/v1/orders';
const ORDER = '/api/v1/orders/{orderId}';
/** 가짜 토스의 줄 이름: 주문 목록 status=OPEN / status=CLOSED */
const OPEN_ORDERS = `${ORDERS}?status=OPEN`;
const CLOSED_ORDERS = `${ORDERS}?status=CLOSED`;

/** 명세의 GET 응답 예시 하나 (본문 그대로) */
function example(path: string, name: string, status = '200'): any {
  return structuredClone(tossSpec.doc.paths[path].get.responses[status].content['application/json'].examples[name].value);
}

/** 명세의 공통 응답(#/components/responses/...)의 예시 본문 */
function sharedExample(name: string): any {
  return structuredClone((resolveRef(`#/components/responses/${name}`) as any).content['application/json'].example);
}

type Reply = { status?: number; body: unknown };

/** 토스에 간 요청 하나: 경로, 질의, 계좌 헤더 */
interface Sent {
  path: string;
  query: Record<string, string>;
  account: string | null;
}

/**
 * 가짜 토스. 토큰과 계좌 목록은 늘 주고, 그 밖에는 경로마다 줄 세운 답을 하나씩 준다 (없으면 418).
 * 주문 목록은 "경로?status=OPEN|CLOSED" 로 따로 줄 세울 수 있다 (그 줄이 비었으면 경로의 줄)
 */
class FakeToss {
  sent: Sent[] = [];
  accounts: unknown[] = ONE_ACCOUNT;
  private readonly queues = new Map<string, Reply[]>();

  reply(path: string, ...replies: Reply[]): void {
    this.queues.set(path, [...(this.queues.get(path) ?? []), ...replies]);
  }

  fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    if (url.pathname === '/oauth2/token') return Response.json({ access_token: 'tok-made-up', token_type: 'Bearer', expires_in: 86_400 });
    if (url.pathname === '/api/v1/accounts') return Response.json({ result: this.accounts });
    this.sent.push({ path: url.pathname, query: Object.fromEntries(url.searchParams), account: new Headers(init?.headers).get('x-tossinvest-account') });
    const status = url.searchParams.get('status');
    const keyed = status === null ? undefined : this.queues.get(`${url.pathname}?status=${status}`);
    const r = (keyed && keyed.length > 0 ? keyed : this.queues.get(url.pathname))?.shift();
    if (!r) return Response.json({ error: { requestId: 'r', code: 'no-reply', message: `준비된 답 없음 ${url.pathname}` } }, { status: 418 });
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200, headers: { 'content-type': 'application/json' } });
  };
}

/** 계좌 조회 함수가 client.call 에 넘긴 그룹·경로·계좌 표시 (계좌 목록 조회는 빼고) */
interface Called {
  group: TossGroup;
  path: string;
  account: boolean;
}

type AccountOps = Required<Pick<Ops<TossCreds>, 'balance' | 'available' | 'openOrders' | 'filledOrders' | 'fillsOn' | 'orderStatus'>>;

function setup(nowMs = kst('2026-03-28T16:00:00')) {
  const fake = new FakeToss();
  const client = new TossClient({ rest: REST, fetch: fake.fetch, gapsMs: NO_GAPS });
  const calls: Called[] = [];
  const call = client.call.bind(client);
  client.call = (async (userId: string, creds: TossCreds, group: TossGroup, req: TossRequest) => {
    if (req.path !== '/api/v1/accounts') calls.push({ group, path: req.path, account: req.account === true });
    return call(userId, creds, group, req);
  }) as TossClient['call'];
  const clock = { now: nowMs };
  const broker = tossBroker({ client, now: () => clock.now });
  const ops = broker.ops as AccountOps;
  const ctx = () => ({ user: { id: 'u1', mode: 'real' } as unknown as User, creds: CREDS });
  return { fake, client, calls, clock, ops, ctx };
}

/** 주문 목록 요청만 (status=OPEN|CLOSED 와 질의) */
const listQueries = (fake: FakeToss, status?: string) => fake.sent.filter((s) => s.path === ORDERS && (status === undefined || s.query.status === status)).map((s) => s.query);

/** Toss 주문 하나 (국내 지정가 매수 대기). over 로 칸을 바꾸고, execution 은 따로 바꾼다 */
function order(over: Record<string, unknown> = {}, execution: Record<string, unknown> = {}) {
  return {
    orderId: 'ord-made-up-1', symbol: '005930', side: 'BUY', orderType: 'LIMIT', timeInForce: 'DAY', status: 'PENDING',
    price: '70000', quantity: '10', orderAmount: null, currency: 'KRW', orderedAt: '2026-03-28T09:30:00+09:00', canceledAt: null,
    ...over,
    execution: {
      filledQuantity: '0', averageFilledPrice: null, filledAmount: null, commission: null, tax: null, filledAt: null, settlementDate: null,
      ...execution,
    },
  };
}

const page = (orders: unknown[], nextCursor: string | null = null, hasNext = nextCursor !== null) => ({ result: { orders, nextCursor, hasNext } });

/** 명세 예시의 달러 줄을 이 서버가 다루지 않는 통화로 바꾼다 (다루지 않는 통화는 뺀다는 것을 볼 때) */
function inYen<T>(body: T): T {
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>;
      if (o.currency === 'USD') Object.assign(o, { currency: 'JPY' }, o.marketCountry === 'US' ? { marketCountry: 'JP' } : {});
      Object.values(o).forEach(walk);
    }
  };
  walk(body);
  return body;
}

// ── 잔고 ─────────────────────────────────────────────

/** 국내 종목 하나 (예시의 삼성전자): 평가는 수수료·세금 전, 손익·수익률은 공제 후 */
const SAMSUNG_HOLDING = {
  code: '005930', name: '삼성전자', qty: 100, sellableQty: null, avgPrice: 65000, price: 72000, evalAmount: 7200000, profit: 550000, profitRate: 8.46,
};

test('balance asks holdings with the account header, drops a row in a currency it does not handle, and leaves the whole-asset rate null when a foreign part exists', async () => {
  const { fake, calls, ops, ctx } = setup();
  fake.reply(HOLDINGS, { body: inYen(example(HOLDINGS, 'withHoldings')) });
  assert.deepEqual(await ops.balance(ctx()), {
    totals: { purchase: 6500000, evaluation: 7200000, profit: 550000, profitRate: null, estimatedAssets: null },
    usdTotals: { purchase: 1553, evaluation: 1785, profit: 218.43 },
    holdings: [SAMSUNG_HOLDING],
    truncated: false,
  });
  assert.deepEqual(calls, [{ group: 'ASSET', path: HOLDINGS, account: true }]);
  assert.deepEqual(fake.sent, [{ path: HOLDINGS, query: {}, account: '1' }]);
});

test('balance with Korean holdings only takes the after-cost total rate as percent', async () => {
  const { fake, ops, ctx } = setup();
  fake.reply(HOLDINGS, { body: example(HOLDINGS, 'filteredBySymbol') });
  assert.deepEqual(await ops.balance(ctx()), {
    totals: { purchase: 6500000, evaluation: 7200000, profit: 550000, profitRate: 8.46, estimatedAssets: null },
    holdings: [SAMSUNG_HOLDING],
    truncated: false,
  });
});

test('balance with no holdings gives zero totals and an empty list', async () => {
  const { fake, ops, ctx } = setup();
  fake.reply(HOLDINGS, { body: example(HOLDINGS, 'emptyHoldings') });
  assert.deepEqual(await ops.balance(ctx()), {
    totals: { purchase: 0, evaluation: 0, profit: 0, profitRate: 0, estimatedAssets: null },
    holdings: [],
    truncated: false,
  });
});

test('balance keeps only rows that are KR in won or US in dollars, and any dropped row nulls the total rate', async () => {
  const { fake, ops, ctx } = setup();
  const body = example(HOLDINGS, 'filteredBySymbol');
  const kr = body.result.items[0];
  body.result.items.push(
    { ...kr, symbol: '000001', currency: 'USD' },
    { ...kr, symbol: '000002', marketCountry: 'US' },
    { ...kr, symbol: '000003', marketCountry: 'JP', currency: 'JPY' },
    { ...kr, symbol: '000004', marketCountry: undefined },
  );
  fake.reply(HOLDINGS, { body });
  const r = await ops.balance(ctx());
  assert.deepEqual(r.holdings, [SAMSUNG_HOLDING]);
  assert.equal(r.totals.profitRate, null);
});

test('balance reads the ratio as an exact percent and an unreadable number as null', async () => {
  const { fake, ops, ctx } = setup();
  const body = example(HOLDINGS, 'filteredBySymbol');
  const kr = body.result.items[0];
  body.result.profitLoss.rateAfterCost = '0.123456';
  body.result.items = [
    { ...kr, profitLoss: { ...kr.profitLoss, rateAfterCost: '-0.05' } },
    { ...kr, symbol: '000660', quantity: 'many', lastPrice: '', profitLoss: { ...kr.profitLoss, rateAfterCost: '1e-2' } },
  ];
  fake.reply(HOLDINGS, { body });
  const r = await ops.balance(ctx());
  assert.equal(r.totals.profitRate, 12.3456);
  assert.deepEqual(r.holdings.map((h) => [h.code, h.qty, h.price, h.profitRate]), [['005930', 100, 72000, -5], ['000660', null, null, null]]);
});

test('balance with an unreadable answer is an unreadable Toss answer, and a Toss failure is thrown as it is', async () => {
  const { fake, ops, ctx } = setup();
  fake.reply(HOLDINGS, { body: { result: { items: 'none' } } }, { status: 500, body: sharedExample('InternalErrorAsset') });
  await assert.rejects(ops.balance(ctx()), (e: unknown) => e instanceof TossError && e.message === '토스 응답을 읽지 못했습니다 (HTTP 200)' && !e.refused);
  await assert.rejects(ops.balance(ctx()), (e: unknown) => e instanceof TossError && e.status === 500 && !e.refused);
});

// ── 주문가능금액 ─────────────────────────────────────────

test('available buy asks the KRW buying power and maps the cash; the fields Toss lacks are null', async () => {
  const { fake, calls, ops, ctx } = setup();
  fake.reply(BUYING_POWER, { body: example(BUYING_POWER, 'krw') });
  assert.deepEqual(await ops.available(ctx(), { code: '005930', side: 'buy', price: 70000 }), {
    code: '005930', side: 'buy', price: 70000, orderableCash: 5000000, deposit: null, d2Deposit: null, orderableQty: null, withdrawable: null,
  });
  assert.deepEqual(calls, [{ group: 'ORDER_INFO', path: BUYING_POWER, account: true }]);
  assert.deepEqual(fake.sent, [{ path: BUYING_POWER, query: { currency: 'KRW' }, account: '1' }]);
});

test('available buy refuses to read an answer that is not in won', async () => {
  const { fake, ops, ctx } = setup();
  fake.reply(BUYING_POWER, { body: example(BUYING_POWER, 'usd') });
  await assert.rejects(ops.available(ctx(), { code: '005930', side: 'buy', price: 70000 }), (e: unknown) => e instanceof TossError && e.message === '토스 응답을 읽지 못했습니다 (HTTP 200)');
});

test('available with its one value missing or garbled in a 2xx answer is unreadable, on both sides', async () => {
  const { fake, ops, ctx } = setup();
  fake.reply(BUYING_POWER, { body: { result: { currency: 'KRW' } } }, { body: { result: { currency: 'KRW', cashBuyingPower: '5,000,000' } } });
  fake.reply(SELLABLE, { body: { result: {} } }, { body: { result: { sellableQuantity: 'many' } } });
  const unreadable = (e: unknown) => e instanceof TossError && e.message === '토스 응답을 읽지 못했습니다 (HTTP 200)' && !e.refused;
  for (let i = 0; i < 2; i += 1) {
    await assert.rejects(ops.available(ctx(), { code: '005930', side: 'buy', price: 70000 }), unreadable, `buy ${i}`);
    await assert.rejects(ops.available(ctx(), { code: '005930', side: 'sell', price: 72000 }), unreadable, `sell ${i}`);
  }
});

test('available sell asks the sellable quantity of the stock and maps it to orderableQty', async () => {
  const { fake, calls, ops, ctx } = setup();
  fake.reply(SELLABLE, { body: example(SELLABLE, 'kr') });
  assert.deepEqual(await ops.available(ctx(), { code: '005930', side: 'sell', price: 72000 }), {
    code: '005930', side: 'sell', price: 72000, orderableCash: null, deposit: null, d2Deposit: null, orderableQty: 100, withdrawable: null,
  });
  assert.deepEqual(calls, [{ group: 'ORDER_INFO', path: SELLABLE, account: true }]);
  assert.deepEqual(fake.sent, [{ path: SELLABLE, query: { symbol: '005930' }, account: '1' }]);
});

test('an available refusal from Toss is thrown as a refused TossError', async () => {
  const { fake, ops, ctx } = setup();
  fake.reply(SELLABLE, { status: 400, body: example(SELLABLE, 'accountNotFound', '400') });
  await assert.rejects(ops.available(ctx(), { code: '005930', side: 'sell', price: 72000 }), (e: unknown) => e instanceof TossError && e.refused && e.code === 'account-not-found');
});

// ── 미체결 ───────────────────────────────────────────

test('openOrders asks status=OPEN once, drops an order in a currency it does not handle, and maps the row with Toss\'s own status word', async () => {
  const { fake, calls, ops, ctx } = setup();
  const body = inYen(example(ORDERS, 'pendingMixed'));
  body.result.orders.push(order(
    { orderId: 'ord-partial', symbol: '000660', side: 'SELL', status: 'PARTIAL_FILLED', price: '180000', quantity: '10', orderedAt: '2026-03-29T09:31:05+09:00' },
    { filledQuantity: '4', averageFilledPrice: '180100', filledAt: '2026-03-29T09:40:00+09:00' },
  ));
  fake.reply(ORDERS, { body });
  assert.deepEqual(await ops.openOrders(ctx()), {
    orders: [
      {
        orderNo: 'bAGzNvMOOTa5Uy0xVzYNbxDJ3Qpobwau4jDF3hyZZGWbpHm7wha8CFZc7aXVOWAl', code: '005930', name: null, side: 'buy', status: 'PENDING',
        orderQty: 10, orderPrice: 70000, filledQty: 0, filledPrice: null, remainingQty: 10, time: '093000', originalOrderNo: null,
      },
      {
        orderNo: 'ord-partial', code: '000660', name: null, side: 'sell', status: 'PARTIAL_FILLED',
        orderQty: 10, orderPrice: 180000, filledQty: 4, filledPrice: 180100, remainingQty: 6, time: '093105', originalOrderNo: null,
      },
    ],
    truncated: false,
  });
  assert.deepEqual(calls, [{ group: 'ORDER_HISTORY', path: ORDERS, account: true }]);
  assert.deepEqual(fake.sent, [{ path: ORDERS, query: { status: 'OPEN' }, account: '1' }]);
});

test('an order row with a market price, an unknown side or an unreadable time keeps those fields null', async () => {
  const { fake, ops, ctx } = setup();
  fake.reply(ORDERS, { body: page([order({ orderType: 'MARKET', price: null, side: 'SHORT', status: 7, orderedAt: 'later' })]) });
  const [row] = (await ops.openOrders(ctx())).orders;
  assert.deepEqual([row.orderPrice, row.side, row.status, row.time], [null, null, null, null]);
});

// ── 오늘 체결 ─────────────────────────────────────────

/** 예시의 체결 완료 주문 한 줄 */
const FILLED_ROW = {
  orderNo: '0d5QIHjmtksbsmM-hBRAgP-ExI8iodGm9fAR5txelPfnMM8XQ_swoJdwL5RpGWMo', code: '005930', name: null, side: 'buy', status: 'FILLED',
  orderQty: 10, orderPrice: 70000, filledQty: 10, filledPrice: 70000, remainingQty: 0, time: '093000', originalOrderNo: null,
};

/** 부분 체결 뒤 취소된 주문 (국내) */
const canceledPartial = () => order(
  { orderId: 'ord-canceled', symbol: '000660', side: 'SELL', status: 'CANCELED', price: '180000', quantity: '5', orderedAt: '2026-03-28T10:15:20+09:00', canceledAt: '2026-03-28T11:00:00+09:00' },
  { filledQuantity: '3', averageFilledPrice: '180000', filledAmount: '540000', commission: '1080', tax: '0', filledAt: '2026-03-28T10:20:00+09:00' },
);

test('filledOrders asks today\'s open orders, then today\'s closed orders (KST) following the cursor, and keeps KRW orders with a fill, newest first', async () => {
  const { fake, calls, ops, ctx } = setup(kst('2026-03-28T16:00:00'));
  const first = example(ORDERS, 'completedWithNextPage');
  const cursor = first.result.nextCursor;
  first.result.orders.push(
    order({ orderId: 'ord-unfilled', status: 'CANCELED' }),
    order({ orderId: 'ord-usd', symbol: 'AAPL', status: 'FILLED', currency: 'JPY', price: '185.5', quantity: '2' }, { filledQuantity: '2', averageFilledPrice: '185.5' }),
  );
  fake.reply(OPEN_ORDERS, { body: page([]) });
  fake.reply(CLOSED_ORDERS, { body: first }, { body: page([canceledPartial()]) });
  assert.deepEqual(await ops.filledOrders(ctx()), {
    orders: [
      {
        orderNo: 'ord-canceled', code: '000660', name: null, side: 'sell', status: 'CANCELED',
        orderQty: 5, orderPrice: 180000, filledQty: 3, filledPrice: 180000, remainingQty: 0, time: '101520', originalOrderNo: null,
      },
      FILLED_ROW,
    ],
    truncated: false,
  });
  const day = { from: '2026-03-28', to: '2026-03-28' };
  const closed = { status: 'CLOSED', ...day, limit: '100' };
  assert.deepEqual(fake.sent, [
    { path: ORDERS, query: { status: 'OPEN', ...day }, account: '1' },
    { path: ORDERS, query: closed, account: '1' },
    { path: ORDERS, query: { ...closed, cursor }, account: '1' },
  ]);
  assert.deepEqual(calls.map((c) => c.group), ['ORDER_HISTORY', 'ORDER_HISTORY', 'ORDER_HISTORY']);
});

test('filledOrders gives 0 left for a PARTIAL_FILLED order in the CLOSED list (partly filled, then ended), and null for a waiting state there', async () => {
  const { fake, ops, ctx } = setup();
  fake.reply(OPEN_ORDERS, { body: page([]) });
  fake.reply(CLOSED_ORDERS, { body: page([
    order({ status: 'PARTIAL_FILLED' }, { filledQuantity: '4', averageFilledPrice: '70000' }),
    order({ orderId: 'ord-made-up-2', status: 'PENDING' }, { filledQuantity: '4', averageFilledPrice: '70000' }),
  ]) });
  const rows = (await ops.filledOrders(ctx())).orders;
  assert.deepEqual(rows.map((row) => [row.status, row.filledQty, row.filledPrice, row.remainingQty]), [['PARTIAL_FILLED', 4, 70000, 0], ['PENDING', 4, 70000, null]]);
});

test('filledOrders adds today\'s working orders with a fill: the CLOSED row wins a duplicate, refused cancel or modify records never count, newest first', async () => {
  const { fake, ops, ctx } = setup(kst('2026-03-28T16:00:00'));
  /** 거부된 취소·정정 기록에 옮겨 적힌 체결 */
  const copiedFill = { filledQuantity: '10', averageFilledPrice: '70000', filledAt: '2026-03-28T09:31:15+09:00' };
  fake.reply(OPEN_ORDERS, { body: page([
    order(
      { orderId: 'ord-working', symbol: '000660', side: 'SELL', status: 'PARTIAL_FILLED', price: '180000', quantity: '10', orderedAt: '2026-03-28T11:00:00+09:00' },
      { filledQuantity: '4', averageFilledPrice: '180100', filledAt: '2026-03-28T11:05:00+09:00' },
    ),
    order({ orderId: 'ord-pending-cancel', status: 'PENDING_CANCEL', orderedAt: '2026-03-28T10:00:00+09:00' }, { filledQuantity: '2', averageFilledPrice: '70000' }),
    order({ orderId: 'ord-open-unfilled', orderedAt: '2026-03-28T13:00:00+09:00' }),
    order({ orderId: 'ord-open-usd', symbol: 'AAPL', currency: 'JPY', status: 'PARTIAL_FILLED', price: '185.5', orderedAt: '2026-03-28T13:00:00+09:00' }, { filledQuantity: '1', averageFilledPrice: '185.5' }),
    order({ orderId: 'ord-moved', status: 'PARTIAL_FILLED', orderedAt: '2026-03-28T09:45:00+09:00' }, { filledQuantity: '5', averageFilledPrice: '70000' }),
    order({ orderId: 'ord-open-refused', status: 'CANCEL_REJECTED', orderedAt: '2026-03-28T13:00:00+09:00' }, copiedFill),
  ]) });
  fake.reply(CLOSED_ORDERS, { body: page([
    // 두 번 부르는 사이에 끝난 주문: CLOSED 줄을 남긴다
    order({ orderId: 'ord-moved', status: 'PARTIAL_FILLED', orderedAt: '2026-03-28T09:45:00+09:00' }, { filledQuantity: '6', averageFilledPrice: '70000' }),
    order({ orderId: 'ord-cancel-rejected', status: 'CANCEL_REJECTED', orderedAt: '2026-03-28T12:00:00+09:00' }, copiedFill),
    // 세지 않는 기록은 같은 주문번호의 OPEN 줄을 가리지 않는다
    order({ orderId: 'ord-working', status: 'REPLACE_REJECTED', orderedAt: '2026-03-28T12:30:00+09:00' }, copiedFill),
    order({ orderId: 'ord-filled', status: 'FILLED' }, copiedFill),
  ]) });
  const r = await ops.filledOrders(ctx());
  assert.deepEqual(r.orders.map((o) => [o.orderNo, o.status, o.filledQty, o.remainingQty, o.time]), [
    ['ord-working', 'PARTIAL_FILLED', 4, 6, '110000'],
    ['ord-pending-cancel', 'PENDING_CANCEL', 2, 8, '100000'],
    ['ord-moved', 'PARTIAL_FILLED', 6, 0, '094500'],
    ['ord-filled', 'FILLED', 10, 0, '093000'],
  ]);
  assert.equal(r.truncated, false);
  assert.deepEqual(listQueries(fake), [
    { status: 'OPEN', from: '2026-03-28', to: '2026-03-28' },
    { status: 'CLOSED', from: '2026-03-28', to: '2026-03-28', limit: '100' },
  ]);
});

test('"today" is the Korean date whatever the server\'s time zone', async () => {
  const saved = process.env.TZ;
  process.env.TZ = 'America/Los_Angeles';
  try {
    for (const [utc, day] of [['2026-03-28T15:30:00Z', '2026-03-29'], ['2026-03-28T14:59:59Z', '2026-03-28']]) {
      const { fake, ops, ctx } = setup(Date.parse(utc));
      fake.reply(OPEN_ORDERS, { body: page([]) });
      fake.reply(CLOSED_ORDERS, { body: page([]) });
      await ops.filledOrders(ctx());
      const [open, closed] = [listQueries(fake, 'OPEN')[0], listQueries(fake, 'CLOSED')[0]];
      assert.deepEqual([open.from, open.to, closed.from, closed.to], [day, day, day, day], utc);
    }
  } finally {
    if (saved === undefined) delete process.env.TZ;
    else process.env.TZ = saved;
  }
});

test('closed-order paging stops at 10 calls and says truncated', async () => {
  const { fake, ops, ctx } = setup();
  fake.reply(OPEN_ORDERS, { body: page([]) });
  for (let i = 1; i <= 11; i += 1) {
    fake.reply(CLOSED_ORDERS, { body: page([order({ orderId: `ord-${i}`, status: 'FILLED' }, { filledQuantity: '10', averageFilledPrice: '70000' })], `cursor-${i}`) });
  }
  const r = await ops.filledOrders(ctx());
  assert.equal(listQueries(fake, 'CLOSED').length, 10);
  assert.deepEqual(listQueries(fake, 'CLOSED').map((q) => q.cursor), [undefined, ...Array.from({ length: 9 }, (_, i) => `cursor-${i + 1}`)]);
  assert.deepEqual(r.orders.map((o) => o.orderNo), Array.from({ length: 10 }, (_, i) => `ord-${i + 1}`));
  assert.equal(r.truncated, true);
});

test('closed-order paging stops at a repeated cursor (truncated), and at a missing cursor (truncated only if Toss says more)', async () => {
  const filled = (id: string) => order({ orderId: id, status: 'FILLED' }, { filledQuantity: '10', averageFilledPrice: '70000' });
  const closedCalls = (fake: FakeToss) => listQueries(fake, 'CLOSED').length;
  const repeated = setup();
  repeated.fake.reply(OPEN_ORDERS, { body: page([]) });
  repeated.fake.reply(CLOSED_ORDERS, { body: page([filled('a')], 'same') }, { body: page([filled('b')], 'same') }, { body: page([filled('c')]) });
  const r1 = await repeated.ops.filledOrders(repeated.ctx());
  assert.deepEqual([closedCalls(repeated.fake), r1.orders.map((o) => o.orderNo), r1.truncated], [2, ['a', 'b'], true]);

  const moreWithoutCursor = setup();
  moreWithoutCursor.fake.reply(OPEN_ORDERS, { body: page([]) });
  moreWithoutCursor.fake.reply(CLOSED_ORDERS, { body: page([filled('a')], null, true) });
  const r2 = await moreWithoutCursor.ops.filledOrders(moreWithoutCursor.ctx());
  assert.deepEqual([closedCalls(moreWithoutCursor.fake), r2.truncated], [1, true]);

  const end = setup();
  end.fake.reply(OPEN_ORDERS, { body: page([]) });
  end.fake.reply(CLOSED_ORDERS, { body: page([filled('a')], null, false) });
  const r3 = await end.ops.filledOrders(end.ctx());
  assert.deepEqual([closedCalls(end.fake), r3.truncated], [1, false]);
});

test('an order list answer without an orders array is unreadable, and a Toss failure is thrown as it is', async () => {
  const { fake, ops, ctx } = setup();
  fake.reply(ORDERS, { body: { result: { orders: null, nextCursor: null, hasNext: false } } }, { status: 500, body: sharedExample('InternalErrorOrderHistory') });
  await assert.rejects(ops.openOrders(ctx()), (e: unknown) => e instanceof TossError && e.message === '토스 응답을 읽지 못했습니다 (HTTP 200)');
  await assert.rejects(ops.filledOrders(ctx()), (e: unknown) => e instanceof TossError && e.status === 500 && !e.refused);
  fake.reply(OPEN_ORDERS, { body: page([]) });
  fake.reply(CLOSED_ORDERS, { status: 500, body: sharedExample('InternalErrorOrderHistory') });
  await assert.rejects(ops.filledOrders(ctx()), (e: unknown) => e instanceof TossError && e.status === 500 && !e.refused, 'a closed-list failure after the open list');
});

// ── 지난 날짜 체결 ───────────────────────────────────────

test('fillsOn asks an earlier date\'s closed orders only, across pages; one row per filled KRW order, newest fill first, totals null', async () => {
  const { fake, calls, ops, ctx } = setup(kst('2026-03-30T10:00:00'));
  const first = example(ORDERS, 'completedWithNextPage');
  const cursor = first.result.nextCursor;
  first.result.orders.push(order({ orderId: 'ord-rejected', status: 'REJECTED' }));
  fake.reply(ORDERS, { body: first }, { body: page([canceledPartial()]) });
  assert.deepEqual(await ops.fillsOn(ctx(), '20260328'), {
    date: '20260328',
    totals: { buyAmount: null, sellAmount: null, amount: null },
    orders: [
      {
        orderNo: 'ord-canceled', fillNo: null, code: '000660', name: null, side: 'sell', orderType: null,
        orderQty: 5, orderPrice: 180000, filledQty: 3, filledPrice: 180000, time: '102000', originalOrderNo: null, exchange: null,
      },
      {
        orderNo: '0d5QIHjmtksbsmM-hBRAgP-ExI8iodGm9fAR5txelPfnMM8XQ_swoJdwL5RpGWMo', fillNo: null, code: '005930', name: null, side: 'buy', orderType: null,
        orderQty: 10, orderPrice: 70000, filledQty: 10, filledPrice: 70000, time: '093115', originalOrderNo: null, exchange: null,
      },
    ],
    truncated: false,
  });
  const closed = { status: 'CLOSED', from: '2026-03-28', to: '2026-03-28', limit: '100' };
  assert.deepEqual(fake.sent, [
    { path: ORDERS, query: closed, account: '1' },
    { path: ORDERS, query: { ...closed, cursor }, account: '1' },
  ]);
  assert.deepEqual(calls.map((c) => [c.group, c.account]), [['ORDER_HISTORY', true], ['ORDER_HISTORY', true]]);
});

test('fillsOn for today adds today\'s working orders with a fill (open list first), drops refused records, and is truncated when either list is', async () => {
  const { fake, ops, ctx } = setup(kst('2026-03-28T16:00:00'));
  const copiedFill = { filledQuantity: '10', averageFilledPrice: '70000', filledAt: '2026-03-28T13:00:00+09:00' };
  fake.reply(OPEN_ORDERS, { body: page([
    order(
      { orderId: 'ord-working', symbol: '000660', side: 'SELL', status: 'PARTIAL_FILLED', price: '180000', orderedAt: '2026-03-28T11:00:00+09:00' },
      { filledQuantity: '4', averageFilledPrice: '180100', filledAt: '2026-03-28T11:05:00+09:00' },
    ),
    order({ orderId: 'ord-open-unfilled' }),
  ], null, true) });
  fake.reply(CLOSED_ORDERS, { body: page([
    order({ orderId: 'ord-filled', status: 'FILLED' }, { filledQuantity: '10', averageFilledPrice: '70000', filledAt: '2026-03-28T09:31:15+09:00' }),
    order({ orderId: 'ord-cancel-rejected', status: 'CANCEL_REJECTED' }, copiedFill),
    order({ orderId: 'ord-replace-rejected', status: 'REPLACE_REJECTED' }, copiedFill),
  ]) });
  const r = await ops.fillsOn(ctx(), '20260328');
  assert.deepEqual(r.orders.map((o) => [o.orderNo, o.side, o.filledQty, o.filledPrice, o.time]), [
    ['ord-working', 'sell', 4, 180100, '110500'],
    ['ord-filled', 'buy', 10, 70000, '093115'],
  ]);
  assert.equal(r.truncated, true, 'the open list said it had more');
  assert.deepEqual(listQueries(fake), [
    { status: 'OPEN', from: '2026-03-28', to: '2026-03-28' },
    { status: 'CLOSED', from: '2026-03-28', to: '2026-03-28', limit: '100' },
  ]);
});

// ── 주문 상태 ─────────────────────────────────────────

const FILLED_ID = '0d5QIHjmtksbsmM-hBRAgP-ExI8iodGm9fAR5txelPfnMM8XQ_swoJdwL5RpGWMo';
const NOT_FOUND = { status: 'notFound', brokerStatus: null, orderQty: null, filledQty: null, remainingQty: null, filledPrice: null };

test('orderStatus asks the order by its id with the account header and maps a filled order', async () => {
  const { fake, calls, ops, ctx } = setup();
  fake.reply(`${ORDERS}/${FILLED_ID}`, { body: example(ORDER, 'krLimitFilled') });
  assert.deepEqual(await ops.orderStatus(ctx(), FILLED_ID, '005930'), {
    orderNo: FILLED_ID, code: '005930', status: 'filled', brokerStatus: 'FILLED', orderQty: 10, filledQty: 10, remainingQty: 0, filledPrice: 70000,
  });
  assert.deepEqual(calls, [{ group: 'ORDER_HISTORY', path: `${ORDERS}/${FILLED_ID}`, account: true }]);
  assert.deepEqual(fake.sent, [{ path: `${ORDERS}/${FILLED_ID}`, query: {}, account: '1' }]);
});

test('orderStatus maps a partly filled Korean order', async () => {
  const { fake, calls, ops, ctx } = setup();
  const partial = order({ status: 'PARTIAL_FILLED' }, { filledQuantity: '3', averageFilledPrice: '70100' });
  fake.reply(`${ORDERS}/ord-made-up-1`, { body: { result: partial } });
  fake.reply(OPEN_ORDERS, { body: page([order({ orderId: 'ord-other' }), partial]) });
  assert.deepEqual(await ops.orderStatus(ctx(), 'ord-made-up-1', '005930'), {
    orderNo: 'ord-made-up-1', code: '005930', status: 'partial', brokerStatus: 'PARTIAL_FILLED', orderQty: 10, filledQty: 3, remainingQty: 7, filledPrice: 70100,
  });
  assert.deepEqual(fake.sent.map((s) => [s.path, s.query, s.account]), [[`${ORDERS}/ord-made-up-1`, {}, '1'], [ORDERS, { status: 'OPEN', symbol: '005930' }, '1']]);
  assert.deepEqual(calls.map((c) => c.group), ['ORDER_HISTORY', 'ORDER_HISTORY']);
});

test('orderStatus gives 0 left for a partly filled order gone from the open list and still partly filled when read again, and keeps null when that list fails, cannot be read, or is cut short', async () => {
  const { fake, ops, ctx } = setup();
  const partial = order({ status: 'PARTIAL_FILLED' }, { filledQuantity: '3', averageFilledPrice: '70100' });
  const other = order({ orderId: 'ord-other' });
  // 마지막 칸: 목록에 없을 때 다시 읽는 주문의 답
  const cases: [string, Reply, number | null, Reply?][] = [
    ['ended', { body: page([other]) }, 0, { body: { result: partial } }],
    ['still working, list cut short', { body: page([partial], null, true) }, 7],
    ['gone, list cut short', { body: page([other], null, true) }, null],
    ['5xx', { status: 500, body: sharedExample('InternalErrorOrderHistory') }, null],
    ['refused', { status: 400, body: sharedExample('AccountHeaderRequired') }, null],
    ['unreadable', { body: { result: { orders: 'none' } } }, null],
  ];
  for (const [name, reply, remainingQty, fresh] of cases) {
    fake.reply(`${ORDERS}/ord-made-up-1`, { body: { result: partial } }, ...(fresh ? [fresh] : []));
    fake.reply(OPEN_ORDERS, reply);
    assert.deepEqual(await ops.orderStatus(ctx(), 'ord-made-up-1', '005930'), {
      orderNo: 'ord-made-up-1', code: '005930', status: 'partial', brokerStatus: 'PARTIAL_FILLED', orderQty: 10, filledQty: 3, remainingQty, filledPrice: 70100,
    }, name);
  }
  assert.equal(listQueries(fake, 'OPEN').length, cases.length);
});

test('a partly filled order gone from the open list is read once more and answered from that read; a failed or odd re-read keeps null', async () => {
  const { fake, ops, ctx } = setup();
  const partial = order({ status: 'PARTIAL_FILLED' }, { filledQuantity: '3', averageFilledPrice: '70100' });
  const base = { orderNo: 'ord-made-up-1', code: '005930' };
  const kept = { ...base, status: 'partial', brokerStatus: 'PARTIAL_FILLED', orderQty: 10, filledQty: 3, remainingQty: null, filledPrice: 70100 };
  const cases: [string, Reply, Record<string, unknown>][] = [
    ['filled since', { body: { result: order({ status: 'FILLED' }, { filledQuantity: '10', averageFilledPrice: '70050' }) } },
      { ...base, status: 'filled', brokerStatus: 'FILLED', orderQty: 10, filledQty: 10, remainingQty: 0, filledPrice: 70050 }],
    ['canceled since', { body: { result: order({ status: 'CANCELED' }, { filledQuantity: '4', averageFilledPrice: '70100' }) } },
      { ...base, status: 'canceled', brokerStatus: 'CANCELED', orderQty: 10, filledQty: 4, remainingQty: 0, filledPrice: 70100 }],
    ['ended with more filled', { body: { result: order({ status: 'PARTIAL_FILLED' }, { filledQuantity: '5', averageFilledPrice: '70080' }) } },
      { ...base, status: 'partial', brokerStatus: 'PARTIAL_FILLED', orderQty: 10, filledQty: 5, remainingQty: 0, filledPrice: 70080 }],
    ['re-read 5xx', { status: 500, body: sharedExample('InternalErrorOrderHistory') }, kept],
    ['re-read another symbol', { body: { result: order({ status: 'FILLED', symbol: '000660' }) } }, kept],
    ['re-read unreadable', { body: { result: 'none' } }, kept],
  ];
  for (const [name, fresh, want] of cases) {
    fake.reply(`${ORDERS}/ord-made-up-1`, { body: { result: partial } }, fresh);
    fake.reply(OPEN_ORDERS, { body: page([order({ orderId: 'ord-other' })]) });
    assert.deepEqual(await ops.orderStatus(ctx(), 'ord-made-up-1', '005930'), want, name);
  }
  assert.equal(fake.sent.filter((s) => s.path === `${ORDERS}/ord-made-up-1`).length, cases.length * 2, 'one look and one re-read each');
});

test('refineRemaining leaves every state but PARTIAL_FILLED as it is, with no call', async () => {
  const { fake, client } = setup();
  const ctx = { client, user: { id: 'u1', mode: 'real' } as unknown as User, creds: CREDS };
  for (const s of ['PENDING', 'PENDING_CANCEL', 'FILLED', 'CANCELED', 'CANCEL_REJECTED', 'EXPIRED', null]) {
    const state = statusOf(order({ status: s }, { filledQuantity: '3', averageFilledPrice: '70100' }));
    assert.equal(await refineRemaining(ctx, 'ord-made-up-1', '005930', state), state, String(s));
  }
  assert.deepEqual(fake.sent, []);
});

test('orderStatus answers notFound for Toss\'s 404, another symbol, and an order in a currency it does not handle', async () => {
  const { fake, ops, ctx } = setup();
  fake.reply(`${ORDERS}/missing`, { status: 404, body: sharedExample('OrderNotFound') });
  assert.deepEqual(await ops.orderStatus(ctx(), 'missing', '005930'), { orderNo: 'missing', code: '005930', ...NOT_FOUND });

  fake.reply(`${ORDERS}/${FILLED_ID}`, { body: example(ORDER, 'krLimitFilled') });
  assert.deepEqual(await ops.orderStatus(ctx(), FILLED_ID, '000660'), { orderNo: FILLED_ID, code: '000660', ...NOT_FOUND });

  fake.reply(`${ORDERS}/ord-made-up-1`, { body: { result: order({ currency: 'JPY', status: 'FILLED' }, { filledQuantity: '10', averageFilledPrice: '70' }) } });
  assert.deepEqual(await ops.orderStatus(ctx(), 'ord-made-up-1', '005930'), { orderNo: 'ord-made-up-1', code: '005930', ...NOT_FOUND });
  assert.equal(fake.sent.length, 3);
});

test('orderStatus throws every other Toss error as it is: another refusal, a 5xx, and a 404 without the Toss envelope', async () => {
  const { fake, ops, ctx } = setup();
  fake.reply(
    `${ORDERS}/ord-made-up-1`,
    { status: 400, body: sharedExample('AccountHeaderRequired') },
    { status: 500, body: sharedExample('InternalErrorOrderHistory') },
    { status: 404, body: { message: 'Not Found' } },
  );
  await assert.rejects(ops.orderStatus(ctx(), 'ord-made-up-1', '005930'), (e: unknown) => e instanceof TossError && e.refused && e.status === 400);
  await assert.rejects(ops.orderStatus(ctx(), 'ord-made-up-1', '005930'), (e: unknown) => e instanceof TossError && !e.refused && e.status === 500);
  await assert.rejects(ops.orderStatus(ctx(), 'ord-made-up-1', '005930'), (e: unknown) => e instanceof TossError && !e.refused && e.status === 404);
});

test('orderStatus with an order answer it cannot read (no symbol, or no order) is an unreadable answer, not notFound', async () => {
  const { fake, ops, ctx } = setup();
  fake.reply(`${ORDERS}/ord-made-up-1`, { body: { result: { ...order(), symbol: undefined } } }, { body: { result: null } });
  for (let i = 0; i < 2; i += 1) {
    await assert.rejects(ops.orderStatus(ctx(), 'ord-made-up-1', '005930'), (e: unknown) => e instanceof TossError && e.message === '토스 응답을 읽지 못했습니다 (HTTP 200)' && !e.refused);
  }
});

test('orderStatus refuses an order id that is not a Toss id shape with a 400 and no call, before the code', async () => {
  const { fake, ops, ctx } = setup();
  const idError = (e: unknown) => e instanceof InputError && e.message.includes('주문번호');
  for (const bad of ['', ' ', '.', '..', '../holdings', 'x/cancel', 'a?b', 'a#b', 'a b', 'a%2Fb', '주문', 'a'.repeat(129)]) {
    await assert.rejects(async () => ops.orderStatus(ctx(), bad, '005930'), idError, JSON.stringify(bad));
    assert.throws(() => parseOrderId(bad), idError, JSON.stringify(bad));
  }
  await assert.rejects(async () => ops.orderStatus(ctx(), '../holdings', '5930'), idError, 'the order id is read first');
  await assert.rejects(async () => ops.orderStatus(ctx(), FILLED_ID, '5930'), (e: unknown) => e instanceof InputError && e.message === '종목코드는 6자리(예: 005930)이거나 미국 티커(예: NVDA)여야 합니다.');
  assert.deepEqual(fake.sent, []);
  assert.equal(parseOrderId(` ${FILLED_ID} `), FILLED_ID);
  assert.equal(parseOrderId('a'.repeat(128)), 'a'.repeat(128));
});

test('orderStatus trims the id and the code like Kiwoom\'s', async () => {
  const { fake, ops, ctx } = setup();
  fake.reply(`${ORDERS}/${FILLED_ID}`, { body: example(ORDER, 'krLimitFilled') });
  const r = await ops.orderStatus(ctx(), ` ${FILLED_ID} `, ' 005930 ');
  assert.deepEqual([r.orderNo, r.code, r.status], [FILLED_ID, '005930', 'filled']);
});

// ── statusOf ─────────────────────────────────────────

/** "Decisions" 의 토스 상태 → 공개 상태 (체결 수량 0 일 때) */
const STATUS_WORDS: Record<string, string> = {
  PENDING: 'open', PENDING_CANCEL: 'open', PENDING_REPLACE: 'open', PARTIAL_FILLED: 'partial', FILLED: 'filled',
  CANCELED: 'canceled', REJECTED: 'rejected', CANCEL_REJECTED: 'rejected', REPLACE_REJECTED: 'rejected', REPLACED: 'replaced',
};

/**
 * 남은 수량: 체결을 기다리는 상태는 주문 − 체결, 끝났으면 0, 거부된 취소·정정 기록은 null.
 * 부분 체결(PARTIAL_FILLED)은 OPEN·CLOSED 둘 다에 나오는 상태라 주문 하나만으로는 알 수 없어 null (refineRemaining 이 정한다)
 */
const REMAINING: Record<string, number | null> = {
  PENDING: 6, PENDING_CANCEL: 6, PENDING_REPLACE: 6, PARTIAL_FILLED: null, FILLED: 0, CANCELED: 0, REJECTED: 0, REPLACED: 0, CANCEL_REJECTED: null, REPLACE_REJECTED: null,
};

test('statusOf maps every status of the fixture\'s enum as "Decisions" says, and none is unknown', () => {
  const statuses = (tossSpec.doc.components.schemas.OrderStatus.enum as string[]);
  assert.deepEqual([...statuses].sort(), Object.keys(STATUS_WORDS).sort());
  for (const s of statuses) {
    assert.equal(statusOf(order({ status: s })).status, STATUS_WORDS[s], s);
    assert.equal(statusOf(order({ status: s })).brokerStatus, s, s);
  }
  assert.equal(statusOf(order({ status: 'PENDING_CANCEL' }, { filledQuantity: '4' })).status, 'partial');
  assert.equal(statusOf(order({ status: 'PENDING_REPLACE' }, { filledQuantity: '4' })).status, 'partial');
});

/** 거부된 취소·정정 요청의 기록: 적힌 체결은 원주문의 것이라 이 기록의 체결이 아니다 */
const REFUSED_REQUEST = new Set(['CANCEL_REJECTED', 'REPLACE_REJECTED']);

test('statusOf gives the remaining quantity per status and the fill price only when something filled', () => {
  for (const s of Object.keys(REMAINING)) {
    const own = !REFUSED_REQUEST.has(s);
    assert.deepEqual(statusOf(order({ status: s }, { filledQuantity: '4', averageFilledPrice: '70000' })), {
      status: s.startsWith('PENDING_') ? 'partial' : STATUS_WORDS[s], brokerStatus: s, orderQty: 10,
      filledQty: own ? 4 : null, remainingQty: REMAINING[s], filledPrice: own ? 70000 : null,
    }, s);
  }
  assert.equal(statusOf(order({ status: 'PENDING' }, { filledQuantity: '0', averageFilledPrice: '70000' })).filledPrice, null);
});

test('a refused cancel or modify request record has no fill of its own: statusOf and order-status give null filled quantity and price', async () => {
  const copied = { filledQuantity: '10', averageFilledPrice: '70000', filledAt: '2026-03-28T09:31:15+09:00' };
  for (const s of REFUSED_REQUEST) {
    const want = { status: 'rejected', brokerStatus: s, orderQty: 10, filledQty: null, remainingQty: null, filledPrice: null };
    assert.deepEqual(statusOf(order({ status: s }, copied)), want, s);
    const { fake, ops, ctx } = setup();
    fake.reply(`${ORDERS}/ord-request`, { body: { result: order({ orderId: 'ord-request', status: s }, copied) } });
    assert.deepEqual(await ops.orderStatus(ctx(), 'ord-request', '005930'), { orderNo: 'ord-request', code: '005930', ...want }, s);
  }
});

test('statusOf never throws and never guesses: an unknown or odd status is unknown with the raw value', () => {
  for (const s of ['EXPIRED', 'pending', 'toString', '__proto__', 'constructor', 'hasOwnProperty']) {
    assert.deepEqual(statusOf(order({ status: s }, { filledQuantity: '4', averageFilledPrice: '70000' })), {
      status: 'unknown', brokerStatus: s, orderQty: 10, filledQty: 4, remainingQty: null, filledPrice: 70000,
    }, s);
  }
  for (const s of [null, undefined, 5, {}, ['FILLED']]) {
    const r = statusOf(order({ status: s }));
    assert.deepEqual([r.status, r.brokerStatus], ['unknown', null], String(s));
  }
  for (const o of [null, undefined, 'FILLED', 3, []]) {
    assert.deepEqual(statusOf(o), { status: 'unknown', brokerStatus: null, orderQty: null, filledQty: null, remainingQty: null, filledPrice: null }, String(o));
  }
  assert.deepEqual(statusOf({ status: 'FILLED', quantity: '10' }), { status: 'filled', brokerStatus: 'FILLED', orderQty: 10, filledQty: null, remainingQty: 0, filledPrice: null });
  assert.deepEqual(
    statusOf(order({ status: 'PENDING_CANCEL' }, { filledQuantity: 'x' })),
    { status: 'unknown', brokerStatus: 'PENDING_CANCEL', orderQty: 10, filledQty: null, remainingQty: null, filledPrice: null },
    'an unreadable fill on a pending cancel is not guessed as open',
  );
});

// ── createApp 로 ─────────────────────────────────────

/** 토스 사용자(잔고·매수·매도 권한)와 앱 */
function appSetup(permissions: Permission[] = ['balance', 'buy', 'sell'], accounts: unknown[] = ONE_ACCOUNT) {
  const dir = mkdtempSync(join(tmpdir(), 'kgw-toss-account-'));
  const store = new Store(join(dir, 'users.json'));
  const fake = new FakeToss();
  fake.accounts = accounts;
  const toss = tossBroker({ client: new TossClient({ rest: REST, fetch: fake.fetch, gapsMs: NO_GAPS }), now: () => kst('2026-03-28T16:00:00') });
  const app = createApp({
    store, brokers: { toss }, orderLog: new OrderLog(join(dir, 'orders.jsonl')),
    admin: { verify: async () => null }, site: { publicOrigin: 'https://gw.test', serverIp: '127.0.0.1' },
  });
  const user = store.createUser({ name: '토스사용자', mode: 'real', permissions, broker: 'toss' });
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

test('a Toss user gets balance, open and filled orders, past fills, order status and available through the app', async () => {
  const { fake, get } = appSetup();
  fake.reply(HOLDINGS, { body: inYen(example(HOLDINGS, 'withHoldings')) });
  fake.reply(OPEN_ORDERS, { body: inYen(example(ORDERS, 'pendingMixed')) }, { body: page([]) });
  fake.reply(CLOSED_ORDERS, { body: page([order({ orderId: FILLED_ID, status: 'FILLED' }, { filledQuantity: '10', averageFilledPrice: '70000' })]) }, { body: page([canceledPartial()]) });
  fake.reply(`${ORDERS}/${FILLED_ID}`, { body: example(ORDER, 'krLimitFilled') });
  fake.reply(`${ORDERS}/missing`, { status: 404, body: sharedExample('OrderNotFound') });
  fake.reply(BUYING_POWER, { body: example(BUYING_POWER, 'krw') });
  fake.reply(SELLABLE, { body: example(SELLABLE, 'kr') });

  assert.deepEqual(await get('/api/balance'), {
    status: 200,
    body: {
      totals: { purchase: 6500000, evaluation: 7200000, profit: 550000, profitRate: null, estimatedAssets: null },
      usdTotals: { purchase: 1553, evaluation: 1785, profit: 218.43 }, holdings: [SAMSUNG_HOLDING], truncated: false,
    },
  });
  const open = await get('/api/orders/open');
  assert.equal(open.status, 200);
  assert.deepEqual([open.body.orders.map((o: { code: string }) => o.code), open.body.truncated], [['005930'], false]);
  assert.deepEqual(await get('/api/orders/filled'), { status: 200, body: { orders: [FILLED_ROW], truncated: false } });
  const past = await get('/api/orders/filled?date=20260327');
  assert.equal(past.status, 200);
  assert.deepEqual([past.body.date, past.body.orders.map((o: { orderNo: string }) => o.orderNo), past.body.totals], ['20260327', ['ord-canceled'], { buyAmount: null, sellAmount: null, amount: null }]);
  assert.deepEqual(await get(`/api/orders/${FILLED_ID}?code=005930`), {
    status: 200, body: { orderNo: FILLED_ID, code: '005930', status: 'filled', brokerStatus: 'FILLED', orderQty: 10, filledQty: 10, remainingQty: 0, filledPrice: 70000 },
  });
  assert.deepEqual(await get('/api/orders/missing?code=005930'), { status: 200, body: { orderNo: 'missing', code: '005930', ...NOT_FOUND } });
  assert.deepEqual(await get('/api/orders/available?code=005930&side=buy&price=70000'), {
    status: 200, body: { code: '005930', side: 'buy', price: 70000, orderableCash: 5000000, deposit: null, d2Deposit: null, orderableQty: null, withdrawable: null },
  });
  assert.deepEqual((await get('/api/orders/available?code=005930&side=sell&price=72000')).body.orderableQty, 100);

  const queries = fake.sent.filter((s) => s.path === ORDERS).map((s) => s.query);
  assert.deepEqual(queries, [
    { status: 'OPEN' },
    { status: 'OPEN', from: '2026-03-28', to: '2026-03-28' },
    { status: 'CLOSED', from: '2026-03-28', to: '2026-03-28', limit: '100' },
    { status: 'CLOSED', from: '2026-03-27', to: '2026-03-27', limit: '100' },
  ]);
  assert.ok(fake.sent.every((s) => s.account === '1'), 'every account call carries the account header');
});

test('a Toss refusal reaches the client as 422, a Toss 5xx as 503, and a bad order id as 400 with no call', async () => {
  const { fake, get } = appSetup();
  fake.reply(HOLDINGS, { status: 400, body: sharedExample('AccountHeaderRequired') });
  fake.reply(ORDERS, { status: 500, body: sharedExample('InternalErrorOrderHistory') });
  assert.deepEqual(await get('/api/balance'), { status: 422, body: { error: '토스 오류: x-tossinvest-account 헤더가 필요합니다.', brokerCode: 'account-header-required' } });
  assert.deepEqual(await get('/api/orders/open'), { status: 503, body: { error: '토스 오류: 처리 중 문제가 생겼어요. 잠시 후 다시 시도해주세요.', brokerCode: 'internal-error' } });
  const sentBefore = fake.sent.length;
  for (const path of ['/api/orders/..%2Fholdings?code=005930', '/api/orders/a%3Fb?code=005930', '/api/orders/x%2Fcancel?code=005930']) {
    const r = await get(path);
    assert.equal(r.status, 400, path);
    assert.ok(String(r.body.error).includes('주문번호'), r.body.error);
  }
  assert.equal(fake.sent.length, sentBefore, 'no call for a bad order id');
});

test('a Toss user with several accounts and none in the key is refused with the make-the-key-again message, and cash is still 501', async () => {
  const { fake, get } = appSetup(['balance'], [...ONE_ACCOUNT, { accountNo: '222-22-222222', accountSeq: 2, accountType: 'BROKERAGE' }]);
  const r = await get('/api/balance');
  assert.equal(r.status, 422);
  assert.ok(String(r.body.error).includes('통합 키를 다시 만들'), r.body.error);
  assert.deepEqual((await get('/api/cash')).status, 501);
  assert.deepEqual(fake.sent, [], 'no holdings call without a chosen account');
});

// ── 미국 종목 (달러) ───────────────────────────────────

/** 예시의 애플 보유 줄: 값은 달러 */
const APPLE_HOLDING = {
  code: 'AAPL', name: 'Apple Inc.', qty: 10, sellableQty: null, avgPrice: 155.3, price: 178.5, evalAmount: 1785, profit: 218.43, profitRate: 14.06, currency: 'USD',
};

test('balance lists US holdings in dollars with currency "USD" and gives the dollar totals apart from the won totals', async () => {
  const { fake, ops, ctx } = setup();
  fake.reply(HOLDINGS, { body: example(HOLDINGS, 'withHoldings') });
  assert.deepEqual(await ops.balance(ctx()), {
    totals: { purchase: 6500000, evaluation: 7200000, profit: 550000, profitRate: null, estimatedAssets: null },
    usdTotals: { purchase: 1553, evaluation: 1785, profit: 218.43 },
    holdings: [SAMSUNG_HOLDING, APPLE_HOLDING],
    truncated: false,
  });
});

test('available for a US ticker asks the dollar buying power, answers with currency "USD", and a won answer is unreadable', async () => {
  const { fake, ops, ctx } = setup();
  fake.reply(BUYING_POWER, { body: example(BUYING_POWER, 'usd') }, { body: example(BUYING_POWER, 'krw') });
  assert.deepEqual(await ops.available(ctx(), { code: 'AAPL', side: 'buy', price: 185.5 }), {
    code: 'AAPL', side: 'buy', price: 185.5, orderableCash: 3500.5, deposit: null, d2Deposit: null, orderableQty: null, withdrawable: null, currency: 'USD',
  });
  assert.deepEqual(fake.sent, [{ path: BUYING_POWER, query: { currency: 'USD' }, account: '1' }]);
  await assert.rejects(ops.available(ctx(), { code: 'AAPL', side: 'buy', price: 185.5 }), (e: unknown) => e instanceof TossError && e.message === '토스 응답을 읽지 못했습니다 (HTTP 200)');
});

test('available sell for a US ticker gives the sellable quantity, which may be a fraction', async () => {
  const { fake, ops, ctx } = setup();
  fake.reply(SELLABLE, { body: { result: { sellableQuantity: '5.5' } } });
  assert.deepEqual(await ops.available(ctx(), { code: 'AAPL', side: 'sell', price: 185.5 }), {
    code: 'AAPL', side: 'sell', price: 185.5, orderableCash: null, deposit: null, d2Deposit: null, orderableQty: 5.5, withdrawable: null, currency: 'USD',
  });
  assert.deepEqual(fake.sent, [{ path: SELLABLE, query: { symbol: 'AAPL' }, account: '1' }]);
});

test('a dollar order is listed and found like a won order, with currency "USD"; another currency is still left out', async () => {
  const { fake, ops, ctx } = setup();
  const us = order({ orderId: 'ord-us-1', symbol: 'AAPL', price: '185.5', quantity: '3', currency: 'USD' });
  const other = order({ orderId: 'ord-jp-1', symbol: 'AAPL', currency: 'JPY' });
  fake.reply(ORDERS, { body: page([us, other, order()]) });
  const open = await ops.openOrders(ctx());
  assert.deepEqual(open.orders.map((o) => [o.orderNo, o.code, o.orderPrice, o.currency]), [['ord-us-1', 'AAPL', 185.5, 'USD'], ['ord-made-up-1', '005930', 70000, undefined]]);
  fake.reply(`${ORDERS}/ord-us-1`, { body: { result: us } });
  assert.deepEqual(await ops.orderStatus(ctx(), 'ord-us-1', 'aapl'), {
    orderNo: 'ord-us-1', code: 'AAPL', status: 'open', brokerStatus: 'PENDING', orderQty: 3, filledQty: 0, remainingQty: 3, filledPrice: null, currency: 'USD',
  });
  fake.reply(`${ORDERS}/ord-jp-1`, { body: { result: other } });
  assert.equal((await ops.orderStatus(ctx(), 'ord-jp-1', 'AAPL')).status, 'notFound');
});
