/**
 * 시세 기능 일곱 개와 계좌·주문 조회 여섯 개의 결과 모양 (키움·토스 공통). 키움 함수가 지금 돌려주는 모양이 기준이고,
 * 증권사가 같은 뜻으로 주지 않는 값은 null 이다 (단위와 뜻은 src/guide.ts 가 에이전트에게 알려 주는 것).
 */

import type { AvailableQuery, ChartPeriod } from '../input.ts';

/** GET /api/stocks/{code} */
export interface StockInfoResult {
  code: string;
  name: string | null;
  /** 현재가 (원) */
  price: number | null;
  /** 전일대비 (원, 부호 그대로) */
  change: number | null;
  /** 등락률 (%) */
  changeRate: number | null;
  /** 거래량 (주) */
  volume: number | null;
  open: number | null;
  high: number | null;
  low: number | null;
  upperLimit: number | null;
  lowerLimit: number | null;
  high250: number | null;
  low250: number | null;
  /** 시가총액 (억원) */
  marketCap: number | null;
  per: number | null;
  pbr: number | null;
  eps: number | null;
  roe: number | null;
  /** 매출액·영업이익·당기순이익 (억원) */
  sales: number | null;
  operatingProfit: number | null;
  netIncome: number | null;
  /** 통화. 달러 종목의 답에만 "USD" 가 온다 (없으면 원화) */
  currency?: string;
}

/** 검색 결과 한 줄. market 은 "코스피" | "코스닥" | "ETF", 미국 종목은 "NASDAQ" | "NYSE" | "AMEX" | "US" */
export interface ListedStockResult {
  code: string;
  name: string;
  market: string;
}

/** GET /api/stocks/search */
export interface SearchStocksResult {
  query: string;
  items: ListedStockResult[];
  truncated: boolean;
}

/** GET /api/stocks/{code}/profile */
export interface StockProfileResult {
  code: string;
  name: string;
  /** 시장 이름 (이름을 모르는 시장이면 null) */
  market: string | null;
  /** 종목 상태 (키움: 표시들을 | 로 이은 글자. 같은 뜻의 값이 없는 증권사는 null) */
  state: string | null;
  /** 감리구분 */
  auditInfo: string | null;
  /** 상장주식수 */
  listedShares: number | null;
  /** 상장일 YYYYMMDD */
  listedDate: string | null;
  /** 전일종가 (원) */
  lastPrice: number | null;
  /** 투자유의 구분 */
  orderWarning: string | null;
  /** 통화. 달러 종목의 답에만 "USD" 가 온다 (없으면 원화) */
  currency?: string;
}

/** 틱·분 차트 한 줄. time 은 YYYYMMDDHHMMSS (한국 시각) */
export interface IntradayChartRow {
  time: string;
  open: number | null;
  high: number | null;
  low: number | null;
  close: number | null;
  volume: number | null;
}

/** 일·주·월·년 차트 한 줄. date 는 YYYYMMDD, amount 는 거래대금 (백만원) */
export interface DailyChartRow {
  date: string;
  open: number | null;
  high: number | null;
  low: number | null;
  close: number | null;
  volume: number | null;
  amount: number | null;
}

/** GET /api/stocks/{code}/chart. rows 는 최신 것부터 */
export interface StockChartResult {
  code: string;
  period: ChartPeriod;
  unit: number | null;
  rows: Array<IntradayChartRow | DailyChartRow>;
  /** count 를 다 채우지 못하고 쪽수 한도로 멈춤 */
  truncated: boolean;
  /** 통화. 달러 종목의 답에만 "USD" 가 온다 (없으면 원화) */
  currency?: string;
}

/** 호가 한 단계 */
export interface OrderbookLevel {
  price: number | null;
  qty: number | null;
}

/** GET /api/stocks/{code}/orderbook */
export interface OrderbookResult {
  code: string;
  /** 호가 시각 HHMMSS */
  time: string | null;
  /** 매도호가, 싼 것부터 */
  asks: OrderbookLevel[];
  /** 매수호가, 비싼 것부터 */
  bids: OrderbookLevel[];
  totalAskQty: number | null;
  totalBidQty: number | null;
  /** 통화. 달러 종목의 답에만 "USD" 가 온다 (없으면 원화) */
  currency?: string;
}

/** GET /api/index/{code} */
export interface IndexInfoResult {
  code: string;
  name: string;
  /** 지수 */
  price: number | null;
  change: number | null;
  /** 등락률 (%) */
  changeRate: number | null;
  open: number | null;
  high: number | null;
  low: number | null;
  /** 거래량 (천주) */
  volume: number | null;
  /** 거래대금 (백만원) */
  amount: number | null;
  /** 종목 수 */
  rising: number | null;
  unchanged: number | null;
  falling: number | null;
  upperLimit: number | null;
  lowerLimit: number | null;
}

/** GET /api/index/{code}/chart. 주식 차트와 같은 모양에 지수 이름 */
export interface IndexChartResult extends StockChartResult {
  name: string;
}

// ── 계좌·주문 조회 ─────────────────────────────────────

/** 잔고 합계 (원). profitRate 는 % */
export interface BalanceTotals {
  purchase: number | null;
  evaluation: number | null;
  profit: number | null;
  profitRate: number | null;
  /** 추정예탁자산 */
  estimatedAssets: number | null;
}

/** 보유 종목 한 줄. 금액은 원, profitRate 는 % */
export interface Holding {
  code: string;
  name: string;
  qty: number | null;
  /** 매매가능수량 */
  sellableQty: number | null;
  avgPrice: number | null;
  price: number | null;
  evalAmount: number | null;
  profit: number | null;
  profitRate: number | null;
  /** 통화. 달러 값의 답에만 "USD" 가 온다 (없으면 원화) */
  currency?: string;
}

/** GET /api/balance */
export interface BalanceResult {
  totals: BalanceTotals;
  holdings: Holding[];
  /** 쪽수 한도로 일부만 가져옴 */
  truncated: boolean;
  /** 달러 보유분의 합계 (매입·평가·손익, 달러). 달러 보유분이 없으면 오지 않는다 */
  usdTotals?: { purchase: number | null; evaluation: number | null; profit: number | null };
}

/** GET /api/orders/available. 요청 값(code, side, price)에 금액(원)·수량 */
export interface AvailableResult extends AvailableQuery {
  orderableCash: number | null;
  deposit: number | null;
  d2Deposit: number | null;
  orderableQty: number | null;
  withdrawable: number | null;
  /** 통화. 달러 값의 답에만 "USD" 가 온다 (없으면 원화) */
  currency?: string;
}

/** 미체결·오늘 체결 한 줄 */
export interface OrderRow {
  orderNo: string;
  code: string;
  name: string | null;
  /** "buy" | "sell" | null */
  side: string | null;
  /** 증권사의 주문상태 글자 그대로 */
  status: string | null;
  orderQty: number | null;
  orderPrice: number | null;
  filledQty: number | null;
  filledPrice: number | null;
  remainingQty: number | null;
  /** 주문 시각 HHMMSS */
  time: string | null;
  /** 정정·취소의 원주문 */
  originalOrderNo: string | null;
  /** 통화. 달러 값의 답에만 "USD" 가 온다 (없으면 원화) */
  currency?: string;
}

/** GET /api/orders/open, GET /api/orders/filled */
export interface OrderListResult {
  orders: OrderRow[];
  truncated: boolean;
}

/** 지난 날짜 체결 한 줄 (키움: 체결 하나, 토스: 체결이 있는 주문 하나) */
export interface FillRow {
  orderNo: string;
  fillNo: string | null;
  code: string;
  name: string | null;
  side: string | null;
  orderType: string | null;
  orderQty: number | null;
  orderPrice: number | null;
  filledQty: number | null;
  filledPrice: number | null;
  /** 체결 시각 HHMMSS */
  time: string | null;
  originalOrderNo: string | null;
  exchange: string | null;
  /** 통화. 달러 값의 답에만 "USD" 가 온다 (없으면 원화) */
  currency?: string;
}

/** GET /api/orders/filled?date=YYYYMMDD (오늘이 아닌 날) */
export interface FillsOnResult {
  date: string;
  /** 약정금액 (원) */
  totals: { buyAmount: number | null; sellAmount: number | null; amount: number | null };
  orders: FillRow[];
  truncated: boolean;
}

/** 주문 상태 (주문 상태와 체결 확인의 공통 말). 키움은 open, partial, filled, notFound 만 쓴다 */
export type OrderStatusWord = 'open' | 'partial' | 'filled' | 'rejected' | 'canceled' | 'replaced' | 'notFound' | 'unknown';

/** GET /api/orders/{orderNo}?code= */
export interface OrderStatusResult {
  orderNo: string;
  code: string;
  status: OrderStatusWord;
  /** 증권사의 주문상태 글자 그대로 (토스만. 키움은 이 칸이 없다) */
  brokerStatus?: string | null;
  orderQty: number | null;
  filledQty: number | null;
  remainingQty: number | null;
  /** 체결 수량이 있을 때만 */
  filledPrice: number | null;
  /** 통화. 달러 값의 답에만 "USD" 가 온다 (없으면 원화) */
  currency?: string;
}
