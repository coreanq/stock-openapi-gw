/**
 * 토스 주문: 매수·매도(beginOrder 의 세션)와 정정·취소(amendOrder 의 PreparedOrder). 토스에는 모의투자가 없어 모두 실제 주문이다.
 * 미리보기·이중 주문 막기·기록·한 번만 보내기는 src/orders.ts 가 하고, 여기서는 본문을 만들어 한 번 보내고 체결을 조회한다.
 * 보내기는 POST 한 번뿐이다 (다시 보내는 것은 TossClient 의 토큰 문제 401 뒤 한 번, 같은 본문·같은 clientOrderId 뿐).
 * 거절은 토스가 4xx 와 오류 모양으로 답했을 때뿐이고(408 과 409 request-in-progress 는 빼고), 그 밖은 "알 수 없음" 으로 던진다.
 * 주문을 보내기 전에 멈춘 경우("보내지 않음")는 TossClient 가 거절로 던진다 (order: true).
 */

import { randomUUID } from 'node:crypto';
import {
  dollarPrice, InputError, isPrice, isTicker, parseConfirm, parseConfirmHighValue, parseSymbol, type AmendAction, type OrderInput,
} from '../../input.ts';
import type { OrderSession } from '../ops.ts';
import type { PreparedOrder } from '../../orders.ts';
import { orderStatus, parseOrderId } from './account.ts';
import { TossError, unreadable } from './errors.ts';
import { asRow, type MarketCtx as Ctx } from './market.ts';

const ORDERS = '/api/v1/orders';

/** 공개 API 주문 유형 → 토스 orderType. 이 표 밖의 유형은 라우트가 막지만 여기서도 받지 않는다 */
const ORDER_TYPES: Readonly<Record<string, string>> = { market: 'MARKET', limit: 'LIMIT' };

const REAL = '토스에는 모의투자가 없어 모든 주문이 실제 주문입니다.';
const CONFIRM = '사용자에게 이 내용을 확인받은 뒤, 같은 내용에 "confirm": true 를 붙여 다시 보내면 접수됩니다.';
const FILL_LATE_MSG = '요청 시간 안에 체결을 확인하지 못했습니다. 주문은 접수됐으니 order-status 로 다시 확인하세요.';
const AMEND_UNKNOWN_MSG = '토스 응답을 받지 못해 취소·정정이 접수됐는지 알 수 없습니다. 다시 보내지 말고, '
  + 'order-status 나 orders 로 원래 주문 상태를 먼저 확인한 뒤 사용자에게 물어보세요.';

/** 체결 확인 시간 (src/brokers/toss/index.ts 가 정한다) */
export interface TossFillTiming {
  /** waitSec 가 0 일 때 접수 뒤 조회 전에 기다리는 시간(ms) 목록. 길이 = 조회 횟수 */
  waitsMs: readonly number[];
  /** waitSec 1 이 몇 ms 인가 */
  secondMs: number;
  /** waitSec 를 줬을 때 조회 간격(ms) */
  pollMs: number;
  /** 요청이 도착한 때부터 조회를 새로 시작하지 않는 한도(ms). 하던 조회도 이 한도 + pollMs 에서 기다리기를 그만둔다 */
  budgetMs: number;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * 주문을 보내는 POST 한 번 (ORDER 그룹, 계좌 헤더). 토스가 준 새 orderId 를 돌려준다.
 * 409 request-in-progress 는 거절이 아니라 알 수 없음 (같은 주문 키의 요청이 처리 중: 접수될 수 있다).
 * highValue: 1억원 이상 확인을 요구받으면 --confirm-high-value 로 다시 보내라고 알린다 (확인 표시 없이 보낸 매수·매도·정정만).
 * kind: 새 주문(true)인가 취소·정정 요청인가 ("보내지 않음" 글이 다르다, TossClient).
 * 답이 성공인데 orderId 가 글자가 아니면 읽지 못한 답 (알 수 없음)
 */
async function post(ctx: Ctx, path: string, body: Record<string, unknown>, highValue: boolean, kind: true | AmendAction): Promise<string> {
  let r: unknown;
  try {
    r = await ctx.client.call<unknown>(ctx.user.id, ctx.creds, 'ORDER', { method: 'POST', path, body, account: true, order: kind });
  } catch (e) {
    if (!(e instanceof TossError)) throw e;
    if (e.code === 'request-in-progress') throw new TossError(e.message, { answered: e.answered, refused: false, status: e.status, code: e.code });
    if (highValue && e.refused && e.code === 'confirm-high-value-required') {
      throw new TossError(
        `토스가 1억원 이상 주문이라 확인이 필요하다며 거절했습니다 (${e.message}). 이 요청은 접수되지 않았습니다. `
          + '주문 금액을 사용자에게 확인받은 뒤, 같은 내용에 --confirm-high-value 를 붙여 (본문 "confirmHighValue": true) 다시 보내세요.',
        { answered: true, refused: true, status: e.status, code: e.code },
      );
    }
    throw e;
  }
  const id = asRow(r).orderId;
  if (typeof id !== 'string' || id === '') throw unreadable(200);
  return id;
}

/** 체결 확인을 멈추는 상태: 체결·거부·취소, 그리고 남은 수량 0 인 부분 체결 (끝난 부분 체결) */
const ended = (s: { status: string; remainingQty: number | null }) =>
  s.status === 'filled' || s.status === 'rejected' || s.status === 'canceled' || (s.status === 'partial' && s.remainingQty === 0);

/**
 * 매수·매도 세션. 본문은 여기서 한 번 만든다 (clientOrderId 는 요청마다 새 UUID, 토큰 문제로 다시 보낼 때도 같은 본문).
 * send 는 POST 한 번, fill 은 GET orders/{orderId} 조회만, close 는 할 일이 없다
 */
export function beginOrder(ctx: Ctx, side: 'buy' | 'sell', order: OrderInput, timing: TossFillTiming): OrderSession {
  const orderType = Object.hasOwn(ORDER_TYPES, order.type) ? ORDER_TYPES[order.type] : null;
  if (orderType === null) throw new InputError('토스 주문 유형은 market(시장가), limit(지정가)만 됩니다.');
  const body: Record<string, unknown> = {
    symbol: order.code,
    side: side === 'buy' ? 'BUY' : 'SELL',
    orderType,
    quantity: String(order.qty),
    ...(orderType === 'LIMIT' ? { price: String(order.price) } : {}),
    clientOrderId: randomUUID(),
    ...(order.confirmHighValue ? { confirmHighValueOrder: true } : {}),
  };
  return {
    send: async () => ({ orderNo: await post(ctx, ORDERS, body, !order.confirmHighValue, true), message: '토스가 주문을 접수했습니다.' }),
    fill: async (orderNo, arrivedAt) => {
      let id: string;
      try {
        id = parseOrderId(orderNo ?? '');
      } catch {
        return { status: 'unknown', error: '토스가 준 주문번호를 읽지 못해 체결을 확인하지 못했습니다.' };
      }
      // 하던 조회도 end 에서 기다리기를 그만둔다 (요청이 도착한 때부터 budgetMs + pollMs: 클라이언트 시간 제한 안에 답하게)
      const end = arrivedAt + timing.budgetMs + timing.pollMs;
      let cut = false;
      let last: Awaited<ReturnType<typeof orderStatus>> | null = null;
      /** 조회 하나. end 를 넘기면 그 조회는 버리고 false (조회의 오류는 그대로 던진다) */
      const look = async (): Promise<boolean> => {
        let timer: NodeJS.Timeout | undefined;
        const late = new Promise<null>((resolve) => {
          timer = setTimeout(() => resolve(null), Math.max(0, end - Date.now()));
        });
        const s = await Promise.race([orderStatus(ctx, id, order.code), late]).finally(() => clearTimeout(timer));
        if (s === null) {
          cut = true;
          return false;
        }
        last = s;
        return !ended(s);
      };
      if (order.waitSec === 0) {
        for (const ms of timing.waitsMs) {
          await sleep(ms);
          if (!(await look())) break;
        }
      } else {
        // waitSec 까지, 요청이 도착한 때부터 budgetMs 안에서만 새로 조회한다 (첫 조회는 한다)
        const deadline = Math.min(Date.now() + order.waitSec * timing.secondMs, arrivedAt + timing.budgetMs);
        let wait = Math.min(timing.pollMs, Math.max(0, deadline - Date.now()));
        for (;;) {
          await sleep(wait);
          if (!(await look()) || Date.now() + timing.pollMs > deadline) break;
          wait = timing.pollMs;
        }
      }
      if (last === null) return { status: 'unknown', error: cut ? FILL_LATE_MSG : '체결을 확인하지 않았습니다.' };
      const { status, filledQty, remainingQty, filledPrice, brokerStatus } = last;
      return { status, filledQty, remainingQty, filledPrice, source: 'poll', brokerStatus };
    },
    close: () => {},
  };
}

/**
 * 정정·취소 본문을 읽고(주문번호·종목코드, 정정은 qty·price·confirmHighValue, 취소는 qty 를 넣어도 됨) 원래 주문을 조회해 설명한다.
 * 보내기 전에 막는 것 (400, 아무것도 보내지 않음): 주문이 없거나 다른 종목, 거부된 취소·정정 요청 기록의 번호,
 * 끝난 주문, 남은 수량과 다른 취소 qty (토스는 남은 수량 전부만 취소한다),
 * 체결 수량이 정확히 0 이 아니거나(읽지 못함 포함) 부분 체결 상태인 주문의 정정 (토스 정정 quantity 가 정정 후 주문 수량인지 남은 수량인지 명세로 정해지지 않아서).
 * 미국 종목(티커)의 정정은 가격만 바꾼다 (토스가 수량을 받지 않는다): price 는 달러 값, qty 는 원래 주문 수량과 같아야 하고 토스에는 보내지 않는다.
 * send 는 POST 한 번이고 토스가 주는 새 주문번호(취소·정정 요청의 번호)를 기록하고 원래 번호와 함께 답한다. 새 번호는 조회하지 않는다
 */
export async function amendOrder(ctx: Ctx, action: AmendAction, raw: unknown): Promise<PreparedOrder> {
  const b = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const orderNo = parseOrderId(String(b.orderNo ?? ''));
  const code = parseSymbol(String(b.code ?? ''), true);
  const usd = isTicker(code);
  let qty: number;
  let price: number | null = null;
  let confirmHighValue = false;
  if (action === 'modify') {
    if (typeof b.qty !== 'number' || !Number.isInteger(b.qty) || b.qty < 1) {
      throw new InputError(usd
        ? '정정(modify)에는 qty(1 이상의 정수)가 필요합니다. 미국 주식은 가격만 정정하니 qty 에는 원래 주문 수량을 그대로 넣으세요.'
        : '정정(modify)에는 qty(정정 후 주문 수량, 1 이상의 정수)가 필요합니다. 토스증권은 국내 주식 정정에 수량을 꼭 받습니다.');
    }
    if (usd) dollarPrice(b.price);
    else if (!isPrice(b.price)) throw new InputError('정정(modify)에는 새 가격 price(원, 정수)가 필요합니다.');
    qty = b.qty;
    price = b.price as number;
    confirmHighValue = parseConfirmHighValue(b.confirmHighValue);
  } else {
    const q = b.qty ?? 0;
    if (typeof q !== 'number' || !Number.isInteger(q) || q < 0) {
      throw new InputError('qty 는 0 이상의 정수입니다 (0 이나 생략 = 남은 수량 전부).');
    }
    if (b.price !== undefined && b.price !== null) throw new InputError('취소(cancel)에는 price 를 넣지 않습니다.');
    qty = q;
  }
  parseConfirm(b.confirm); // 조회하기 전에 본문 오류를 모두 알린다 (보낼지는 라우트가 정한다)

  const word = action === 'cancel' ? '취소' : '정정';
  const t = await orderStatus(ctx, orderNo, code);
  // 티커의 주문은 달러, 6자리 코드의 주문은 원화여야 한다 (가격을 어느 돈으로 읽었는지와 맞지 않으면 보내지 않는다)
  if (t.status !== 'notFound' && usd !== (t.currency === 'USD')) throw unreadable(200);
  if (t.status === 'notFound') {
    throw new InputError(`토스증권에서 종목 ${code} 의 주문 ${orderNo} 을(를) 찾지 못했습니다. 주문번호와 종목코드를 orders 로 확인하세요. 아무것도 보내지 않았습니다.`);
  }
  if (t.brokerStatus === 'CANCEL_REJECTED' || t.brokerStatus === 'REPLACE_REJECTED') {
    throw new InputError(`주문 ${orderNo} 은(는) 토스가 거부한 취소·정정 요청의 기록입니다 (${t.brokerStatus}). 원래 주문번호로 다시 보내세요. 아무것도 보내지 않았습니다.`);
  }
  if (t.status === 'filled' || t.status === 'canceled' || t.status === 'rejected' || t.status === 'replaced' || t.remainingQty === 0) {
    const hint = t.status === 'replaced' ? ' 정정된 주문은 정정할 때 받은 새 주문번호로 보내세요.' : '';
    throw new InputError(`주문 ${orderNo} 은(는) 이미 끝난 주문이라 ${word}할 수 없습니다 (토스 상태 ${t.brokerStatus}).${hint} 아무것도 보내지 않았습니다.`);
  }
  if (action === 'cancel' && qty > 0 && (t.remainingQty === null || qty < t.remainingQty)) {
    const left = t.remainingQty === null ? '남은 수량을 확인하지 못했습니다' : `남은 수량 ${t.remainingQty}주`;
    throw new InputError(`토스증권은 주문의 일부만 취소할 수 없습니다 (${left}). 남은 수량 전부를 취소하려면 qty 를 빼거나 0 으로 보내세요. 아무것도 보내지 않았습니다.`);
  }
  if (action === 'cancel' && t.remainingQty !== null && qty > t.remainingQty) {
    throw new InputError(`qty(${qty}주)가 남은 수량(${t.remainingQty}주)보다 많습니다. 토스증권은 남은 수량 전부만 취소하니 qty 를 빼거나 0 으로 보내세요. 아무것도 보내지 않았습니다.`);
  }
  // 정정은 체결이 하나도 없다고 읽힌 주문만 (체결 수량이 정확히 0 이고 토스 상태가 부분 체결이 아님). 그 밖(null, 0 보다 큼, 음수, 0 이라는 부분 체결)은 막는다
  if (action === 'modify' && !(t.filledQty === 0 && t.brokerStatus !== 'PARTIAL_FILLED')) {
    throw new InputError('토스증권에서는 일부 체결된 주문(또는 체결 수량을 확인하지 못한 주문)을 중계 서버로 정정할 수 없습니다. '
      + '남은 수량을 취소한 뒤 새로 주문하세요. 아무것도 보내지 않았습니다.');
  }
  if (action === 'modify' && usd && qty !== t.orderQty) {
    const original = t.orderQty === null ? '원래 주문 수량을 확인하지 못했습니다' : `원래 주문 수량 ${t.orderQty}주`;
    throw new InputError(`미국 주식 주문은 가격만 정정할 수 있고 수량은 바꾸지 못합니다. qty 에는 원래 주문 수량을 그대로 넣으세요 (${original}). `
      + '수량을 바꾸려면 취소한 뒤 새로 주문하세요. 아무것도 보내지 않았습니다.');
  }

  const target = {
    status: t.status, brokerStatus: t.brokerStatus, orderQty: t.orderQty, filledQty: t.filledQty, remainingQty: t.remainingQty, filledPrice: t.filledPrice,
  };
  const summary = { action, orderNo, code, qty, price, mode: ctx.user.mode, target, ...(usd ? { currency: 'USD' } : {}) };
  const what = action === 'cancel'
    ? `남은 수량 전부(${t.remainingQty === null ? '수량을 확인하지 못함' : `${t.remainingQty}주`})를 취소합니다.`
    : usd
      ? `지정가 ${price}달러로 정정합니다. 수량은 바꾸지 않습니다 (${qty}주 그대로).`
      : `지정가 ${price}원, 정정 후 주문 수량 ${qty}주로 정정합니다.`;
  return {
    summary,
    preview: () => ({
      message: `아직 ${word}하지 않았습니다. 확인하면 토스증권 주문 ${orderNo} (종목 ${code})의 ${what} `
        + `접수되면 토스가 ${word} 요청의 새 주문번호를 줍니다. ${REAL} ${CONFIRM}`,
    }),
    duplicate: null,
    log: { side: action, code, qty, type: null, price, originalOrderNo: orderNo },
    unknownMessage: AMEND_UNKNOWN_MSG,
    send: async () => {
      const body = action === 'cancel'
        ? {}
        : { orderType: 'LIMIT', ...(usd ? {} : { quantity: String(qty) }), price: String(price), ...(confirmHighValue ? { confirmHighValueOrder: true } : {}) };
      const id = await post(ctx, `${ORDERS}/${orderNo}/${action}`, body, action === 'modify' && !confirmHighValue, action);
      // 취소: 새 번호는 취소 요청의 번호라 결과는 원래 주문번호로 본다.
      // 정정: 받아들여지면 원래 주문은 REPLACED 가 되고 새 번호가 살아 있는 주문이다 (거부되면 원래 주문은 이전 상태로 돌아간다)
      const message = action === 'cancel'
        ? `토스가 취소 요청을 접수했습니다. 결과는 새 번호(orderNo)가 아니라 원래 주문번호 ${orderNo}(originalOrderNo)로 order-status 에서 확인하세요.`
        : `토스가 정정 요청을 접수했습니다. 정정이 받아들여졌는지는 원래 주문번호 ${orderNo}(originalOrderNo)로 order-status 에서 확인하세요 `
          + `(받아들여지면 REPLACED 로 바뀌고, 토스가 거부하면 원래 상태로 돌아갑니다). 받아들여진 뒤의 체결 확인·order-status·취소는 새 주문번호 ${id}(orderNo)로 하세요.`;
      return { log: { orderNo: id }, reply: { orderNo: id, originalOrderNo: orderNo }, message };
    },
  };
}
