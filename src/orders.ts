/**
 * 어느 증권사도 건너뛸 수 없는 주문 흐름. 주문 요청 여섯 가지(매수·매도·취소·정정·예약·예약 취소)가 모두 이 파일을 거친다:
 * 미리보기(confirm 없으면 보내지 않음), 10초 안 같은 주문 막기, 주문 기록, 한 번만 보내기(거절·알 수 없음 가르기).
 * 매수·매도(placeOrder): 증권사는 보내기와 체결 확인만 한다 (Ops.beginOrder 의 세션).
 * 취소·정정·예약·예약 취소(runPrepared): 증권사는 본문을 읽어 PreparedOrder 로 설명만 하고, 보낼지는 여기서 정한다.
 */

import type { OrderEntry, OrderLog } from './audit.ts';
import { BrokerError, type Broker, type OpCtx } from './brokers/types.ts';
import { ORDER_TYPE_INFO, type OrderInput } from './input.ts';
import type { BrokerId } from './store.ts';

/** 주문 기능이 앱 하나에서 함께 쓰는 것 (createApp 이 만들고 이 파일만 쓴다. 증권사에는 주지 않는다) */
export interface OrderTools {
  log: OrderLog;
  now: () => number;
  /** 최근 보낸 매수·매도 → 보낸 시각 (같은 주문을 10초 안에 다시 보내지 않게) */
  recentOrders: Map<string, number>;
  /** 종목코드 → 서버가 아는 종목명 (기록에 같이 적는다). 증권사에 묻지 않는다 */
  nameOf?: (code: string) => string | undefined;
}

/** 기록에 적을 종목명 칸: 아는 이름이 있을 때만 */
function nameField(tools: OrderTools, code: string): { name?: string } {
  const name = tools.nameOf?.(code);
  return name ? { name } : {};
}

/** n: 증권사 짧은 이름 (Broker.shortName) */
const unknownMessage = (n: string) =>
  `${n} 응답을 받지 못해 주문 접수 여부를 알 수 없습니다. 잔고나 주문 내역을 먼저 확인하고, 다시 주문할지 사용자에게 물어보세요.`;

const DUPLICATE_WINDOW_MS = 10_000;
/** n: 증권사 짧은 이름 (Broker.shortName) */
const duplicateMessage = (n: string) => `같은 주문(종목·수량·유형·가격)을 10초 안에 다시 보내서 막았습니다. ${n}에는 보내지 않았습니다. `
  + '앞 주문이 들어갔는지 order-status, orders, fills 로 먼저 확인하고, 정말 한 번 더 주문하려면 사용자에게 확인받은 뒤 잠시 후 다시 보내세요.';

/** 같은 주문을 10초 안에 또 보내려 하면 true. 아니면 지금 보내는 것으로 적어 둔다 (결과와 상관없이) */
export function isDuplicate(tools: OrderTools, key: string): boolean {
  const now = tools.now();
  for (const [k, at] of tools.recentOrders) if (now - at >= DUPLICATE_WINDOW_MS) tools.recentOrders.delete(k);
  if (tools.recentOrders.has(key)) return true;
  tools.recentOrders.set(key, now);
  return false;
}

/** 던져진 값의 글. 읽다가 던지거나(Object.create(null) 등) 글이 아니면 null */
function textOf(e: unknown): string | null {
  try {
    const text = e instanceof Error ? e.message : String(e);
    return typeof text === 'string' ? text : null;
  } catch {
    return null;
  }
}

/** 던져진 값 → 기록·답에 쓸 글. 글로 읽을 수 없으면 정해진 글 */
function errorText(e: unknown): string {
  return textOf(e) ?? '알 수 없는 오류';
}

/** 증권사가 거절한다고 답했으면 그 글, 아니면 null. refused 나 글을 읽을 수 없으면 거절로 보지 않는다 (접수 여부를 모른다) */
function refusalText(e: unknown): string | null {
  try {
    return e instanceof BrokerError && e.refused ? textOf(e) : null;
  } catch {
    return null;
  }
}

/** o 에서 keys 를 뺀 복사본 (증권사 값이 공통 코드가 정하는 칸을 덮어쓰지 못하게). 남은 칸의 순서는 그대로 */
function without<T extends object, K extends string>(o: T, keys: readonly K[]): Omit<T, K> {
  const copy = { ...o } as Record<string, unknown>;
  for (const k of keys) delete copy[k];
  return copy as Omit<T, K>;
}

/**
 * JSON 으로 썼다가 다시 읽은 사본. 기록·답은 이 사본만 쓴다 (다시 쓸 때 던지거나 다른 값이 나오지 않게: getter·toJSON 은 여기서 한 번만 돈다).
 * JSON 으로 쓸 수 없으면(BigInt, 던지는 getter 등) 던진다. undefined 는 그대로 둔다 (JSON 에서 빠지는 값)
 */
function jsonCopy<T>(value: T): T {
  const text = JSON.stringify(value);
  return (text === undefined ? undefined : JSON.parse(text)) as T;
}

/** 보내기 전에: 어느 결과로 끝나도 기록·답에 쓸 값의 JSON 사본. 쓸 수 없으면 보내지도 기록하지도 않고 던진다 (500) */
function beforeSend<T>(values: T): T {
  try {
    return jsonCopy(values);
  } catch {
    throw new Error('기록하거나 답할 수 없는 주문 값이라 보내지 않았습니다');
  }
}

/** JSON 사본이 객체면 그 칸들, 아니면 빈 칸 (답에 펼칠 증권사 칸) */
function fieldsOf(copy: unknown): Record<string, unknown> {
  return copy !== null && typeof copy === 'object' && !Array.isArray(copy) ? (copy as Record<string, unknown>) : {};
}

// 아래 칸은 증권사 값의 JSON 사본을 만든 뒤에 뺀다 (먼저 빼면 남은 toJSON 이 뺀 칸을 되살리거나 답 전체를 바꾼다)
/** 미리보기 답에서 증권사 칸이 쓰지 못하는 칸 (보낸 결과처럼 보이게 하지 못한다. 미리보기에는 주문번호가 없다) */
const PREVIEW_OWN = ['preview', 'order', 'ok', 'outcome', 'error', 'fill', 'orderNo', 'notice', 'broker', 'brokerName'] as const;
/** 접수 답에서 증권사 회신(Sent.reply)이 쓰지 못하는 칸 */
const REPLY_OWN = ['ok', 'outcome', 'message', 'order', 'preview', 'error', 'fill', 'notice', 'broker', 'brokerName'] as const;

/** 주문 미리보기·결과(접수·거절·알 수 없음)의 맨 끝 두 칸. 공통 코드가 port 에서 정한다 (증권사 칸은 덮어쓰지 못한다) */
const brokerOf = (port: Broker<any>) => ({ broker: port.id, brokerName: port.name });

const PREVIEW_MSG = '아직 주문하지 않았습니다. 사용자에게 이 내용을 확인받은 뒤, 같은 내용에 "confirm": true 를 붙여 다시 보내면 접수됩니다.';

/** 모의투자가 없는 증권사(모드에 mock 이 없음)는 매수·매도 미리보기에 모든 주문이 실제 주문이라고 덧붙인다. 모의투자가 있는 증권사의 글은 그대로 */
const previewMessage = (port: Broker<any>) =>
  (port.modes.includes('mock') ? PREVIEW_MSG : `${PREVIEW_MSG} ${port.shortName}에는 모의투자가 없어 모든 주문이 실제 주문입니다.`);

const RECEIPT_UNREADABLE_MSG = '접수됐지만 증권사 응답을 읽지 못해 번호를 알 수 없습니다. 다시 보내지 말고 내역에서 먼저 확인하세요.';

/** 기록 한 줄에서 결과 말고 나머지. 증권사(broker)는 꼭 넣는다 */
export type LogBase = Omit<OrderEntry, 'outcome' | 'orderNo' | 'message' | 'broker'> & { broker: BrokerId };

/** 접수됐을 때 기록할 번호(log)와 돌려줄 번호(reply), 증권사 메시지 */
export interface Sent<R> {
  log: Pick<OrderEntry, 'orderNo' | 'registeredDate'>;
  reply: R;
  message: string;
}

/**
 * 주문 요청을 한 번만 보내고 결과를 한 줄 기록한다. 실패해도 다시 보내지 않는다.
 * base·summary·unknownMsg 는 beforeSend 를 거친 값이다 (기록·답을 쓰다가 던지지 않는다).
 * try 안에는 send 만 둔다. send 가 끝나면(resolve) 결과는 접수이고 그 뒤 무엇을 읽어도 바뀌지 않는다:
 * read 로 꺼낸 접수 응답을 읽을 수 없거나 JSON 이 아니면 번호 null·정해진 메시지로, 회신(reply)이 그러면 회신 칸 없이 기록·답한다.
 * 증권사의 접수 응답은 공통 칸(ok, outcome, message, order, 기록의 사용자·증권사 등)을 덮어쓰지 못한다
 */
export async function sendOnce<T, S>(
  send: () => Promise<T>, read: (r: T) => Sent<object>, base: LogBase, summary: S, log: OrderLog, unknownMsg: string,
) {
  let r: T;
  try {
    r = await send();
  } catch (e) {
    // 증권사가 거절한다고 답한 경우만 "거절". 그 밖(시간 초과·네트워크·5xx·읽을 수 없는 오류)은 접수 여부를 모른다
    const refusal = refusalText(e);
    if (refusal !== null) {
      log.append({ ...base, outcome: 'rejected', orderNo: null, message: refusal });
      return { status: 422 as const, body: { ok: false as const, outcome: 'rejected' as const, error: refusal, order: summary } };
    }
    log.append({ ...base, outcome: 'unknown', orderNo: null, message: errorText(e) });
    return { status: 500 as const, body: { ok: false as const, outcome: 'unknown' as const, error: unknownMsg, order: summary } };
  }
  // 여기부터 접수. 증권사 값은 지켜서 읽는다
  let sent: Sent<object> | undefined;
  try {
    sent = read(r);
  } catch {
    // 읽지 못함: 아래에서 번호 없이 접수
  }
  // 기록에는 주문번호와 (요청에 없던) 등록일, 메시지만 받는다
  let receipt: Pick<OrderEntry, 'orderNo' | 'registeredDate' | 'message'> = { orderNo: null, message: RECEIPT_UNREADABLE_MSG };
  try {
    const { orderNo, registeredDate } = sent!.log;
    receipt = jsonCopy({ orderNo, ...(registeredDate === undefined || base.registeredDate !== undefined ? {} : { registeredDate }), message: sent!.message });
  } catch {
    // 번호 없이 접수
  }
  let reply: Record<string, unknown> = {};
  try {
    reply = without(fieldsOf(jsonCopy(sent!.reply)), REPLY_OWN);
  } catch {
    // 회신 칸 없이 접수
  }
  log.append({ ...base, outcome: 'accepted', ...receipt });
  return { status: 200 as const, body: { ok: true as const, outcome: 'accepted' as const, ...reply, message: receipt.message, order: summary } };
}

/**
 * 보내기 직전에 부르는 확인 (라우트가 준다): 이 요청의 사용자가 그 사이 정지되거나 증권사·접속 토큰이 바뀌었으면
 * 새 요청이 받을 답(AuthError)으로 던진다. 던지면 아무것도 보내지 않고 기록도 하지 않는다. 바뀌지 않았으면 아무것도 하지 않는다
 */
export type UnchangedCheck = () => void;

/**
 * 매수·매도. 라우트가 opOf 로 port 에 beginOrder 가 있는지 먼저 봤다.
 * arrivedAt: 이 요청이 서버에 도착한 시각 (Date.now 기준). 체결 기다림은 여기서부터 잰다 (묶기가 걸린 시간만큼 짧아진다)
 * unchanged: 증권사 준비(beginOrder)를 기다린 뒤, 보내기 직전에 부른다 (같은 주문 표에는 기다리기 전에 이미 적혀 있다)
 */
export async function placeOrder<C>(
  port: Broker<C>, ctx: OpCtx<C>, side: 'buy' | 'sell', order: OrderInput, tools: OrderTools, unchanged: UnchangedCheck, arrivedAt = Date.now(),
) {
  const summary = {
    side, code: order.code, qty: order.qty, type: order.type, price: order.price, mode: ctx.user.mode,
    ...(order.currency ? { currency: order.currency } : {}),
  };
  if (!order.confirm) {
    return {
      status: 200 as const,
      body: {
        preview: true,
        order: summary,
        typeName: ORDER_TYPE_INFO[order.type].name,
        message: previewMessage(port),
        ...brokerOf(port),
      },
    };
  }

  const base: LogBase = {
    at: new Date().toISOString(),
    userId: ctx.user.id,
    userName: ctx.user.name,
    email: ctx.user.email,
    mode: ctx.user.mode,
    broker: port.id,
    side,
    code: order.code,
    ...nameField(tools, order.code),
    qty: order.qty,
    type: order.type,
    price: order.price,
  };
  const checked = beforeSend({ base, summary, unknownMessage: unknownMessage(port.shortName) });

  if (isDuplicate(tools, [port.id, ctx.user.id, side, order.code, order.qty, order.type, order.price ?? ''].join('|'))) {
    return { status: 409 as const, body: { ok: false, error: duplicateMessage(port.shortName), order: summary } };
  }

  // 증권사 쪽 준비(실시간 체결 등록 등)는 보내기 전에
  const session = await port.ops.beginOrder!(ctx, side, order);
  try {
    // 기다린 뒤: 그 사이 사용자가 정지되거나 증권사·접속 토큰이 바뀌었으면 보내지 않고 던진다 (세션은 아래 finally 가 닫는다)
    unchanged();
    // 여기서 한 번만 보낸다 (세션의 메서드로). 아래 어느 길로도 다시 보내지 않는다
    const sent = await sendOnce(
      () => session.send(),
      (r) => ({ log: { orderNo: r.orderNo }, reply: { orderNo: r.orderNo }, message: r.message }),
      checked.base, checked.summary, tools.log, checked.unknownMessage,
    );
    if (sent.status !== 200) return { status: sent.status, body: { ...sent.body, ...brokerOf(port) } };
    // 접수 기록을 남긴 뒤에 확인한다. 확인이 던지거나 JSON 으로 답할 수 없는 값을 줘도 주문은 접수됐으니 답은 그대로 접수
    let fill: unknown;
    try {
      const orderNo = (sent.body as Record<string, unknown>).orderNo;
      fill = jsonCopy(await session.fill(typeof orderNo === 'string' ? orderNo : null, arrivedAt));
    } catch (e) {
      fill = { status: 'unknown', error: errorText(e) };
    }
    return { status: sent.status, body: { ...sent.body, fill, ...brokerOf(port) } };
  } finally {
    // 닫기가 던져도, 거절되는 promise 를 돌려줘도(async close) 답은 바꾸지 않고 처리되지 않은 거절로 남기지 않는다
    try {
      const closed = session.close() as unknown as PromiseLike<unknown> | null | undefined;
      if (typeof closed?.then === 'function') closed.then(undefined, () => {});
    } catch {
      // 무시
    }
  }
}

/**
 * 증권사가 읽은 주문 요청 하나 (취소·정정·예약·예약 취소). 만들기만으로는 아무것도 보내지 않는다.
 * confirm 은 여기 없다: 보낼지는 라우트가 본문에서 직접 읽은 confirm 으로 runPrepared 가 정한다
 */
export interface PreparedOrder<S extends object = object, R extends object = object> {
  /** 모든 답의 order 칸 */
  summary: S;
  /**
   * 미리보기 답에서 order 뒤에 오는 칸들 (증권사가 정한 순서 그대로). 조회만 한다.
   * preview·order 와 보낸 결과의 칸(ok·outcome·error·fill·orderNo)은 쓰지 못한다
   */
  preview: () => Record<string, unknown> | Promise<Record<string, unknown>>;
  /** 10초 안 같은 주문 막기: key 는 사용자·증권사를 뺀 값, message 는 409 의 error. 막지 않으면 null (증권사가 꼭 정한다) */
  duplicate: { key: string; message: string } | null;
  /** 증권사가 정하는 기록 칸. 키 순서가 기록 줄의 순서다 */
  log: Pick<OrderEntry, 'side' | 'code' | 'qty' | 'type' | 'price'> & Partial<Pick<OrderEntry, 'originalOrderNo' | 'registeredDate'>>;
  unknownMessage: string;
  /** 공통 코드가 요청의 confirm 이 true 이고 같은 주문이 아닐 때만, 한 번만 이 객체의 메서드로 부른다 (this 는 이 PreparedOrder) */
  send: () => Promise<Sent<R>>;
}

/**
 * 취소·정정·예약·예약 취소. 라우트가 opOf 로 기능을 꺼내 증권사가 PreparedOrder 를 만들었다 (본문 오류는 그때 400).
 * confirm: 라우트가 요청 본문에서 직접 읽은 값 (증권사가 정하지 않는다).
 * confirm 이 정확히 true 가 아니면 미리보기. 기록·답에 쓸 값을 쓸 수 없으면 500 (보내지 않는다), 같은 주문이면 409,
 * 아니면 기록하며 send 를 한 번만 부른다. unchanged: 같은 주문 확인 바로 앞에서 부른다 (라우트가 증권사 기능을 기다리는 사이 바뀐 사용자를 막는다)
 */
export async function runPrepared<C>(port: Broker<C>, ctx: OpCtx<C>, p: PreparedOrder, confirm: boolean, tools: OrderTools, unchanged: UnchangedCheck):
  Promise<{ status: 200 | 409 | 422 | 500; body: Record<string, unknown> }> {
  if (confirm !== true) {
    return { status: 200, body: { preview: true, order: p.summary, ...without(fieldsOf(jsonCopy(await p.preview())), PREVIEW_OWN), ...brokerOf(port) } };
  }
  // 증권사가 정하는 기록 칸만 이 순서로 옮긴다 (사용자·증권사·결과 칸은 덮어쓰지 못한다)
  const { side, code, qty, type, price, originalOrderNo, registeredDate } = p.log;
  const base: LogBase = {
    at: new Date().toISOString(),
    userId: ctx.user.id,
    userName: ctx.user.name,
    email: ctx.user.email,
    mode: ctx.user.mode,
    broker: port.id,
    side,
    code,
    ...nameField(tools, code),
    qty,
    type,
    price,
    ...(originalOrderNo === undefined ? {} : { originalOrderNo }),
    ...(registeredDate === undefined ? {} : { registeredDate }),
  };
  const checked = beforeSend({ base, summary: p.summary, unknownMessage: p.unknownMessage });
  // 그 사이 사용자가 정지되거나 증권사·접속 토큰이 바뀌었으면 보내지 않고 던진다.
  // 같은 주문 확인보다 먼저: 막힌 주문은 같은 주문 표에 남지 않고, 바뀐 사용자는 409 가 아니라 새 요청의 답을 받는다
  unchanged();
  const duplicate = p.duplicate;
  if (duplicate && isDuplicate(tools, [port.id, ctx.user.id, duplicate.key].join('|'))) {
    return { status: 409, body: { ok: false, error: duplicate.message, order: checked.summary } };
  }
  // 여기서 한 번만 보낸다 (PreparedOrder 의 메서드로). 거절·알 수 없음이어도 다시 보내지 않는다
  const sent = await sendOnce(() => p.send(), (r) => r, checked.base, checked.summary, tools.log, checked.unknownMessage);
  return { status: sent.status, body: { ...sent.body, ...brokerOf(port) } };
}
