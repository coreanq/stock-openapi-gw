/**
 * 토스 계좌·주문 조회: 잔고(holdings), 주문가능금액(buying-power, sellable-quantity), 미체결·체결 목록(orders),
 * 주문 상태(orders/{orderId}). 모두 조회만 하고 X-Tossinvest-Account 헤더를 싣는다.
 * 결과 모양은 src/brokers/results.ts (키움과 같은 모양). 토스가 같은 뜻으로 주지 않는 값은 null 이고 지어내지 않는다.
 * 계산해 넣는 값은 남은 수량(remainingQty) 하나뿐이다 (statusOf, refineRemaining, listedRemaining).
 * 국내(원화)와 미국(달러)만: 보유 종목은 marketCountry KR 이면서 KRW 이거나 US 이면서 USD 인 줄, 주문은 원화·달러 주문만 남긴다
 * (바꾸지 않고 뺀다). 달러인 줄에는 currency: "USD" 를 붙인다 (원화 줄에는 붙이지 않는다).
 */

import { InputError, isTicker, type AvailableQuery } from '../../input.ts';
import type {
  AvailableResult, BalanceResult, FillRow, FillsOnResult, Holding, OrderListResult, OrderRow, OrderStatusResult, OrderStatusWord,
} from '../results.ts';
import type { TossGroup } from './client.ts';
import { TossError, unreadable } from './errors.ts';
import { asRow, decimal, decimalPlaces, kstStamp, timeOf, type MarketCtx as Ctx } from './market.ts';

type Row = Record<string, unknown>;

const HOLDINGS = '/api/v1/holdings';
const BUYING_POWER = '/api/v1/buying-power';
const SELLABLE = '/api/v1/sellable-quantity';
const ORDERS = '/api/v1/orders';

/** 계좌 헤더를 싣는 조회 하나 */
function get(ctx: Ctx, group: TossGroup, path: string, query: Record<string, string> = {}): Promise<unknown> {
  return ctx.client.call<unknown>(ctx.user.id, ctx.creds, group, { method: 'GET', path, query, account: true });
}

/** 소수 비율("0.0846") → % (8.46). 비율의 소수 자릿수 − 2 자리로 반올림해 10진 자리만 옮긴다 (부동소수 오차 없음) */
function percent(v: unknown): number | null {
  const n = decimal(v);
  return n === null ? null : Number((n * 100).toFixed(Math.max(0, decimalPlaces(v) - 2)));
}

/** ISO 8601 시각 → 한국 시각 HHMMSS. 읽을 수 없으면 null */
function kstTime(v: unknown): string | null {
  const ms = timeOf(v);
  return ms === null ? null : kstStamp(ms).slice(8);
}

const sideOf = (v: unknown) => (v === 'BUY' ? 'buy' : v === 'SELL' ? 'sell' : null);

// ── 잔고 ─────────────────────────────────────────────

/** 다루는 보유 줄: 국내(KR, 원화) 또는 미국(US, 달러) */
const handledHolding = (h: Row) => (h.marketCountry === 'KR' && h.currency === 'KRW') || (h.marketCountry === 'US' && h.currency === 'USD');

/** 달러인 줄에만 붙이는 칸 */
const usdOf = (row: Row) => (row.currency === 'USD' ? { currency: 'USD' } : {});

/** 다루는 주문: 원화 또는 달러 */
const handledOrder = (o: Row) => o.currency === 'KRW' || o.currency === 'USD';

/**
 * 보유 종목 한 줄. 평가금액은 수수료·세금 전, 손익·수익률은 공제 후 (키움 kt00018 의 평가손익·수익률을 공제 후 값으로 본다).
 * 매매가능수량은 holdings 에 없어 null
 */
function holding(h: Row): Holding {
  const value = asRow(h.marketValue);
  const pl = asRow(h.profitLoss);
  return {
    code: String(h.symbol ?? ''),
    name: String(h.name ?? ''),
    qty: decimal(h.quantity),
    sellableQty: null,
    avgPrice: decimal(h.averagePurchasePrice),
    price: decimal(h.lastPrice),
    evalAmount: decimal(value.amount),
    profit: decimal(pl.amountAfterCost),
    profitRate: percent(pl.rateAfterCost),
    ...usdOf(h),
  };
}

/**
 * 잔고 (holdings, 한 번에 전부). totals 는 국내(krw) 값이고, 달러 합계가 있으면 usdTotals 에 따로 준다 (환율로 합치지 않는다).
 * 합계 손익률은 토스가 전체 자산을 환율로 원화 환산해 주는 값이라, 뺀 줄이 없고 달러 합계도 없을 때만 (국내 종목만일 때만) 쓰고
 * 아니면 null. 추정예탁자산은 토스에 없어 null
 */
export async function balance(ctx: Ctx): Promise<BalanceResult> {
  const r = asRow(await get(ctx, 'ASSET', HOLDINGS));
  if (!Array.isArray(r.items)) throw unreadable(200);
  const items = r.items.map(asRow);
  const kept = items.filter(handledHolding);
  const krw = (v: unknown) => decimal(asRow(v).krw);
  const usd = (v: unknown) => decimal(asRow(v).usd);
  const pl = asRow(r.profitLoss);
  const hasUsd = (asRow(r.totalPurchaseAmount).usd ?? null) !== null;
  const onlyDomestic = kept.length === items.length && !hasUsd && kept.every((h) => h.currency === 'KRW');
  return {
    totals: {
      purchase: krw(r.totalPurchaseAmount),
      evaluation: krw(asRow(r.marketValue).amount),
      profit: krw(pl.amountAfterCost),
      profitRate: onlyDomestic ? percent(pl.rateAfterCost) : null,
      estimatedAssets: null,
    },
    ...(hasUsd ? { usdTotals: { purchase: usd(r.totalPurchaseAmount), evaluation: usd(asRow(r.marketValue).amount), profit: usd(pl.amountAfterCost) } } : {}),
    holdings: kept.map(holding),
    truncated: false,
  };
}

// ── 주문가능금액 ─────────────────────────────────────────

/**
 * 매수: 매수 가능 금액(buying-power, 현금 기준). 6자리 종목코드면 원화, 미국 티커면 달러를 묻고, 물은 통화가 아닌 답은 읽지 않는다.
 * 미국 티커의 답에는 currency: "USD" 를 붙인다.
 * 매도: 그 종목의 판매 가능 수량(sellable-quantity). 토스에 없는 칸은 null.
 * 답의 그 값 하나가 없거나 숫자로 읽히지 않으면 읽지 못한 답이다 (다른 조회와 같이 던진다).
 * 매수 orderableQty 는 null: 키움 값(증거금 100% 주문가능수량)은 키움이 따로 계산한 수량이라 현금 ÷ 가격과 같다고 할 수 없다
 */
export async function available(ctx: Ctx, q: AvailableQuery): Promise<AvailableResult> {
  const none = { orderableCash: null, deposit: null, d2Deposit: null, orderableQty: null, withdrawable: null };
  const currency = isTicker(q.code) ? 'USD' : 'KRW';
  const mark = usdOf({ currency });
  if (q.side === 'buy') {
    const r = asRow(await get(ctx, 'ORDER_INFO', BUYING_POWER, { currency }));
    const cash = decimal(r.cashBuyingPower);
    if (r.currency !== currency || cash === null) throw unreadable(200);
    return { ...q, ...none, orderableCash: cash, ...mark };
  }
  const r = asRow(await get(ctx, 'ORDER_INFO', SELLABLE, { symbol: q.code }));
  const qty = decimal(r.sellableQuantity);
  if (qty === null) throw unreadable(200);
  return { ...q, ...none, orderableQty: qty, ...mark };
}

// ── 주문 상태 ─────────────────────────────────────────

/** 체결 수량과 상관없이 정해지는 토스 상태 → 공개 상태 */
const STATUS_WORDS: ReadonlyMap<string, OrderStatusWord> = new Map([
  ['PENDING', 'open'], ['PARTIAL_FILLED', 'partial'], ['FILLED', 'filled'],
  ['REJECTED', 'rejected'], ['CANCEL_REJECTED', 'rejected'], ['REPLACE_REJECTED', 'rejected'],
  ['CANCELED', 'canceled'], ['REPLACED', 'replaced'],
]);
/** 취소·정정 대기: 체결 수량이 있으면 partial, 없으면 open */
const PENDING_AMEND: ReadonlySet<string> = new Set(['PENDING_CANCEL', 'PENDING_REPLACE']);
/** 체결을 기다리는 상태 (진행 중 목록 OPEN 에만 나온다): 남은 수량 = 주문 수량 − 체결 수량 */
const WAITING: ReadonlySet<string> = new Set(['PENDING', 'PENDING_CANCEL', 'PENDING_REPLACE']);
/** 끝난 상태: 남은 수량 0 */
const DONE: ReadonlySet<string> = new Set(['FILLED', 'CANCELED', 'REJECTED', 'REPLACED']);
/** 부분 체결: 진행 중(OPEN)에도 끝난 목록(CLOSED)에도 나와, 주문 하나만 보고는 남은 수량을 알 수 없다 */
const PARTIAL = 'PARTIAL_FILLED';

/** statusOf 의 결과 */
export interface TossOrderState {
  status: OrderStatusWord;
  /** 토스 상태 글자 그대로 (글자가 아니면 null) */
  brokerStatus: string | null;
  orderQty: number | null;
  filledQty: number | null;
  remainingQty: number | null;
  filledPrice: number | null;
}

/**
 * 토스 주문 하나 → 공개 상태 (plan "Decisions" 의 표). 표에 없는 상태·글자가 아닌 상태는 unknown 이고 원래 값은 brokerStatus.
 * 남은 수량: 체결을 기다리는 상태(PENDING, PENDING_CANCEL, PENDING_REPLACE)는 주문 − 체결, 끝난 상태(FILLED, CANCELED, REJECTED, REPLACED)는 0,
 * 부분 체결(PARTIAL_FILLED, refineRemaining 이 정한다)·거부된 취소·정정 기록(CANCEL_REJECTED, REPLACE_REJECTED)·모르는 상태는 null.
 * 체결가는 체결 수량이 있을 때만. 거부된 취소·정정 기록에 적힌 체결은 원주문의 것이라 체결 수량·체결가 모두 null. 던지지 않는다
 */
export function statusOf(order: unknown): TossOrderState {
  const o = asRow(order);
  const exec = asRow(o.execution);
  const raw = typeof o.status === 'string' ? o.status : null;
  const orderQty = decimal(o.quantity);
  const filledQty = REFUSED_REQUEST.has(raw) ? null : decimal(exec.filledQuantity);
  let status: OrderStatusWord = 'unknown';
  if (raw !== null && PENDING_AMEND.has(raw)) status = filledQty === null ? 'unknown' : filledQty > 0 ? 'partial' : 'open';
  else if (raw !== null) status = STATUS_WORDS.get(raw) ?? 'unknown';
  let remainingQty: number | null = null;
  if (raw !== null && DONE.has(raw)) remainingQty = 0;
  else if (raw !== null && WAITING.has(raw) && orderQty !== null && filledQty !== null) remainingQty = orderQty - filledQty;
  return {
    status,
    brokerStatus: raw,
    orderQty,
    filledQty,
    remainingQty,
    filledPrice: filledQty !== null && filledQty > 0 ? decimal(exec.averageFilledPrice) : null,
  };
}

/** 토스 주문번호는 토스가 준 불투명한 값. 명세의 예시는 모두 base64url 글자라, 요청 경로를 바꿀 수 없는 그 글자들만 받는다 */
const ORDER_ID = /^[A-Za-z0-9_-]{1,128}$/;

export function parseOrderId(raw: string): string {
  const id = raw.trim();
  if (!ORDER_ID.test(id)) throw new InputError('주문번호(orderNo)는 토스증권이 준 주문번호(영문·숫자·-·_)를 그대로 넣으세요.');
  return id;
}

/** 부분 체결 주문의 남은 수량: 아직 진행 중이면 주문 − 체결 (둘 중 하나라도 읽지 못하면 null), 끝났으면 0 */
function partialRemaining(s: TossOrderState, working: boolean): number | null {
  if (!working) return 0;
  return s.orderQty === null || s.filledQty === null ? null : s.orderQty - s.filledQty;
}

/**
 * 부분 체결(PARTIAL_FILLED) 주문의 남은 수량을 그 종목의 진행 중 목록(status=OPEN&symbol=code)으로 정한다 (statusOf 는 null 로 둔다).
 * 목록에 같은 orderId 가 있으면 아직 진행 중이라 주문 − 체결.
 * 없으면 그사이 바뀌었을 수 있어 주문(orders/{orderId})을 한 번 더 읽고 그 답으로 정한다 (상태·수량 모두 새로 읽은 값):
 * 아직 부분 체결이면 끝난 주문이라 0, 다른 상태면 statusOf 그대로.
 * 목록을 다 받지 못했는데(truncated) 없거나, 목록·다시 읽기에 실패하거나, 답을 읽지 못하면 state 그대로 (null). 던지지 않는다.
 * 부분 체결이 아니면 부르지 않고 state 를 그대로 돌려준다. orderId·code 는 parseOrderId·parseCode 로 읽은 값
 */
export async function refineRemaining(ctx: Ctx, orderId: string, code: string, state: TossOrderState): Promise<TossOrderState> {
  if (state.brokerStatus !== PARTIAL) return state;
  let open: { orders: Row[]; truncated: boolean };
  try {
    open = await orderPages(ctx, { status: 'OPEN', symbol: code });
  } catch {
    return state;
  }
  if (open.orders.some((o) => o.orderId === orderId)) return { ...state, remainingQty: partialRemaining(state, true) };
  if (open.truncated) return state;
  let fresh: Row;
  try {
    fresh = asRow(await get(ctx, 'ORDER_HISTORY', `${ORDERS}/${orderId}`));
  } catch {
    return state;
  }
  if (fresh.symbol !== code || !handledOrder(fresh)) return state;
  const s = statusOf(fresh);
  return s.brokerStatus === PARTIAL ? { ...s, remainingQty: partialRemaining(s, false) } : s;
}

/**
 * 주문 하나 (orders/{orderId}). orderNo 는 parseOrderId, code 는 parseCode 로 읽은 값.
 * 토스가 자기 오류 모양으로 404 를 답하거나, 종목이 code 와 다르거나, 원화·달러 주문이 아니면 notFound. 그 밖의 오류는 그대로 던진다.
 * 부분 체결이면 진행 중 목록을 한 번 더 보고, 거기 없으면 주문을 한 번 더 읽는다 (refineRemaining)
 */
export async function orderStatus(ctx: Ctx, orderNo: string, code: string): Promise<OrderStatusResult> {
  const notFound: OrderStatusResult = {
    orderNo, code, status: 'notFound', brokerStatus: null, orderQty: null, filledQty: null, remainingQty: null, filledPrice: null,
  };
  let found: unknown;
  try {
    found = await get(ctx, 'ORDER_HISTORY', `${ORDERS}/${orderNo}`);
  } catch (e) {
    if (e instanceof TossError && e.refused && e.status === 404) return notFound;
    throw e;
  }
  const o = asRow(found);
  if (typeof o.symbol !== 'string') throw unreadable(200);
  if (o.symbol !== code || !handledOrder(o)) return notFound;
  return { orderNo, code, ...(await refineRemaining(ctx, orderNo, code, statusOf(o))), ...usdOf(o) };
}

// ── 주문 목록 ─────────────────────────────────────────

const PAGE_LIMIT = '100';
const MAX_PAGES = 10;

/**
 * 주문 목록. nextCursor 를 cursor 로 보내며 끝까지, 많아야 10번. 커서가 없으면 끝이고, 이미 보낸 커서가 다시 오면 멈춘다.
 * truncated = 10번째 답에 새 커서가 있음, 같은 커서가 다시 옴, 또는 커서 없이 hasNext 가 true (토스에 더 있는데 받지 못함).
 * OPEN 은 토스가 한 번에 다 주고 cursor·limit 를 쓰지 않는다 (nextCursor 가 늘 null 이라 한 번에 끝난다)
 */
async function orderPages(ctx: Ctx, query: Record<string, string>): Promise<{ orders: Row[]; truncated: boolean }> {
  const orders: Row[] = [];
  const sent = new Set<string>();
  let cursor: string | null = null;
  for (let call = 0; call < MAX_PAGES; call += 1) {
    const r = asRow(await get(ctx, 'ORDER_HISTORY', ORDERS, cursor === null ? query : { ...query, cursor }));
    if (!Array.isArray(r.orders)) throw unreadable(200);
    orders.push(...r.orders.map(asRow));
    const next = typeof r.nextCursor === 'string' && r.nextCursor !== '' ? r.nextCursor : null;
    if (next === null) return { orders, truncated: r.hasNext === true };
    if (sent.has(next)) return { orders, truncated: true };
    sent.add(next);
    cursor = next;
  }
  return { orders, truncated: true };
}

/** 줄이 온 목록: 진행 중(status=OPEN) 또는 끝난(status=CLOSED) */
type Source = 'open' | 'closed';

/**
 * 목록에서 본 남은 수량. 부분 체결은 OPEN 에 있으면 아직 진행 중이라 주문 − 체결, CLOSED 에 있으면 끝난 주문이라 0.
 * CLOSED 에 체결을 기다리는 상태(PENDING 등)로 오면 알 수 없어 null. 그 밖은 statusOf 대로
 */
function listedRemaining(s: TossOrderState, source: Source): number | null {
  if (s.brokerStatus === PARTIAL) return partialRemaining(s, source === 'open');
  if (source === 'closed' && s.brokerStatus !== null && WAITING.has(s.brokerStatus)) return null;
  return s.remainingQty;
}

/** 미체결·오늘 체결 한 줄. 상태는 토스 글자 그대로 (키움 줄도 키움 글자 그대로), 시각은 주문 시각. 종목명·원주문번호는 토스에 없어 null */
function orderRow(o: Row, source: Source): OrderRow {
  const s = statusOf(o);
  return {
    orderNo: String(o.orderId ?? ''),
    code: String(o.symbol ?? ''),
    name: null,
    side: sideOf(o.side),
    status: s.brokerStatus,
    orderQty: s.orderQty,
    orderPrice: decimal(o.price),
    filledQty: s.filledQty,
    filledPrice: s.filledPrice,
    remainingQty: listedRemaining(s, source),
    time: kstTime(o.orderedAt),
    originalOrderNo: null,
    ...usdOf(o),
  };
}

/** 미체결 전체 (status=OPEN), 원화·달러 주문만. 토스가 준 차례 그대로 */
export async function openOrders(ctx: Ctx): Promise<OrderListResult> {
  const { orders, truncated } = await orderPages(ctx, { status: 'OPEN' });
  return { orders: orders.filter(handledOrder).map((o) => orderRow(o, 'open')), truncated };
}

/** YYYYMMDD → YYYY-MM-DD */
const dashed = (d: string) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;

/** 거부된 취소·정정 요청의 기록 (원주문과 별도 레코드, 원주문은 이전 상태로 돌아간다): 체결이 적혀 있어도 체결로 세지 않는다 */
const REFUSED_REQUEST: ReadonlySet<unknown> = new Set(['CANCEL_REJECTED', 'REPLACE_REJECTED']);

/** 체결로 세는 줄: 원화·달러 주문이고, 거부된 취소·정정 기록이 아니고, 체결 수량이 있다 */
const hasFill = (o: Row) => handledOrder(o) && !REFUSED_REQUEST.has(o.status) && (decimal(asRow(o.execution).filledQuantity) ?? 0) > 0;

/**
 * 그날(date, YYYYMMDD, 주문 시각 orderedAt 의 한국 날짜) 체결이 있는 주문. 끝난 주문(CLOSED)에, date 가 오늘(today)이면
 * 진행 중 주문(OPEN, 한 번에 전부)도 더한다. 두 목록 모두 from/to 로 그 주문 날짜만 받는다 (명세: OPEN 에도 from/to 가 적용된다).
 * OPEN 을 먼저 불러, 두 번 사이에 끝난 주문은 CLOSED 에 나온다.
 * 같은 orderId 가 둘 다에 있으면 CLOSED 줄을 남긴다 (세는 CLOSED 줄끼리만 견준다). truncated = 둘 중 하나라도 truncated
 */
async function fillsOfDay(ctx: Ctx, date: string, today: string): Promise<{ rows: { o: Row; source: Source }[]; truncated: boolean }> {
  const day = dashed(date);
  const open = date === today ? await orderPages(ctx, { status: 'OPEN', from: day, to: day }) : { orders: [], truncated: false };
  const closed = await orderPages(ctx, { status: 'CLOSED', from: day, to: day, limit: PAGE_LIMIT });
  const kept = closed.orders.filter(hasFill);
  const ids = new Set(kept.map((o) => o.orderId));
  return {
    rows: [
      ...kept.map((o) => ({ o, source: 'closed' as const })),
      ...open.orders.filter((o) => hasFill(o) && !ids.has(o.orderId)).map((o) => ({ o, source: 'open' as const })),
    ],
    truncated: open.truncated || closed.truncated,
  };
}

/** 시각(ISO 8601)이 늦은 것부터. 읽을 수 없는 시각은 맨 뒤, 같으면 받은 차례 그대로 */
function newestFirst<T>(rows: T[], at: (r: T) => unknown): T[] {
  const ms = (r: T) => timeOf(at(r)) ?? Number.NEGATIVE_INFINITY;
  return [...rows].sort((a, b) => {
    const x = ms(a);
    const y = ms(b);
    return x === y ? 0 : x < y ? 1 : -1;
  });
}

/** 오늘(today, 한국 날짜 YYYYMMDD) 체결이 있는 주문 (fillsOfDay), 주문 시각이 늦은 것부터 */
export async function filledOrders(ctx: Ctx, today: string): Promise<OrderListResult> {
  const { rows, truncated } = await fillsOfDay(ctx, today, today);
  return { orders: newestFirst(rows, (r) => r.o.orderedAt).map((r) => orderRow(r.o, r.source)), truncated };
}

/**
 * 그 날짜(date, YYYYMMDD)의 체결 (fillsOfDay: 오늘이면 진행 중 주문도). 토스에는 체결 하나하나의 기록이 없어 한 줄이 체결이 있는 주문 하나다:
 * 체결 수량은 합계, 체결가는 평균, 시각은 마지막 체결 시각이고 그 시각이 늦은 것부터. 약정금액 합계·체결번호·주문유형·원주문번호·거래소는 null
 */
export async function fillsOn(ctx: Ctx, date: string, today: string): Promise<FillsOnResult> {
  const { rows, truncated } = await fillsOfDay(ctx, date, today);
  return {
    date,
    totals: { buyAmount: null, sellAmount: null, amount: null },
    orders: newestFirst(rows, (r) => asRow(r.o.execution).filledAt).map(({ o }): FillRow => {
      const s = statusOf(o);
      return {
        orderNo: String(o.orderId ?? ''),
        fillNo: null,
        code: String(o.symbol ?? ''),
        name: null,
        side: sideOf(o.side),
        orderType: null,
        orderQty: s.orderQty,
        orderPrice: decimal(o.price),
        filledQty: s.filledQty,
        filledPrice: s.filledPrice,
        time: kstTime(asRow(o.execution).filledAt),
        originalOrderNo: null,
        exchange: null,
        ...usdOf(o),
      };
    }),
    truncated,
  };
}
