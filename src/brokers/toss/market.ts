/**
 * 토스 시세: 종목 시세·검색·상장 정보·차트·호가·지수 (조회만, 계좌 헤더 없음).
 * 결과 모양은 src/brokers/results.ts (키움과 같은 모양). 토스가 같은 뜻으로 주지 않는 값은 null 이고 지어내지 않는다.
 * 예외는 종목·지수 시세의 전일대비·등락률 하나: 현재가 시각과 최근 일봉 두 개로 전일 종가를 고른다 (dailyQuote).
 * 숫자는 10진 문자열로 오고(아니면 null), 시각은 오프셋이 붙은 ISO 8601 이라 한국 시각으로 바꾼다.
 * 통화는 토스의 답(currency)으로 정한다: 원화(KRW)와 달러(USD)만 다루고 그 밖의 통화는 400 이다.
 * 달러 답에는 currency: "USD" 를 붙인다 (원화 답에는 붙이지 않는다: 값이 원으로 읽히지 않게).
 * 달러 종목의 날짜는 미국 거래일이다 (US_DAYS).
 */

import { InputError, kstDate, type ChartQuery } from '../../input.ts';
import type { User } from '../../store.ts';
import type {
  DailyChartRow, IndexChartResult, IndexInfoResult, IntradayChartRow, ListedStockResult, OrderbookLevel, OrderbookResult,
  SearchStocksResult, StockChartResult, StockInfoResult, StockProfileResult,
} from '../results.ts';
import { matchStocks } from '../search.ts';
import type { TossClient, TossGroup } from './client.ts';
import { unreadable } from './errors.ts';
import type { TossCreds } from './index.ts';

export interface MarketCtx {
  client: TossClient;
  user: User;
  creds: TossCreds;
}

type Row = Record<string, unknown>;

const PRICES = '/api/v1/prices';
const CANDLES = '/api/v1/candles';
const ORDERBOOK = '/api/v1/orderbook';
const STOCKS = '/api/v1/stocks';
const STOCKS_ALL = '/api/v1/stocks/all';
const INDICATOR_PRICES = '/api/v1/market-indicators/prices';

function get(ctx: MarketCtx, group: TossGroup, path: string, query: Record<string, string>): Promise<unknown> {
  return ctx.client.call<unknown>(ctx.user.id, ctx.creds, group, { method: 'GET', path, query });
}

export const asRow = (v: unknown): Row => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Row) : {});

const DECIMAL = /^[+-]?\d+(\.\d+)?$/;

/** 토스 10진 문자열 → 숫자. 10진 모양이 아니면 null (빈 값·지수 표기·16진은 숫자로 읽지 않는다) */
export function decimal(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string' || !DECIMAL.test(v)) return null;
  const n = Number(v);
  return n === 0 ? 0 : n; // "-0" → 0
}

/** ms → 한국 시각 YYYYMMDDHHMMSS */
export const kstStamp = (ms: number) => new Date(ms + 9 * 3600_000).toISOString().replace(/[-:T]/g, '').slice(0, 14);

/** ISO 8601 시각 → ms. 읽을 수 없으면 null */
export function timeOf(v: unknown): number | null {
  const ms = typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isFinite(ms) ? ms : null;
}

export type Money = 'KRW' | 'USD';

/** 토스 답의 통화. 원화·달러가 아니면 400 (토스는 통화가 늘 수 있다고 한다) */
export function moneyOf(currency: unknown, code: string): Money {
  if (currency === 'KRW' || currency === 'USD') return currency;
  throw new InputError(`${code} 의 통화(${String(currency)})는 이 서버가 다루지 않습니다. 원화와 달러 종목만 조회합니다.`);
}

/** 달러 답에만 붙이는 칸 */
const usd = (money: Money) => (money === 'USD' ? { currency: 'USD' } : {});

/** 여러 심볼을 받는 조회의 답(배열)에서 그 심볼의 줄. 없으면 400 (notFound 메시지) */
function rowOf(result: unknown, symbol: string, notFound: string): Row {
  if (!Array.isArray(result)) throw unreadable(200);
  const row = result.map(asRow).find((r) => r.symbol === symbol);
  if (!row) throw new InputError(notFound);
  return row;
}

const stockNotFound = (code: string) => `토스증권에서 ${code} 을(를) 찾지 못했습니다. 종목코드를 확인하세요.`;

// ── 종목 시세 ─────────────────────────────────────────

interface Candle {
  ms: number;
  c: Row;
}

/** 통화마다 날짜(YYYYMMDD)를 읽는 법: 시각이 속한 거래일과 일봉의 거래일 */
interface DayRule {
  of: (ms: number) => string;
  candle: (x: Candle) => string | null;
}

const KR_DAYS: DayRule = { of: kstDate, candle: (x) => kstDate(x.ms) };

/**
 * 미국 거래일. 토스의 미국 장 달력(market-calendar/US)에서 거래일 D 는 한국 시각 D일 09:00 무렵의 데이마켓으로 시작해
 * 다음 날 아침의 애프터마켓으로 끝난다. 한국 시각에서 9시간을 뺀 날짜(= UTC 날짜)가 그 거래일이다.
 * 일봉의 시각은 "현지 자정" 인데 어느 오프셋으로 오는지 명세에 예시가 없어, 봉에 적힌 날짜를 그대로 거래일로 읽는다
 */
const US_DAYS: DayRule = {
  of: (ms) => new Date(ms).toISOString().slice(0, 10).replace(/-/g, ''),
  candle: (x) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})T/.exec(String(x.c.timestamp));
    return m ? m[1] + m[2] + m[3] : null;
  },
};

const daysOf = (money: Money) => (money === 'USD' ? US_DAYS : KR_DAYS);

/** 캔들 한 쪽. 봉마다 시각을 읽을 수 있어야 한다 (아니면 읽을 수 없는 답) */
function readCandles(result: unknown): { candles: Candle[]; nextBefore: string | null } {
  const r = asRow(result);
  if (!Array.isArray(r.candles)) throw unreadable(200);
  const candles = r.candles.map((x) => {
    const c = asRow(x);
    const ms = timeOf(c.timestamp);
    if (ms === null) throw unreadable(200);
    return { ms, c };
  });
  return { candles, nextBefore: typeof r.nextBefore === 'string' && r.nextBefore !== '' ? r.nextBefore : null };
}

/** 10진 값들의 소수 자릿수 중 가장 큰 것 ("2812.45" → 2) */
export const decimalPlaces = (...vs: unknown[]) => Math.max(0, ...vs.map((v) => {
  const s = String(v);
  return s.includes('.') ? s.length - s.indexOf('.') - 1 : 0;
}));

/**
 * 현재가 줄(lastPrice, timestamp)과 최근 일봉 두 개(최신 것부터)에서 시세 값. 전일 종가는 현재가 시각의 날짜로 고른다
 * (원화는 한국 날짜, 달러는 미국 거래일: days):
 * - 최신 봉과 같은 날이면 앞(오래된) 봉의 종가
 * - 최신 봉보다 뒤의 날이면 (예: 다음 날 08:10 의 NXT 가격) 최신 봉의 종가. 이때 오늘 값(todays)은 null
 * - 시각이 없거나 읽을 수 없으면, 또는 최신 봉보다 앞의 날이면 전일 종가를 정할 수 없어 전일대비·등락률 null
 * 전일대비 = 현재가 − 전일 종가 (두 값의 소수 자릿수로 반올림해 부동소수 오차를 없앤다), 등락률 = 전일대비 ÷ 전일 종가 × 100 (소수 둘째 자리).
 * todays = 최신 봉이 오늘(nowMs 의 날짜)일 때만 그 봉, 아니면 null (오늘의 시가·고가·저가·거래량)
 */
function dailyQuote(row: Row, candles: Candle[], nowMs: number, days: DayRule = KR_DAYS) {
  const today = days.of(nowMs);
  const price = decimal(row.lastPrice);
  const priceMs = timeOf(row.timestamp);
  const priceDay = priceMs === null ? null : days.of(priceMs);
  const newestDay = candles.length > 0 ? days.candle(candles[0]) : null;
  const later = priceDay !== null && newestDay !== null && priceDay > newestDay;
  const prev = later ? candles[0] : priceDay !== null && priceDay === newestDay ? candles[1] : undefined;
  const prevRaw = prev?.c.closePrice ?? null;
  const prevClose = decimal(prevRaw);
  const change = price !== null && prevClose !== null ? Number((price - prevClose).toFixed(decimalPlaces(row.lastPrice, prevRaw))) : null;
  return {
    price,
    change,
    changeRate: change !== null && prevClose ? Math.round((change / prevClose) * 10_000) / 100 : null,
    todays: !later && newestDay === today ? candles[0].c : null,
  };
}

/**
 * 현재가(prices)와 종목 정보(stocks, 종목명)를 함께 부르고, 그다음 최근 일봉 두 개(candles). 셋 중 하나라도 실패하면
 * 전체가 그 오류로 실패한다. 전일대비·등락률과 오늘 값은 dailyQuote. stocks 에 그 종목 줄이 없으면 종목명만 null
 */
export async function stockInfo(ctx: MarketCtx, code: string, nowMs: number): Promise<StockInfoResult> {
  const [prices, stocks] = await Promise.all([
    get(ctx, 'MARKET_DATA', PRICES, { symbols: code }),
    get(ctx, 'STOCK', STOCKS, { symbols: code }),
  ]);
  const p = rowOf(prices, code, stockNotFound(code));
  const money = moneyOf(p.currency, code);
  if (!Array.isArray(stocks)) throw unreadable(200);
  const name = stocks.map(asRow).find((r) => r.symbol === code)?.name;
  const { candles } = readCandles(await get(ctx, 'MARKET_DATA_CHART', CANDLES, { symbol: code, interval: '1d', count: '2' }));
  const { price, change, changeRate, todays } = dailyQuote(p, candles, nowMs, daysOf(money));
  return {
    code,
    name: typeof name === 'string' ? name : null,
    price,
    change,
    changeRate,
    volume: todays ? decimal(todays.volume) : null,
    open: todays ? decimal(todays.openPrice) : null,
    high: todays ? decimal(todays.highPrice) : null,
    low: todays ? decimal(todays.lowPrice) : null,
    upperLimit: null,
    lowerLimit: null,
    high250: null,
    low250: null,
    marketCap: null,
    per: null,
    pbr: null,
    eps: null,
    roe: null,
    sales: null,
    operatingProfit: null,
    netIncome: null,
    ...usd(money),
  };
}

// ── 호가 ─────────────────────────────────────────────

/** 호가. 가격이 없는 단계는 빼고, 매도는 싼 것부터·매수는 비싼 것부터 10단계까지. 잔량 합계는 토스가 주지 않아 null */
export async function orderbook(ctx: MarketCtx, code: string): Promise<OrderbookResult> {
  const r = asRow(await get(ctx, 'MARKET_DATA', ORDERBOOK, { symbol: code }));
  const money = moneyOf(r.currency, code);
  const levels = (list: unknown, ascending: boolean): OrderbookLevel[] =>
    (Array.isArray(list) ? list : [])
      .map((x) => ({ price: decimal(asRow(x).price), qty: decimal(asRow(x).volume) }))
      .filter((l): l is { price: number; qty: number | null } => l.price !== null && l.price > 0)
      .sort((a, b) => (ascending ? a.price - b.price : b.price - a.price))
      .slice(0, 10);
  const ms = timeOf(r.timestamp);
  return {
    code,
    time: ms === null ? null : kstStamp(ms).slice(8),
    asks: levels(r.asks, true),
    bids: levels(r.bids, false),
    totalAskQty: null,
    totalBidQty: null,
    ...usd(money),
  };
}

// ── 종목 상장 정보 ─────────────────────────────────────

/** 시장 이름은 검색 결과와 같은 말로 (미국 시장은 토스의 이름 그대로). 그 밖의 시장 코드(KR_ETC, US_ETC 등)는 이름이 없어 null */
const MARKET_NAMES: Record<string, string> = { KOSPI: '코스피', KOSDAQ: '코스닥', NASDAQ: 'NASDAQ', NYSE: 'NYSE', AMEX: 'AMEX' };
const marketName = (market: unknown) => (typeof market === 'string' && Object.hasOwn(MARKET_NAMES, market) ? MARKET_NAMES[market] : null);

/**
 * 종목 기본 정보(stocks): 종목명, 시장, 상장일. 종목 상태·감리구분·투자유의는 같은 뜻의 값이 없고,
 * 토스의 sharesOutstanding 은 발행주식수라 상장주식수(listedShares)가 아니어서 null
 */
export async function stockProfile(ctx: MarketCtx, code: string): Promise<StockProfileResult> {
  const s = rowOf(await get(ctx, 'STOCK', STOCKS, { symbols: code }), code, stockNotFound(code));
  const money = moneyOf(s.currency, code);
  const market = marketName(s.market);
  const listDate = typeof s.listDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s.listDate) ? s.listDate.replace(/-/g, '') : null;
  return {
    code,
    name: String(s.name ?? ''),
    market,
    state: null,
    auditInfo: null,
    listedShares: null,
    listedDate: listDate,
    lastPrice: null,
    orderWarning: null,
    ...usd(money),
  };
}

// ── 종목 검색 ─────────────────────────────────────────

/** stocks/all 의 시장과 검색 결과의 시장 이름. ETF 는 시장과 상관없이 "ETF" (키움 검색과 같다) */
const LIST_MARKETS = [
  { market: 'KOSPI', name: '코스피' },
  { market: 'KOSDAQ', name: '코스닥' },
];
/** 두 시장의 목록. complete = 두 시장 모두 한 종목 이상 받았다 (하나라도 비었으면 그날 목록으로 두지 않는다) */
async function downloadList(ctx: MarketCtx): Promise<{ items: ListedStockResult[]; complete: boolean }> {
  const byCode = new Map<string, ListedStockResult>();
  let complete = true;
  // 차례로 받는다 (STOCK_ALL 은 초당 1회)
  for (const m of LIST_MARKETS) {
    const rows = await get(ctx, 'STOCK_ALL', STOCKS_ALL, { market: m.market });
    if (!Array.isArray(rows)) throw unreadable(200);
    let got = 0;
    for (const r of rows.map(asRow)) {
      const code = typeof r.symbol === 'string' ? r.symbol.trim() : '';
      if (!code) continue;
      byCode.set(code, { code, name: String(r.name ?? '').trim(), market: r.securityType === 'ETF' ? 'ETF' : m.name });
      got += 1;
    }
    if (got === 0) complete = false;
  }
  return { items: [...byCode.values()], complete };
}

/**
 * 검색용 코스피·코스닥 종목 목록. 사용자마다 따로 두고(토스 데이터는 사용자끼리 나누지 않는다) 한국 날짜가 바뀌면 다시 받는다.
 * 같은 사용자가 동시에 처음 검색해도 한 번만 받는다. 실패한 목록, 한 시장이라도 빈 목록, dropUser 뒤에 도착한 목록은 두지 않는다
 */
export class TossStockList {
  private readonly now: () => number;
  private readonly lists = new Map<string, { day: string; items: ListedStockResult[] }>();
  private readonly flights = new Map<string, { day: string; promise: Promise<ListedStockResult[]> }>();

  constructor(now: () => number) {
    this.now = now;
  }

  items(ctx: MarketCtx): Promise<ListedStockResult[]> {
    const userId = ctx.user.id;
    const day = kstDate(this.now());
    const known = this.lists.get(userId);
    if (known?.day === day) return Promise.resolve(known.items);
    const flying = this.flights.get(userId);
    if (flying?.day === day) return flying.promise;
    let promise!: Promise<ListedStockResult[]>;
    promise = (async () => {
      try {
        const { items, complete } = await downloadList(ctx);
        if (this.flights.get(userId)?.promise === promise && complete) this.lists.set(userId, { day, items });
        return items;
      } finally {
        if (this.flights.get(userId)?.promise === promise) this.flights.delete(userId);
      }
    })();
    this.flights.set(userId, { day, promise });
    return promise;
  }

  drop(userId: string): void {
    this.lists.delete(userId);
    this.flights.delete(userId);
  }
}

/** 미국 티커처럼 생긴 검색어 (영문 1~5자, 뒤에 .B 나 -A 같은 꼬리) */
const TICKER_SHAPED = /^[A-Za-z]{1,5}([.-][A-Za-z]{1,2})?$/;

/** 검색어가 미국 종목의 티커면 그 종목 한 줄. 아니거나(원화 종목, 없는 심볼) 토스가 실패하면 null: 국내 검색 결과는 그대로 나간다 */
async function usStockByTicker(ctx: MarketCtx, q: string): Promise<ListedStockResult | null> {
  if (!TICKER_SHAPED.test(q)) return null;
  const symbol = q.toUpperCase();
  try {
    const rows = await get(ctx, 'STOCK', STOCKS, { symbols: symbol });
    const s = (Array.isArray(rows) ? rows : []).map(asRow).find((r) => r.symbol === symbol);
    return s && s.currency === 'USD' ? { code: symbol, name: String(s.name ?? '').trim(), market: marketName(s.market) ?? 'US' } : null;
  } catch {
    return null;
  }
}

/**
 * 이름 일부(대소문자 무시) 또는 종목코드가 같은 것. 코드나 이름이 똑같은 것을 앞에, 최대 20개 (키움과 같은 규칙: src/brokers/search.ts).
 * 미국 종목은 목록을 받지 않고(시장마다 수천 건) 티커가 같은 종목 하나만 맨 앞에 넣는다
 */
export async function searchStocks(ctx: MarketCtx, list: TossStockList, q: string): Promise<SearchStocksResult> {
  const found = matchStocks(await list.items(ctx), q);
  const us = await usStockByTicker(ctx, q);
  return us ? { ...found, items: [us, ...found.items.slice(0, 19)], truncated: found.truncated || found.items.length > 19 } : found;
}

// ── 차트 ─────────────────────────────────────────────

const CANDLE_PAGE_MAX = 200;
const CHART_MAX_CALLS = 4;

/** 기준일 YYYYMMDD → 그날 끝 (한국 시각) */
const endOfDay = (d: string) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}T23:59:59+09:00`;

/**
 * before / nextBefore 로 쪽을 넘기며 q.count 개를 모은다 (최신 것부터, 많아야 4번).
 * 토스의 before 는 그 시각을 포함하고 nextBefore 가 받은 마지막 봉의 시각과 같을 수 있어, 이어지는 쪽은 한 개 더 달라고 하고
 * 이미 받은 봉보다 오래된 봉만 담는다. code 를 주면 봉의 통화를 읽고 (종목 차트), 봉마다 통화가 같아야 한다 (아니면 읽을 수 없는 답).
 * truncated = 토스에 더 있는데(nextBefore) 호출 한도에 닿았거나 nextBefore 가 그대로라 멈춤
 */
async function pagedCandles(
  ctx: MarketCtx, group: TossGroup, path: string, base: Record<string, string>, q: ChartQuery, code: string | null,
): Promise<{ list: Candle[]; truncated: boolean; money: Money }> {
  const list: Candle[] = [];
  let money: Money | null = null;
  let before = q.date === null ? null : endOfDay(q.date);
  for (let call = 0; call < CHART_MAX_CALLS; call += 1) {
    const count = Math.min(CANDLE_PAGE_MAX, q.count - list.length + (list.length > 0 ? 1 : 0));
    const query: Record<string, string> = { ...base, interval: q.period === 'minute' ? '1m' : '1d', count: String(count) };
    if (before !== null) query.before = before;
    const page = readCandles(await get(ctx, group, path, query));
    for (const x of page.candles) {
      if (code !== null) {
        const m = moneyOf(x.c.currency, code);
        if (money !== null && m !== money) throw unreadable(200);
        money = m;
      }
      if (list.length === 0 || x.ms < list[list.length - 1].ms) list.push(x);
    }
    if (list.length >= q.count) return { list: list.slice(0, q.count), truncated: false, money: money ?? 'KRW' };
    if (page.nextBefore === null) return { list, truncated: false, money: money ?? 'KRW' };
    if (page.nextBefore === before) return { list, truncated: true, money: money ?? 'KRW' };
    before = page.nextBefore;
  }
  return { list, truncated: true, money: money ?? 'KRW' };
}

/**
 * 키움 차트와 같은 한 줄. 분은 time(YYYYMMDDHHMMSS, 봉이 시작한 한국 시각), 일은 date(YYYYMMDD, 그 통화의 거래일)와 거래대금 null.
 * startMs = 분봉이 시작한 시각 (봉의 timestamp 가 끝 시각인 차트는 호출하는 쪽이 1분을 뺀다)
 */
function chartRow(x: Candle, intraday: boolean, startMs: number, volume: number | null, days: DayRule = KR_DAYS): IntradayChartRow | DailyChartRow {
  const candle = { open: decimal(x.c.openPrice), high: decimal(x.c.highPrice), low: decimal(x.c.lowPrice), close: decimal(x.c.closePrice), volume };
  if (intraday) return { time: kstStamp(startMs), ...candle };
  const date = days.candle(x);
  if (date === null) throw unreadable(200);
  return { date, ...candle, amount: null };
}

/** 토스 종목 1분봉의 timestamp 는 봉 끝 시각 (봉 = [timestamp − 1분, timestamp)) */
const MINUTE_MS = 60_000;

/**
 * 종목 차트: 1분봉(minute:1)·일봉(day)만 온다 (라우트가 기능 표로 거른다). adjusted 는 보내지 않는다 (토스 기본 = 수정주가).
 * 분봉의 time 은 봉 시작이라 토스 timestamp 에서 1분을 뺀다 (쪽 넘기기의 before / nextBefore 는 토스 값 그대로)
 */
export async function stockChart(ctx: MarketCtx, code: string, q: ChartQuery): Promise<StockChartResult> {
  const { list, truncated, money } = await pagedCandles(ctx, 'MARKET_DATA_CHART', CANDLES, { symbol: code }, q, code);
  const intraday = q.period === 'minute';
  const rows = list.map((x) => chartRow(x, intraday, x.ms - MINUTE_MS, decimal(x.c.volume), daysOf(money)));
  return { code, period: q.period, unit: q.unit, rows, truncated, ...usd(money) };
}

// ── 지수 ─────────────────────────────────────────────

/** 공개 API 의 지수 코드 → 토스 시장 지표 심볼 (카탈로그의 코스피·코스닥 종합지수) */
const INDEXES: Record<string, { symbol: string; name: string }> = {
  '001': { symbol: 'KOSPI', name: '코스피' },
  '101': { symbol: 'KOSDAQ', name: '코스닥' },
};

export function parseIndexCode(raw: string): string {
  const code = raw.trim();
  if (!Object.hasOwn(INDEXES, code)) throw new InputError('업종 지수 코드는 001(코스피) 또는 101(코스닥) 입니다.');
  return code;
}

const indicatorCandles = (symbol: string) => `/api/v1/market-indicators/${symbol}/candles`;

/**
 * 지수 현재가(market-indicators/prices), 그다음 최근 일봉 두 개 (둘 중 하나라도 실패하면 전체가 그 오류로 실패).
 * 전일대비·등락률과 오늘의 시가·고가·저가는 종목 시세와 같은 규칙(dailyQuote). 거래량은 단위가 적혀 있지 않고
 * 거래대금·종목 수는 토스가 주지 않아 null
 */
export async function indexInfo(ctx: MarketCtx, code: string, nowMs: number): Promise<IndexInfoResult> {
  const index = INDEXES[code];
  const notFound = `토스증권에서 ${index.name} 지수(${index.symbol}) 현재가를 받지 못했습니다.`;
  const r = rowOf(await get(ctx, 'MARKET_INDICATOR', INDICATOR_PRICES, { symbols: index.symbol }), index.symbol, notFound);
  const { candles } = readCandles(await get(ctx, 'MARKET_INDICATOR_CHART', indicatorCandles(index.symbol), { interval: '1d', count: '2' }));
  const { price, change, changeRate, todays } = dailyQuote(r, candles, nowMs);
  return {
    code,
    name: index.name,
    price,
    change,
    changeRate,
    open: todays ? decimal(todays.openPrice) : null,
    high: todays ? decimal(todays.highPrice) : null,
    low: todays ? decimal(todays.lowPrice) : null,
    volume: null,
    amount: null,
    rising: null,
    unchanged: null,
    falling: null,
    upperLimit: null,
    lowerLimit: null,
  };
}

/** 지수 차트. 시장 지표 1분봉의 timestamp 는 이미 봉 시작이라 그대로. 토스 시장 지표의 거래량은 단위가 적혀 있지 않아 null */
export async function indexChart(ctx: MarketCtx, code: string, q: ChartQuery): Promise<IndexChartResult> {
  const index = INDEXES[code];
  const { list, truncated } = await pagedCandles(ctx, 'MARKET_INDICATOR_CHART', indicatorCandles(index.symbol), {}, q, null);
  const intraday = q.period === 'minute';
  return { code, name: index.name, period: q.period, unit: q.unit, rows: list.map((x) => chartRow(x, intraday, x.ms, null)), truncated };
}
