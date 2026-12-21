/**
 * 토스증권 브로커: 토스 키 모양·지문·증명과, /api 기능을 토스 함수에 잇는 표.
 * 토스는 실전투자만 있다. 지금 켜진 기능은 시세(검색·시세·차트·호가·상장 정보·지수), 잔고·주문 조회·주문가능금액,
 * 매수·매도(시장가·지정가)·정정·취소와 GET /api/me 의 계좌번호다. 예약주문은 없다.
 * 사용자마다 두는 검색용 종목 목록은 여기서 한 번 만들고, dropUser 때 그 사용자 것을 지운다.
 */

import { AuthError } from '../../auth.ts';
import { kstDate, parseSymbol } from '../../input.ts';
import { sha256 } from '../../store.ts';
import { FEATURES, type Feature, type FeatureTable } from '../features.ts';
import type { Broker, OpCtx } from '../types.ts';
import { available, balance, filledOrders, fillsOn, openOrders, orderStatus, parseOrderId } from './account.ts';
import { ACCOUNT_SEQ, type TossClient } from './client.ts';
import {
  indexChart, indexInfo, orderbook, parseIndexCode, searchStocks, stockChart, stockInfo, stockProfile, TossStockList, type MarketCtx,
} from './market.ts';
import { decodeKeyPart, TOSS_KEY_FORMAT_MESSAGE, tossOnboarding } from './onboarding.ts';
import { amendOrder, beginOrder, type TossFillTiming } from './orders.ts';

export { TOSS_KEY_FORMAT_MESSAGE } from './onboarding.ts';

export interface TossCreds {
  clientId: string;
  clientSecret: string;
  /** 통합 키에 계좌를 골라 넣었으면 그 accountSeq (10진 문자열), 아니면 null */
  accountSeq: string | null;
}

export interface TossBrokerDeps {
  client: TossClient;
  /** 지금 시각(ms). 테스트에서 바꿔 끼운다 (기본 Date.now) */
  now?: () => number;
  /** 주문 접수 뒤 체결을 확인하기 전 기다리는 시간(ms) 목록. 테스트에서는 0 */
  fillCheckWaitsMs?: number[];
  /** waitSec 를 준 매수·매도의 조회 시간. 테스트에서 줄인다 (기본 FILL_WAIT_TIMING) */
  fillWaitTiming?: Partial<Omit<TossFillTiming, 'waitsMs'>>;
}

/** 매수·매도 접수 뒤 체결 확인: 보낸 뒤 약 0.3초, 1초, 2.5초에 한 번씩 */
const FILL_CHECK_WAITS_MS = [300, 700, 1500];

/** 매수·매도 waitSec: waitSec 1 = 1초, 2초마다 조회, 요청을 받은 때부터 40초 뒤에는 새로 조회하지 않는다 */
const FILL_WAIT_TIMING = { secondMs: 1000, pollMs: 2000, budgetMs: 40_000 };

/**
 * 토스가 하는 기능. 차트·지수 차트는 1분봉과 일봉만 (토스 캔들 주기가 1m, 1d 뿐).
 * index 는 true: 지수 코드(001 코스피, 101 코스닥)는 토스 함수가 키움과 같은 메시지로 읽는다. 나머지는 false (501)
 */
const TOSS_FEATURES: FeatureTable = {
  ...(Object.fromEntries((Object.keys(FEATURES) as Feature[]).map((f) => [f, false])) as Record<Feature, false>),
  search: true,
  stock: true,
  chart: ['minute:1', 'day'],
  orderbook: true,
  profile: true,
  index: true,
  'index-chart': ['minute:1', 'day'],
  balance: true,
  orders: true,
  available: true,
  order: ['market', 'limit'],
  amend: true,
};

/** 미국 종목(티커)을 받는 기능. 지수는 국내만 */
const TOSS_US_FEATURES: readonly Feature[] = ['search', 'stock', 'chart', 'orderbook', 'profile', 'balance', 'orders', 'available', 'order', 'amend'];

export function tossBroker(deps: TossBrokerDeps): Broker<TossCreds> {
  const { client } = deps;
  const now = deps.now ?? Date.now;
  const stockList = new TossStockList(now);
  const fillTiming: TossFillTiming = { waitsMs: deps.fillCheckWaitsMs ?? FILL_CHECK_WAITS_MS, ...FILL_WAIT_TIMING, ...deps.fillWaitTiming };
  /** 토스 시세·계좌 함수가 받는 ctx */
  const m = (ctx: OpCtx<TossCreds>): MarketCtx => ({ client, user: ctx.user, creds: ctx.creds });
  return {
    id: 'toss',
    name: '토스증권',
    shortName: '토스',
    modes: ['real'],
    parseCreds: (parts) => {
      const clientId = decodeKeyPart(parts[0]);
      const clientSecret = decodeKeyPart(parts[1]);
      const accountSeq = parts[2] ?? null;
      if ((parts.length !== 2 && parts.length !== 3) || clientId === null || clientSecret === null || (accountSeq !== null && !ACCOUNT_SEQ.test(accountSeq))) {
        throw new AuthError(400, TOSS_KEY_FORMAT_MESSAGE);
      }
      return { clientId, clientSecret, accountSeq };
    },
    fingerprint: (creds) => sha256(`toss-client-id:${creds.clientId}`),
    prove: async (user, creds) => {
      await client.token(user.id, creds);
    },
    dropUser: (userId) => {
      client.dropUser(userId);
      stockList.drop(userId);
    },
    features: TOSS_FEATURES,
    usFeatures: TOSS_US_FEATURES,
    ops: {
      // 종합매매 계좌번호, 쓰는 계좌가 먼저. 쓸 계좌를 정할 수 없으면 그 거절을 그대로 던진다 (me 가 이유를 보여 준다)
      accountNumbers: async ({ user, creds }) => {
        const seq = await client.accountSeq(user.id, creds);
        const brokerage = (await client.accounts(user.id, creds)).filter((a) => a.accountType === 'BROKERAGE');
        return [...brokerage.filter((a) => a.accountSeq === seq), ...brokerage.filter((a) => a.accountSeq !== seq)].map((a) => a.accountNo);
      },
      stockInfo: (ctx, code) => stockInfo(m(ctx), code, now()),
      stockChart: (ctx, code, q) => stockChart(m(ctx), code, q),
      orderbook: (ctx, code) => orderbook(m(ctx), code),
      stockProfile: (ctx, code) => stockProfile(m(ctx), code),
      searchStocks: (ctx, q) => searchStocks(m(ctx), stockList, q),
      indexInfo: (ctx, code) => indexInfo(m(ctx), parseIndexCode(code), now()),
      indexChart: (ctx, code, q) => indexChart(m(ctx), parseIndexCode(code), q),
      balance: (ctx) => balance(m(ctx)),
      openOrders: (ctx) => openOrders(m(ctx)),
      filledOrders: (ctx) => filledOrders(m(ctx), kstDate(now())),
      fillsOn: (ctx, date) => fillsOn(m(ctx), date, kstDate(now())),
      // 주문번호를 먼저 읽는다 (키움과 같은 순서)
      orderStatus: (ctx, orderNo, code) => orderStatus(m(ctx), parseOrderId(orderNo), parseSymbol(code, true)),
      available: (ctx, q) => available(m(ctx), q),
      beginOrder: async (ctx, side, order) => beginOrder(m(ctx), side, order, fillTiming),
      amendOrder: (ctx, action, body) => amendOrder(m(ctx), action, body),
    },
    ...tossOnboarding(client),
  };
}
