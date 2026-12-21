/**
 * 증권사와 상관없는 입력 읽기: 종목코드·날짜·차트 질의·주문 본문. 증권사마다 다른 표(차트 기간·단위)는 받아서 쓴다.
 */

import type { OrderType } from './audit.ts';

export class InputError extends Error {}

const CODE_RE = /^[0-9A-Z]{6}$/;

export function parseCode(raw: string): string {
  const code = raw.trim().toUpperCase();
  if (!CODE_RE.test(code)) throw new InputError('종목코드는 6자리여야 합니다 (예: 005930).');
  return code;
}

/** 미국 티커: 영문 1~5자, 뒤에 .B 나 -A 같은 꼬리 */
const TICKER_RE = /^[A-Z]{1,5}([.-][A-Z]{1,2})?$/;

/** 미국 티커 모양인가 (parseSymbol 이 읽은 값에 쓴다) */
export const isTicker = (code: string) => TICKER_RE.test(code);

/**
 * 종목: 6자리 종목코드, 또는 us 가 참일 때(그 사용자의 증권사가 그 기능에서 미국 종목을 할 때) 미국 티커.
 * 티커를 받지 않는 곳은 parseCode 를 그대로 쓴다
 */
export function parseSymbol(raw: string, us: boolean): string {
  if (!us) return parseCode(raw);
  const code = raw.trim().toUpperCase();
  if (!CODE_RE.test(code) && !TICKER_RE.test(code)) throw new InputError('종목코드는 6자리(예: 005930)이거나 미국 티커(예: NVDA)여야 합니다.');
  return code;
}

/** 한국 날짜 YYYYMMDD */
export function kstDate(ms: number): string {
  return new Date(ms + 9 * 3600_000).toISOString().slice(0, 10).replace(/-/g, '');
}

/** 숫자 문자열만 정수로. 없으면 null, 형식이 틀리면 InputError */
export function intParam(raw: string | undefined, message: string): number | null {
  if (raw === undefined || raw === '') return null;
  if (!/^\d{1,9}$/.test(raw)) throw new InputError(message);
  return Number(raw);
}

export type Query = Record<string, string | undefined>;

export const str = (v: unknown) => String(v ?? '').trim();

/** 선택 날짜 YYYYMMDD. 없으면 null */
export function dateParam(raw: string | undefined, name: string): string | null {
  if (raw === undefined || raw === '') return null;
  if (!/^\d{8}$/.test(raw)) throw new InputError(`날짜(${name})는 YYYYMMDD 8자리입니다 (예: 20260105).`);
  return raw;
}

export function periodParams(q: Query, today: string, defaultFrom: string | null) {
  const from = dateParam(q.from, 'from') ?? defaultFrom;
  if (from === null) throw new InputError('시작일 from(YYYYMMDD)을 넣으세요.');
  const to = dateParam(q.to, 'to') ?? today;
  if (from > to) throw new InputError('시작일(from)이 종료일(to)보다 늦습니다.');
  return { from, to };
}

/** 표에 있는 이름만 받는다. 없으면 기본값 */
export function choice<T extends string>(raw: string | undefined, allowed: readonly T[], def: T, name: string): T {
  if (raw === undefined || raw === '') return def;
  if (!(allowed as readonly string[]).includes(raw)) throw new InputError(`${name} 값은 ${allowed.join(', ')} 중 하나입니다.`);
  return raw as T;
}

export function parseSearchQuery(raw: string | undefined): string {
  const q = (raw ?? '').trim();
  if (!q) throw new InputError('검색어 q 를 넣으세요 (종목 이름 일부나 6자리 종목코드, 예: 삼성전자).');
  if (q.length > 40) throw new InputError('검색어는 40자까지입니다.');
  return q;
}

// ── 차트 ─────────────────────────────────────────────

export type ChartPeriod = 'tick' | 'minute' | 'day' | 'week' | 'month' | 'year';

/** 공개 API 가 받는 차트 기간 (주식) */
export const STOCK_CHART_PERIODS: ChartPeriod[] = ['tick', 'minute', 'day', 'week', 'month', 'year'];
/** 공개 API 가 받는 차트 기간 (업종 지수) */
export const INDEX_CHART_PERIODS: ChartPeriod[] = ['day', 'minute'];
/** 틱·분 차트에서 고를 수 있는 단위 */
export const CHART_UNITS: Partial<Record<ChartPeriod, number[]>> = {
  tick: [1, 3, 5, 10, 30],
  minute: [1, 3, 5, 10, 15, 30, 45, 60],
};

const CHART_MAX_COUNT = 500;

export interface ChartQuery {
  period: ChartPeriod;
  /** 틱·분 차트의 단위. 일·주·월·년은 null */
  unit: number | null;
  count: number;
  /** 기준일 YYYYMMDD. 일·주·월·년은 없으면 오늘(KST), 분은 없으면 키움 기본(오늘), 틱은 받지 않음 */
  date: string | null;
}

/** units: 틱·분 차트에서 고를 수 있는 단위 표 (증권사마다 다르다) */
export function parseChartQuery(
  q: Record<string, string | undefined>, periods: readonly ChartPeriod[], today: string, units: Partial<Record<ChartPeriod, readonly number[]>>,
): ChartQuery {
  const period = q.period as ChartPeriod;
  if (!periods.includes(period)) throw new InputError(`period 는 ${periods.join(', ')} 중 하나입니다.`);
  const periodUnits = units[period];
  const rawUnit = intParam(q.unit, 'unit 은 숫자입니다.');
  if (!periodUnits && rawUnit !== null) throw new InputError('unit 은 tick(틱), minute(분) 차트에만 씁니다.');
  const unit = periodUnits ? (rawUnit ?? 1) : null;
  if (periodUnits && !periodUnits.includes(unit!)) {
    throw new InputError(`${period === 'tick' ? '틱' : '분'} 차트의 unit 은 ${periodUnits.join(', ')} 중 하나입니다.`);
  }
  const count = intParam(q.count, `count 는 1~${CHART_MAX_COUNT} 사이 정수입니다.`) ?? 60;
  if (count < 1 || count > CHART_MAX_COUNT) throw new InputError(`count 는 1~${CHART_MAX_COUNT} 사이 정수입니다.`);
  const date = q.date === undefined || q.date === '' ? null : q.date;
  if (date !== null && !/^\d{8}$/.test(date)) throw new InputError('date 는 YYYYMMDD 8자리입니다 (예: 20260105).');
  if (date !== null && period === 'tick') throw new InputError('틱 차트는 date 를 받지 않습니다 (당일 것만 나옴).');
  return { period, unit, count, date: date ?? (periodUnits ? null : today) };
}

export interface AvailableQuery {
  code: string;
  side: 'buy' | 'sell';
  price: number;
}

/**
 * 달러 가격: 0 보다 큰 수. 1달러 이상은 소수 둘째 자리까지, 1달러 미만은 넷째 자리까지 (미국 주식의 호가 단위).
 * 아니면 InputError
 */
export function dollarPrice(p: unknown): number {
  if (typeof p !== 'number' || !Number.isFinite(p) || p <= 0) {
    throw new InputError('미국 주식의 price 는 0 보다 큰 달러 값(숫자)입니다 (예: 185.5).');
  }
  const digits = p >= 1 ? 2 : 4;
  if (Number(p.toFixed(digits)) !== p) {
    throw new InputError(p >= 1
      ? '미국 주식의 달러 가격은 1달러 이상이면 소수 둘째 자리까지입니다 (예: 185.55).'
      : '미국 주식의 달러 가격은 1달러 미만이면 소수 넷째 자리까지입니다 (예: 0.1234).');
  }
  return p;
}

/** us: 그 사용자의 증권사가 이 기능에서 미국 종목을 하는가. 티커면 price 는 달러 값 (소수) */
export function parseAvailable(q: Record<string, string | undefined>, us = false): AvailableQuery {
  const code = parseSymbol(q.code ?? '', us);
  if (q.side !== 'buy' && q.side !== 'sell') throw new InputError("side 는 'buy'(매수) 또는 'sell'(매도) 입니다.");
  if (isTicker(code)) {
    const raw = q.price ?? '';
    return { code, side: q.side, price: dollarPrice(/^\d{1,9}(\.\d+)?$/.test(raw) ? Number(raw) : null) };
  }
  const p = intParam(q.price, 'price 는 1 이상의 정수(원)입니다.');
  if (p === null || p < 1) throw new InputError('price 는 1 이상의 정수(원)입니다.');
  return { code, side: q.side, price: p };
}

// ── 주문 ─────────────────────────────────────────────

export interface OrderInput {
  code: string;
  qty: number;
  type: OrderType;
  price: number | null;
  confirm: boolean;
  /** 매수·매도를 보낸 뒤 체결을 기다릴 최대 초. 0 이면 예전처럼 fillWaitsMs 로만 확인 */
  waitSec: number;
  /** 사용자가 1억원 이상 주문임을 확인했다 (본문 confirmHighValue 가 정확히 true). 토스만 쓰고 키움은 받아서 쓰지 않는다 */
  confirmHighValue: boolean;
  /** 미국 종목(티커) 주문일 때만 'USD': price 가 달러 값이다. 원화 주문에는 없다 */
  currency?: 'USD';
}

export function parseConfirm(v: unknown): boolean {
  if (v !== undefined && typeof v !== 'boolean') throw new InputError('confirm 은 true 또는 false 입니다.');
  return v === true;
}

/** confirm 과 같이 읽는다: 없으면 false, true 만 true, boolean 이 아니면 400 */
export function parseConfirmHighValue(v: unknown): boolean {
  if (v !== undefined && typeof v !== 'boolean') throw new InputError('confirmHighValue 는 true 또는 false 입니다.');
  return v === true;
}

const MAX_WAIT_SEC = 45;

function parseWaitSec(v: unknown): number {
  if (v === undefined) return 0;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > MAX_WAIT_SEC) throw new InputError(`waitSec 는 0~${MAX_WAIT_SEC} 초입니다.`);
  return v;
}

export const isPrice = (p: unknown): p is number => typeof p === 'number' && Number.isInteger(p) && p >= 1;

/** 공개 API 의 주문 유형: 한글 이름, 가격이 필요한가 */
export const ORDER_TYPE_INFO: Record<OrderType, { name: string; priced: boolean }> = {
  market: { name: '시장가', priced: false },
  limit: { name: '지정가', priced: true },
  'limit-ioc': { name: '지정가(IOC)', priced: true },
  best: { name: '최유리지정가', priced: false },
  'best-ioc': { name: '최유리지정가(IOC)', priced: false },
};

/** us: 그 사용자의 증권사가 미국 종목 주문을 하는가. 티커면 price 는 달러 값이고 답에 currency 'USD' 가 붙는다 */
export function parseOrder(body: unknown, us = false): OrderInput {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const code = parseSymbol(String(b.code ?? ''), us);
  const usd = isTicker(code);
  const qty = b.qty;
  if (typeof qty !== 'number' || !Number.isInteger(qty) || qty < 1) {
    throw new InputError('qty 는 1 이상의 정수여야 합니다.');
  }
  const type = b.type as OrderType;
  if (typeof type !== 'string' || !Object.hasOwn(ORDER_TYPE_INFO, type)) {
    throw new InputError("type 은 'market'(시장가), 'limit'(지정가), 'limit-ioc'(지정가 IOC), 'best'(최유리지정가), 'best-ioc'(최유리지정가 IOC) 중 하나입니다.");
  }
  const { name, priced } = ORDER_TYPE_INFO[type];
  const p = b.price;
  if (priced && usd) dollarPrice(p);
  else if (priced && !isPrice(p)) throw new InputError(`${name}(${type}) 주문에는 price(원, 정수)가 필요합니다.`);
  if (!priced && p !== undefined && p !== null) throw new InputError(`${name}(${type}) 주문에는 price 를 넣지 않습니다.`);
  // confirmHighValue 는 맨 뒤에 읽는다 (예전 칸들의 오류 순서는 그대로)
  return {
    code, qty, type, price: priced ? (p as number) : null, confirm: parseConfirm(b.confirm), waitSec: parseWaitSec(b.waitSec),
    confirmHighValue: parseConfirmHighValue(b.confirmHighValue),
    ...(usd ? { currency: 'USD' as const } : {}),
  };
}

// ── 취소·정정 ─────────────────────────────────────────

export type AmendAction = 'cancel' | 'modify';

export interface AmendInput {
  orderNo: string;
  code: string;
  /** 0 = 남은 수량 전부 */
  qty: number;
  /** 정정의 새 가격. 취소는 null */
  price: number | null;
  confirm: boolean;
}
