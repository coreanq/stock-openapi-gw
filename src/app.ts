/**
 * HTTP 라우팅
 *  /api/*    AI 에이전트(Muse, Grok Bot 등)가 부르는 곳 (Bearer 접속토큰.앱키.시크릿 한 값)
 *  /stock_openapi_gw.py  에이전트가 그대로 내려받아 쓰는 파이썬 클라이언트
 *  /admin/*  운영자 관리 페이지 (Cloudflare Access 로그인 필수, 없으면 닫힘)
 *  /apply, /apply/sent, /recover, /privacy  공개 신청 (apply.ts)
 *  /l/*, /invite/*  메일·운영자가 준 일회용 링크 (links.ts)
 */

import { readFileSync } from 'node:fs';
import { Hono, type Context } from 'hono';
import { routePath } from 'hono/route';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { publicRoutes } from './apply.ts';
import {
  authenticate, AuthError, BROKER_UNAVAILABLE_MESSAGE, modeUnavailableMessage, NO_TOKEN_MESSAGE, requireAnyPermission, requirePermission, requireUnchanged,
} from './auth.ts';
import { parseOrderFilter, type OrderLog } from './audit.ts';
import { ensureBound, type BindDeps } from './binding.ts';
import type { Feature } from './brokers/features.ts';
import type { Ops } from './brokers/ops.ts';
import { BrokerError, UnsupportedError, UnsupportedValueError, type Broker, type Brokers, type OpCtx } from './brokers/types.ts';
import { clientScript } from './client-script.ts';
import { addNotice, requireConsent } from './consent.ts';
import { hideBrokerOnMe } from './me-wording.ts';
import { guideText } from './guide.ts';
import { linkTtlMs, validity } from './link-mail.ts';
import {
  CHART_UNITS, dateParam, INDEX_CHART_PERIODS, InputError, kstDate, parseAvailable, parseChartQuery, parseCode, parseConfirm, parseOrder, parseSearchQuery,
  parseSymbol, STOCK_CHART_PERIODS, type ChartQuery,
} from './input.ts';
import type { Mailer } from './mailer.ts';
import { linkRoutes } from './links.ts';
import { placeOrder, runPrepared, type OrderTools } from './orders.ts';
import { StockNames } from './stock-names.ts';
import { linkCreatedPage } from './admin-pages.ts';
import {
  adminRoutes, adminTop, brokerMissingMessage, formBroker, modeNotOfferedMessage, NO_BROKER_CHOICE, type AdminDeps,
} from './admin-routes.ts';
import { adminPage, COPY_SCRIPT_SRC, messagePage, userOrdersPage } from './pages.ts';
import { hasMailDomain, type HasMailDomain, type VerifyTurnstile } from './public-guard.ts';
import { PERMISSIONS, type BrokerId, type Mode, type Permission, type Store, type User } from './store.ts';

export interface AdminOptions {
  /** Access JWT 를 검증해 관리자 이메일을 돌려준다. 실패·미설정이면 null */
  verify: (jwt: string | undefined) => Promise<string | null>;
}

export interface SiteOptions {
  /** 외부 주소 (예: https://kiwoom-gw.example.com). 관리 POST 의 Origin 검사와 안내문에 쓴다 */
  publicOrigin: string;
  /** 사용자가 키움에 등록할 서버 IP */
  serverIp: string;
}

export interface Deps {
  store: Store;
  /** 이 서버에 붙은 증권사. 사용자마다 그 사용자의 broker 로 고른다 */
  brokers: Brokers;
  /** 주문 기록 (주문을 적을 때, 관리 화면에 최근 주문을 보여 줄 때) */
  orderLog: OrderLog;
  /** 조회 응답에서 배운 종목명 (주문 기록과 관리 화면에 쓴다). 없으면 메모리에만 둔다 */
  stockNames?: StockNames;
  admin: AdminOptions;
  site: SiteOptions;
  /** 지금 시각(ms). 테스트에서 바꿔 끼운다 (기본 Date.now) */
  now?: () => number;
  /** 메일 발송 (Cloudflare Email Sending + 예산). 없으면 공개 신청·링크 다시 받기는 닫힌다 */
  mailer?: Mailer;
  /** 공개 신청서의 Turnstile 확인 */
  verifyTurnstile?: VerifyTurnstile;
  /** 메일 도메인(MX) 확인. 기본은 DNS 조회 */
  hasMailDomain?: HasMailDomain;
  turnstileSiteKey?: string;
  /** 운영자 문의처 (OPERATOR_CONTACT). 없으면 신청을 열지 않는다 */
  operatorContact?: string | null;
}

/** keyRefused: GET /me 에서 처음 쓰는 키를 증권사가 거절한 이유 (묶기가 넘겨줌). creds: 그 증권사의 parseCreds 가 돌려준 키 */
type Env = {
  Variables: {
    user: User; broker: Broker<any>; creds: unknown; adminEmail: string; keyRefused: BrokerError | undefined; arrivedAt: number;
    /** /api: 이 요청이 인증한 접속 토큰의 해시 (주문을 보내기 직전에 지금 사용자의 것과 비교한다) */
    authTokenHash: string | null;
  };
};

/** 관리·초대 HTML 응답 공통 헤더 */
const PAGE_HEADERS: Record<string, string> = {
  // no-transform: Cloudflare 의 메일 주소 가리기가 HTML 을 고치지 않게 한다 (CSP 가 그 해독 스크립트를 막아 주소가 가려진 채로 보였다)
  'cache-control': 'no-store, no-transform',
  // same-origin: 다른 사이트로는 주소(초대 링크 등)를 보내지 않는다. no-referrer 로 하면 브라우저가
  // POST 의 Origin 을 "null" 로 보내서, 관리 화면 자기 폼까지 아래 Origin 검사에 막힌다.
  'referrer-policy': 'same-origin',
  'x-frame-options': 'DENY',
  'x-content-type-options': 'nosniff',
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
};

const TURNSTILE_ORIGIN = 'https://challenges.cloudflare.com';
/** /apply·/recover 신청서에만: Turnstile 위젯의 스크립트와 iframe 을 허용 */
const TURNSTILE_PAGE_HEADERS: Record<string, string> = {
  ...PAGE_HEADERS,
  'content-security-policy': `${PAGE_HEADERS['content-security-policy']}; script-src ${TURNSTILE_ORIGIN}; frame-src ${TURNSTILE_ORIGIN}`,
};

/** 통합 키 화면에만: 복사 스크립트 하나를 해시로 허용 */
const COPY_PAGE_HEADERS: Record<string, string> = {
  ...PAGE_HEADERS,
  'content-security-policy': `${PAGE_HEADERS['content-security-policy']}; script-src ${COPY_SCRIPT_SRC}`,
};

function page(c: Context, html: string, status: ContentfulStatusCode = 200, opts: { turnstile?: boolean; copyScript?: boolean } = {}) {
  return c.html(html, status, opts.turnstile ? TURNSTILE_PAGE_HEADERS : opts.copyScript ? COPY_PAGE_HEADERS : PAGE_HEADERS);
}

function formValues(v: unknown): string[] {
  return (Array.isArray(v) ? v : v === undefined ? [] : [v]).map(String);
}

function parseUserForm(form: Record<string, unknown>): { name: string; mode: Mode; permissions: Permission[] } {
  const name = String(form.name ?? '').trim().slice(0, 40);
  if (!name) throw new InputError('이름을 입력하세요.');
  const mode: Mode = form.mode === 'real' ? 'real' : 'mock';
  const picked = new Set(formValues(form.perm));
  return { name, mode, permissions: PERMISSIONS.filter((p) => picked.has(p)) };
}

/** 그 증권사에 맞춘 사용자 폼: 증권사가 주지 않는 모드는 400, 증권사가 쓰지 않는 권한은 버린다 */
function fitBroker<T extends { mode: Mode; permissions: Permission[] }>(broker: Broker<any>, f: T): T {
  if (!broker.modes.includes(f.mode)) throw new InputError(modeNotOfferedMessage(broker, f.mode));
  return { ...f, permissions: f.permissions.filter((p) => broker.permissions.includes(p)) };
}

/**
 * 취소·정정·예약·예약 취소 본문의 confirm 원래 값. 객체가 아닌 본문은 confirm 없음.
 * 증권사를 부르기 전에 꺼내 둔다: 증권사가 본문을 고쳐 써도 보낼지는 바뀌지 않는다.
 * 검사(parseConfirm, 아니면 400)는 증권사가 본문을 읽은 뒤에 하므로 본문 오류의 순서는 증권사가 정한 그대로다
 */
function rawConfirm(body: unknown): unknown {
  return body && typeof body === 'object' ? (body as Record<string, unknown>).confirm : undefined;
}

/** 요청 하나가 읽는 사용자: 저장된 기록의 얼린 사본 (안의 권한 목록·동의 기록까지 얼린다) */
function frozenUser(u: User): User {
  return Object.freeze({
    ...u,
    permissions: Object.freeze([...u.permissions]) as Permission[],
    consent: u.consent && Object.freeze({ ...u.consent }),
  });
}

const LAST_USED_WRITE_MS = 60_000;

/** 사용자 한 명의 주문 기록 화면에 보여 주는 건수 */
const USER_ORDERS_SHOWN = 500;

/** 공개 이미지 (assets/ 폴더, 이름이 목록에 있는 것만) */
const IMAGES = new Map([
  ['kiwoom-simple-auth-qr.png', 'image/png'],
  ['kiwoom-simple-auth-qr-normal.jpg', 'image/jpeg'],
]);
const ASSET_DIR = new URL('../assets/', import.meta.url);

export function createApp(deps: Deps) {
  const { store, brokers, orderLog } = deps;
  const now = deps.now ?? Date.now;
  const publicOrigin = deps.site.publicOrigin;
  const binding: BindDeps = { store, brokers };
  /** 그 사용자의 증권사 메모리(토큰·접속)를 지운다 (정지·키 묶음 해제·삭제) */
  const dropUser = (u: User) => brokers[u.broker]?.dropUser(u.id);
  /** 주문 기록·시계·이중 주문 표: 앱 하나에 하나. 주문 요청 여섯 가지 모두 src/orders.ts 가 이것으로 처리한다 (증권사에는 주지 않는다) */
  const stockNames = deps.stockNames ?? new StockNames();
  const nameOf = (code: string) => stockNames.get(code);
  const orderTools: OrderTools = { log: orderLog, now, recentOrders: new Map(), nameOf };
  const app = new Hono<Env>();

  app.get('/health', (c) => c.json({ ok: true }));

  // 루트도 같은 사용법: 에이전트는 도메인만 알면 여기서 읽는다
  app.get('/', (c) => c.text(guideText(deps.site.publicOrigin)));
  app.get('/guide', (c) => c.text(guideText(deps.site.publicOrigin)));
  // 에이전트가 호출 코드를 직접 짜지 않도록 미리 만든 클라이언트
  app.get('/stock_openapi_gw.py', (c) => c.text(clientScript(deps.site.publicOrigin)));
  // 가이드·초대 화면의 화면 캡처 (에이전트가 사용자에게 보여 줄 수 있음)
  app.get('/img/:name', (c) => {
    const name = c.req.param('name');
    const type = IMAGES.get(name);
    if (!type) return c.json({ error: '없는 주소입니다.' }, 404);
    return c.body(readFileSync(new URL(name, ASSET_DIR)), 200, { 'content-type': type, 'cache-control': 'public, max-age=86400' });
  });

  // ── /admin (Cloudflare Access 로그인 + 같은 출처 POST 만) ──
  const adminGate = async (c: Context<Env>, next: () => Promise<void>) => {
    const email = await deps.admin.verify(c.req.header('cf-access-jwt-assertion'));
    if (!email) return page(c, messagePage('접근 거부', '관리자 로그인이 확인되지 않았습니다.'), 403);
    if (c.req.method === 'POST' && c.req.header('origin') !== new URL(deps.site.publicOrigin).origin) {
      return page(c, messagePage('접근 거부', '다른 사이트에서 보낸 요청은 받지 않습니다.'), 403);
    }
    c.set('adminEmail', email);
    await next();
  };
  app.use('/admin', adminGate);
  app.use('/admin/*', adminGate);

  const back = (c: Context) => c.redirect('/admin', 303);
  const userOr404 = (id: string) => {
    const u = store.getUser(id);
    if (!u) throw new InputError('없는 사용자입니다.');
    return u;
  };
  /** 이 서버의 그 증권사. 없으면 400 (아무것도 바꾸지 않고 링크도 만들지 않는다) */
  const brokerHere = (id: BrokerId): Broker<any> => {
    const b = brokers[id];
    if (!b) throw new InputError(brokerMissingMessage(id));
    return b;
  };

  const adminDeps: AdminDeps = {
    store, brokers, publicOrigin, mailer: deps.mailer, verifyTurnstile: deps.verifyTurnstile, operatorContact: deps.operatorContact,
  };

  // 주문 기록은 주소의 조건(broker, user, side, outcome, code)에 맞는 것 중 최근 100건
  app.get('/admin', (c) => {
    const filter = parseOrderFilter(c.req.query());
    const { orders, total } = orderLog.search(filter, 100, nameOf);
    return page(c, adminPage(c.get('adminEmail'), store.listUsers(), orders, adminTop(adminDeps), brokers, orderLog.countsByUser(), { filter, total, users: orderLog.users(), nameOf }));
  });

  // 사용자 한 명의 주문 기록 (최근 USER_ORDERS_SHOWN 건). 삭제된 사용자도 기록이 남아 있으면 보인다
  app.get('/admin/users/:id/orders', (c) => {
    const id = c.req.param('id');
    const user = store.getUser(id) ?? null;
    const { orders, total } = orderLog.forUser(id, USER_ORDERS_SHOWN);
    if (!user && total === 0) return page(c, messagePage('없는 사용자', '없는 사용자이고 주문 기록도 없습니다.'), 404);
    return page(c, userOrdersPage(user, orders, total, brokers, nameOf));
  });

  // 사용자 추가: 폼의 증권사 (칸이 없으면 키움). 그 증권사가 이 서버에 있어야 하고, 모드·권한은 그 증권사에 맞춘다
  app.post('/admin/users', async (c) => {
    const form = await c.req.parseBody({ all: true });
    const id = formBroker(form.broker);
    if (id === null) throw new InputError(NO_BROKER_CHOICE);
    store.createUser({ ...fitBroker(brokerHere(id), parseUserForm(form)), broker: id });
    return back(c);
  });

  // 고치기: 증권사는 바꾸지 않는다 (증권사 바꾸기는 /admin/users/:id/broker). 모드·권한은 본문을 읽은 뒤의 그 사용자의 증권사에 맞춘다
  app.post('/admin/users/:id', async (c) => {
    userOr404(c.req.param('id'));
    const form = await c.req.parseBody({ all: true });
    const u = userOr404(c.req.param('id'));
    store.updateUser(u.id, fitBroker(brokerHere(u.broker), parseUserForm(form)));
    return back(c);
  });

  // 화면에 한 번 보여 주는 초대 링크. 메일의 초대 링크와 같은 7일, 같은 /l/ 주소 (예전 /invite/ 링크도 그대로 열린다).
  // 링크 화면이 그 사용자의 증권사를 쓴다: 이 서버에 없는 증권사면 만들지 않는다
  app.post('/admin/users/:id/invite', (c) => {
    const u = userOr404(c.req.param('id'));
    const broker = brokerHere(u.broker);
    const ttl = linkTtlMs('invite');
    const raw = store.createLink('invite', { userId: u.id }, ttl);
    return page(c, linkCreatedPage(u, 'invite', `${publicOrigin}/l/${raw}`, validity(ttl), broker), 200, { copyScript: true });
  });

  app.post('/admin/users/:id/suspend', (c) => {
    const u = userOr404(c.req.param('id'));
    store.updateUser(u.id, { status: 'suspended' });
    dropUser(u);
    return back(c);
  });

  // 정지된 사용자만 되돌린다: 접속 토큰이 있으면 사용 중, 없으면 승인됨(초대 링크로 키 입력)
  app.post('/admin/users/:id/resume', (c) => {
    const u = userOr404(c.req.param('id'));
    if (u.status !== 'suspended') throw new InputError('정지된 사용자만 재개할 수 있습니다.');
    store.updateUser(u.id, { status: u.tokenHash ? 'active' : 'approved' });
    return back(c);
  });

  app.post('/admin/users/:id/unpin', (c) => {
    const u = userOr404(c.req.param('id'));
    // 키 지문을 지운다. 그 사용자의 다음 요청이 그때 보낸 키를 다시 묶는다
    store.updateUser(u.id, { keyPin: null });
    dropUser(u);
    return back(c);
  });

  app.post('/admin/users/:id/delete', (c) => {
    const u = userOr404(c.req.param('id'));
    store.deleteUser(u.id);
    dropUser(u);
    return back(c);
  });

  // 신청 받기, 신청 승인·거절, 운영자 메일 (위의 adminGate 뒤)
  app.route('/', adminRoutes(adminDeps, page));

  // ── 공개 신청 (누구나, 같은 출처 POST 만) ─────────────────
  app.route('/', publicRoutes({
    store, brokers, publicOrigin, now,
    mailer: deps.mailer,
    verifyTurnstile: deps.verifyTurnstile,
    hasMailDomain: deps.hasMailDomain ?? hasMailDomain,
    turnstileSiteKey: deps.turnstileSiteKey,
    operatorContact: deps.operatorContact,
  }, page));

  // ── 일회용 링크 /l/:token, 예전 초대 /invite/:token (GET 은 보기만, POST 에서 한 번 쓴다) ──
  app.route('/', linkRoutes({ store, brokers, publicOrigin, serverIp: deps.site.serverIp, now, operatorContact: deps.operatorContact }, page));

  // ── /api ─────────────────────────────────────────────
  const api = new Hono<Env>();

  // 바깥쪽: 응답이 만들어진 뒤 (오류 응답 포함) 옛 고지 동의 사용자에게 notice 를 더한다.
  // me 는 그 바깥에서 한 번 더: 답(오류 답 포함)이 증권사 이름을 말하지 않게 고쳐 쓴다 (use 를 따로 두지 않는다: route-gating 테스트)
  const notice = addNotice();
  const hideBroker = hideBrokerOnMe(brokers);
  api.use('*', (c, next) => (c.req.path === '/api/me' ? hideBroker(c, () => notice(c, next)) : notice(c, next)));

  api.use('*', async (c, next) => {
    c.set('arrivedAt', Date.now()); // 주문의 체결 기다림은 묶기 전, 요청이 도착한 때부터 잰다 (FillWatch 처럼 Date.now 기준)
    const { user: record, broker, creds } = authenticate(store, brokers, c.req.raw.headers);
    // 이 요청이 읽는 사용자는 저장된 기록의 얼린 사본 하나 (증권사의 prove·op 에도 이것을 준다).
    // 누구도 저장된 기록이나, 기록 줄·권한 검사가 읽는 사용자를 바꾸지 못한다
    const user = frozenUser(record);
    c.set('user', user); // 묶기에서 막혀도 notice 를 붙일 수 있게 일찍 둔다
    c.set('authTokenHash', user.tokenHash);
    c.set('broker', broker); // notice 는 이 증권사의 고지와 비교한다 (사용자와 같이 일찍)
    const last = user.lastUsedAt ? Date.parse(user.lastUsedAt) : 0;
    if (Date.now() - last > LAST_USED_WRITE_MS) store.updateUser(user.id, { lastUsedAt: new Date().toISOString() });
    // 키 묶기는 처리 전에. 막히면 처리하지 않는다 (주문이 남의 키로 나가지 않게)
    /**
     * 기다리는 사이 사용자가 삭제·정지됐거나, 키 묶음이 풀렸거나, 접속 토큰·증권사가 바뀌었으면, 이 요청이 그 뒤에
     * 증권사 메모리에 다시 남긴 것(토큰 등)을 지운다. 그때의 dropUser 는 이 요청이 나중에 받은 토큰을 지우지 못한다
     */
    const forgetIfChanged = () => {
      const now = store.getUser(user.id);
      const same = now && now.status === 'active' && now.broker === broker.id && now.tokenHash === user.tokenHash && now.keyPin === broker.fingerprint(creds);
      if (!same) broker.dropUser(user.id);
    };
    try {
      await ensureBound(binding, user, broker, creds);
    } catch (err) {
      forgetIfChanged();
      // GET /me 만: 처음 쓰는 키를 키움이 거절했으면 me 가 그 이유를 알린다 (첫 사용 확인용). 아무것도 묶이지 않았다.
      // 키움이 답하지 않은 경우(연결 실패·시간 초과, answered 아님)와 다른 사용자의 키 403 은 그대로 던진다
      const refusedOnMe = c.req.method === 'GET' && c.req.path === '/api/me' && err instanceof BrokerError && err.answered;
      if (!refusedOnMe) throw err;
      c.set('keyRefused', err);
    }
    // 묶기(증권사의 키 증명)를 기다리는 동안 운영자가 바꾼 권한·모드를 이 요청도 따르게, 마지막 기다림 뒤에 다시 읽어 얼린다
    const fresh = frozenUser(store.getUser(user.id) ?? record);
    c.set('user', fresh);
    // 그 사이 증권사나 모드가 바뀌었으면 처음 확인(authenticate)과 같은 답으로 막는다: 이 증권사·이 키로 다른 증권사나 없는 모드를 다루지 않는다.
    // 증권사 바꾸기로 접속 토큰까지 죽었으면 새 요청과 같은 401
    if (brokers[fresh.broker] !== broker) {
      forgetIfChanged();
      throw fresh.tokenHash !== user.tokenHash ? new AuthError(401, NO_TOKEN_MESSAGE) : new AuthError(403, BROKER_UNAVAILABLE_MESSAGE);
    }
    if (!broker.modes.includes(fresh.mode)) throw new AuthError(403, modeUnavailableMessage(broker, fresh.mode));
    // 고지 동의는 묶기 다음, 핸들러 전에 (정지·다른 사용자의 키 답이 동의 답보다 먼저). 이 사용자의 증권사 고지와 비교한다
    requireConsent(c, fresh, broker, now());
    c.set('creds', creds);
    try {
      await next();
    } finally {
      forgetIfChanged();
    }
  });

  /** 증권사 기능에 넘기는 것. user 는 요청의 얼린 사본 (위 미들웨어) */
  const ctx = (c: { get: (k: 'user' | 'creds') => unknown }): OpCtx => ({
    user: c.get('user') as User,
    creds: c.get('creds'),
  });

  /**
   * 주문을 보내기 직전에 공통 주문 코드(src/orders.ts)가 부르는 확인: 이 요청의 사용자가 지금도 같은 증권사·같은 접속 토큰이고
   * 사용 중인가 (증권사 기능을 기다리는 사이 정지·증권사 변경·키 재발급). 아니면 새 요청이 받을 답으로 던진다.
   * 접속 토큰은 이 요청이 인증한 그 토큰과 비교한다 (미들웨어가 나중에 다시 읽은 사본은 그 사이 재발급된 토큰을 가질 수 있다)
   */
  const unchangedUser = (c: { get: (k: 'user' | 'authTokenHash') => unknown }) => {
    const user = c.get('user') as User;
    const tokenHash = c.get('authTokenHash') as string | null;
    return () => requireUnchanged(store, { id: user.id, broker: user.broker, tokenHash });
  };

  /** 사용자의 증권사에서 이 기능을 꺼낸다. 없으면 증권사를 부르기 전에 501 (UnsupportedError) */
  const opOf = <K extends keyof Ops>(c: { get: (k: 'broker') => unknown }, feature: Feature, name: K): NonNullable<Ops<any>[K]> => {
    const broker = c.get('broker') as Broker<any>;
    const op = broker.ops[name];
    if (broker.features[feature] === false || !op) throw new UnsupportedError(broker, feature);
    return op;
  };

  /** 기능이 일부 값만 되는 증권사(표의 값이 배열)에서 이 값이 표에 없으면 400 (UnsupportedValueError). 표가 true 면 아무것도 하지 않는다 */
  const requireValue = (c: { get: (k: 'broker') => unknown }, feature: Feature, token: string): void => {
    const broker = c.get('broker') as Broker<any>;
    const list = broker.features[feature];
    if (Array.isArray(list) && !list.includes(token)) throw new UnsupportedValueError(broker, feature, list);
  };

  /** 그 사용자의 증권사가 이 기능에서 미국 종목(티커)을 받는가 (아니면 티커는 증권사를 부르기 전에 400) */
  const takesUs = (c: Context<Env>, feature: Feature): boolean => (c.get('broker') as Broker<any>).usFeatures?.includes(feature) ?? false;
  /** 시세 주소의 종목 */
  const symbolOf = (c: Context<Env>, feature: Feature): string => parseSymbol(c.req.param('code') ?? '', takesUs(c, feature));

  /** 차트 질의를 공개 API 의 어휘로 읽고, 그 증권사 표에 있는 기간·단위인지 본다 */
  const chartQuery = (c: Context<Env>, feature: 'chart' | 'index-chart'): ChartQuery => {
    const periods = feature === 'chart' ? STOCK_CHART_PERIODS : INDEX_CHART_PERIODS;
    const q = parseChartQuery(c.req.query(), periods, kstDate(now()), CHART_UNITS);
    requireValue(c, feature, q.unit === null ? q.period : `${q.period}:${q.unit}`);
    return q;
  };

  api.get('/me', async (c) => {
    const u = c.get('user');
    const broker = c.get('broker');
    const who = { name: u.name, mode: u.mode, permissions: u.permissions };
    // 증권사 이름(broker, brokerName)은 me 에 넣지 않는다. 되는 기능과, 그중 미국 종목(티커)을 받는 기능만 알린다
    const brokerInfo = { features: broker.features, usFeatures: broker.usFeatures ?? [] };
    // 계좌번호는 증권사에 묻는다. 증권사가 거절해도 me 는 접속 토큰 확인용이라 200 으로 이유와 함께 답한다.
    // me 는 501 로 답하지 않는다: 계좌를 묻는 기능이 없는 증권사면 accounts 는 null
    const refused = c.get('keyRefused');
    if (refused) return c.json({ ...who, accounts: null, accountsError: refused.message, ...brokerInfo });
    const op = broker.ops.accountNumbers;
    if (!op) return c.json({ ...who, accounts: null, ...brokerInfo });
    try {
      const accounts = await op(ctx(c));
      return c.json({ ...who, accounts: accounts.length > 0 ? accounts : null, ...brokerInfo });
    } catch (err) {
      if (!(err instanceof BrokerError)) throw err;
      return c.json({ ...who, accounts: null, accountsError: err.message, ...brokerInfo });
    }
  });

  // /stocks/:code 보다 먼저 둔다 ("search" 가 종목코드로 읽히지 않게)
  api.get('/stocks/search', async (c) => {
    const op = opOf(c, 'search', 'searchStocks');
    requirePermission(c.get('user'), 'info');
    const q = parseSearchQuery(c.req.query('q'));
    return c.json(stockNames.learnFrom(await op(ctx(c), q)));
  });

  api.get('/stocks/:code', async (c) => {
    const op = opOf(c, 'stock', 'stockInfo');
    requirePermission(c.get('user'), 'info');
    const code = symbolOf(c, 'stock');
    // 응답의 종목명을 배워 둔다 (주문 기록에 쓴다). 현재가·종목 검색·잔고에서만
    return c.json(stockNames.learnFrom(await op(ctx(c), code)));
  });

  api.get('/stocks/:code/chart', async (c) => {
    const op = opOf(c, 'chart', 'stockChart');
    requirePermission(c.get('user'), 'info');
    const code = symbolOf(c, 'chart');
    return c.json(await op(ctx(c), code, chartQuery(c, 'chart')));
  });

  api.get('/stocks/:code/orderbook', async (c) => {
    const op = opOf(c, 'orderbook', 'orderbook');
    requirePermission(c.get('user'), 'info');
    const code = symbolOf(c, 'orderbook');
    return c.json(await op(ctx(c), code));
  });

  api.get('/stocks/:code/profile', async (c) => {
    const op = opOf(c, 'profile', 'stockProfile');
    requirePermission(c.get('user'), 'info');
    const code = symbolOf(c, 'profile');
    return c.json(await op(ctx(c), code));
  });

  api.get('/stocks/:code/investors', async (c) => {
    const op = opOf(c, 'investors', 'stockInvestors');
    requirePermission(c.get('user'), 'info');
    const code = parseCode(c.req.param('code'));
    return c.json(await op(ctx(c), code, c.req.query(), kstDate(now())));
  });

  api.get('/stocks/:code/investors/total', async (c) => {
    const op = opOf(c, 'investors-total', 'stockInvestorsTotal');
    requirePermission(c.get('user'), 'info');
    const code = parseCode(c.req.param('code'));
    return c.json(await op(ctx(c), code, c.req.query(), kstDate(now())));
  });

  api.get('/stocks/:code/strength', async (c) => {
    const op = opOf(c, 'strength', 'strength');
    requirePermission(c.get('user'), 'info');
    const code = parseCode(c.req.param('code'));
    return c.json(await op(ctx(c), code, c.req.query()));
  });

  api.get('/stocks/:code/after-hours', async (c) => {
    const op = opOf(c, 'after-hours', 'afterHours');
    requirePermission(c.get('user'), 'info');
    const code = parseCode(c.req.param('code'));
    return c.json(await op(ctx(c), code));
  });

  api.get('/stocks/:code/short', async (c) => {
    const op = opOf(c, 'short', 'shortSelling');
    requirePermission(c.get('user'), 'info');
    const code = parseCode(c.req.param('code'));
    return c.json(await op(ctx(c), code, c.req.query(), now()));
  });

  api.get('/stocks/:code/credit', async (c) => {
    const op = opOf(c, 'credit', 'credit');
    requirePermission(c.get('user'), 'info');
    const code = parseCode(c.req.param('code'));
    return c.json(await op(ctx(c), code, c.req.query(), kstDate(now())));
  });

  api.get('/market/investors', async (c) => {
    const op = opOf(c, 'market-investors', 'marketInvestors');
    requirePermission(c.get('user'), 'info');
    return c.json(await op(ctx(c), c.req.query()));
  });

  api.get('/rankings/:kind', async (c) => {
    const op = opOf(c, 'rank', 'rankings');
    requirePermission(c.get('user'), 'info');
    const kind = c.req.param('kind');
    requireValue(c, 'rank', kind.trim());
    return c.json(await op(ctx(c), kind, c.req.query()));
  });

  api.get('/themes', async (c) => {
    const op = opOf(c, 'themes', 'themes');
    requirePermission(c.get('user'), 'info');
    return c.json(await op(ctx(c), c.req.query()));
  });

  api.get('/themes/:code', async (c) => {
    const op = opOf(c, 'themes', 'theme');
    requirePermission(c.get('user'), 'info');
    return c.json(await op(ctx(c), c.req.param('code'), c.req.query()));
  });

  api.get('/sectors', async (c) => {
    const op = opOf(c, 'sectors', 'sectors');
    requirePermission(c.get('user'), 'info');
    return c.json(await op(ctx(c), c.req.query()));
  });

  api.get('/sectors/investors', async (c) => {
    const op = opOf(c, 'sector-investors', 'sectorInvestors');
    requirePermission(c.get('user'), 'info');
    return c.json(await op(ctx(c), c.req.query()));
  });

  api.get('/sectors/:code/stocks', async (c) => {
    const op = opOf(c, 'sectors', 'sectorStocks');
    requirePermission(c.get('user'), 'info');
    return c.json(await op(ctx(c), c.req.param('code'), c.req.query()));
  });

  api.get('/etf/:code', async (c) => {
    const op = opOf(c, 'etf', 'etf');
    requirePermission(c.get('user'), 'info');
    const code = parseCode(c.req.param('code'));
    return c.json(await op(ctx(c), code, c.req.query()));
  });

  api.get('/etfs', async (c) => {
    const op = opOf(c, 'etf', 'etfList');
    requirePermission(c.get('user'), 'info');
    return c.json(await op(ctx(c), c.req.query()));
  });

  api.get('/news', async (c) => {
    const op = opOf(c, 'news', 'news');
    requirePermission(c.get('user'), 'info');
    return c.json(await op(ctx(c), c.req.query()));
  });

  api.get('/news/:id', async (c) => {
    const op = opOf(c, 'news', 'newsDetail');
    requirePermission(c.get('user'), 'info');
    return c.json(await op(ctx(c), c.req.param('id')));
  });

  api.get('/index/:code', async (c) => {
    const op = opOf(c, 'index', 'indexInfo');
    requirePermission(c.get('user'), 'info');
    const code = c.req.param('code');
    requireValue(c, 'index', code.trim());
    return c.json(await op(ctx(c), code));
  });

  api.get('/index/:code/chart', async (c) => {
    const op = opOf(c, 'index-chart', 'indexChart');
    requirePermission(c.get('user'), 'info');
    const code = c.req.param('code');
    requireValue(c, 'index', code.trim());
    return c.json(await op(ctx(c), code, chartQuery(c, 'index-chart')));
  });

  api.get('/balance', async (c) => {
    const op = opOf(c, 'balance', 'balance');
    requirePermission(c.get('user'), 'balance');
    return c.json(stockNames.learnFrom(await op(ctx(c))));
  });

  api.get('/cash', async (c) => {
    const op = opOf(c, 'cash', 'cash');
    requirePermission(c.get('user'), 'balance');
    return c.json(await op(ctx(c)));
  });

  api.get('/history', async (c) => {
    const op = opOf(c, 'history', 'history');
    requirePermission(c.get('user'), 'balance');
    return c.json(await op(ctx(c), c.req.query(), kstDate(now())));
  });

  api.get('/pnl', async (c) => {
    const op = opOf(c, 'pnl', 'realizedPnl');
    requirePermission(c.get('user'), 'balance');
    const raw = c.req.query('code');
    const code = raw ? parseCode(raw) : null;
    return c.json(await op(ctx(c), c.req.query(), kstDate(now()), code));
  });

  api.get('/pnl/today', async (c) => {
    const op = opOf(c, 'pnl', 'todayPnl');
    requirePermission(c.get('user'), 'balance');
    const code = parseCode(c.req.query('code') ?? '');
    return c.json(await op(ctx(c), code));
  });

  api.get('/journal', async (c) => {
    const op = opOf(c, 'journal', 'journal');
    requirePermission(c.get('user'), 'balance');
    return c.json(await op(ctx(c), c.req.query(), kstDate(now())));
  });

  // 주문 내역·상태는 잔고·매수·매도 중 하나만 있어도 본다. 고정 경로를 /orders/:orderNo 보다 먼저 둔다
  const ORDER_VIEW: Permission[] = ['balance', 'buy', 'sell'];

  api.get('/orders/open', async (c) => {
    const op = opOf(c, 'orders', 'openOrders');
    requireAnyPermission(c.get('user'), ORDER_VIEW);
    return c.json(await op(ctx(c)));
  });

  // 날짜가 없거나 오늘이면 오늘 체결(ka10076), 지난 날짜면 그날의 체결 하나하나(kt00009)
  api.get('/orders/filled', async (c) => {
    // 어느 쪽을 쓸지는 날짜를 읽어야 알지만 날짜는 권한 검사 뒤에 읽으므로 둘 다 먼저 꺼낸다
    const todayOp = opOf(c, 'orders', 'filledOrders');
    const pastOp = opOf(c, 'orders', 'fillsOn');
    requireAnyPermission(c.get('user'), ORDER_VIEW);
    const date = dateParam(c.req.query('date'), 'date');
    if (date === null || date === kstDate(now())) {
      return c.json(await todayOp(ctx(c)));
    }
    return c.json(await pastOp(ctx(c), date));
  });

  api.get('/orders/available', async (c) => {
    const op = opOf(c, 'available', 'available');
    const q = parseAvailable(c.req.query(), takesUs(c, 'available'));
    requirePermission(c.get('user'), q.side);
    return c.json(await op(ctx(c), q));
  });

  for (const side of ['buy', 'sell'] as const) {
    api.post(`/orders/${side}`, async (c) => {
      opOf(c, 'order', 'beginOrder'); // 없으면 미리보기 전에 501
      requirePermission(c.get('user'), side);
      const order = parseOrder(await c.req.json().catch(() => null), takesUs(c, 'order'));
      requireValue(c, 'order', order.type);
      // 미리보기·이중 주문 막기·기록·한 번만 보내기는 증권사와 상관없이 여기서 (증권사는 보내기와 체결 확인만)
      const r = await placeOrder(c.get('broker'), ctx(c), side, order, orderTools, unchangedUser(c), c.get('arrivedAt'));
      return c.json(r.body, r.status);
    });
  }

  // 취소·정정·예약 본문에는 증권사 형식의 값(주문번호 등)이 있어 증권사가 읽고 PreparedOrder 로 설명만 한다.
  // 보낼지(confirm)는 증권사를 부르기 전에 본문에서 원래 값을 꺼내 두고, 증권사가 PreparedOrder 를 만든 뒤 검사한다.
  // 미리보기·이중 주문 막기·기록·한 번만 보내기는 매수·매도처럼 여기서 (runPrepared)
  for (const action of ['cancel', 'modify'] as const) {
    api.post(`/orders/${action}`, async (c) => {
      const op = opOf(c, 'amend', 'amendOrder');
      requireAnyPermission(c.get('user'), ['buy', 'sell']);
      const body: unknown = await c.req.json().catch(() => null);
      const confirm = rawConfirm(body);
      const prepared = await op(ctx(c), action, body);
      const r = await runPrepared(c.get('broker'), ctx(c), prepared, parseConfirm(confirm), orderTools, unchangedUser(c));
      return c.json(r.body, r.status);
    });
  }

  // 예약주문: 조회는 다른 주문 조회처럼 잔고·매수·매도 중 하나, 예약 매수·매도는 매수·매도 권한, 예약 취소는 둘 중 하나
  api.get('/reservations', async (c) => {
    const op = opOf(c, 'reservations', 'reservations');
    requireAnyPermission(c.get('user'), ORDER_VIEW);
    const date = dateParam(c.req.query('date'), 'date');
    const registered = dateParam(c.req.query('registered'), 'registered');
    return c.json(await op(ctx(c), date, kstDate(now()), registered));
  });

  for (const side of ['buy', 'sell'] as const) {
    api.post(`/reservations/${side}`, async (c) => {
      const op = opOf(c, 'reservations', 'placeReservation');
      requirePermission(c.get('user'), side);
      const body: unknown = await c.req.json().catch(() => null);
      const confirm = rawConfirm(body);
      const prepared = await op(ctx(c), side, body);
      const r = await runPrepared(c.get('broker'), ctx(c), prepared, parseConfirm(confirm), orderTools, unchangedUser(c));
      return c.json(r.body, r.status);
    });
  }

  api.post('/reservations/cancel', async (c) => {
    const op = opOf(c, 'reservations', 'cancelReservation');
    requireAnyPermission(c.get('user'), ['buy', 'sell']);
    const body: unknown = await c.req.json().catch(() => null);
    const confirm = rawConfirm(body);
    const prepared = await op(ctx(c), body);
    const r = await runPrepared(c.get('broker'), ctx(c), prepared, parseConfirm(confirm), orderTools, unchangedUser(c));
    return c.json(r.body, r.status);
  });

  // 주문번호가 증권사 형식이라 종목코드와 함께 그대로 넘긴다 (주문번호 오류가 먼저)
  api.get('/orders/:orderNo', async (c) => {
    const op = opOf(c, 'orders', 'orderStatus');
    requireAnyPermission(c.get('user'), ORDER_VIEW);
    return c.json(await op(ctx(c), c.req.param('orderNo'), c.req.query('code') ?? ''));
  });

  api.get('/conditions', async (c) => {
    const op = opOf(c, 'conditions', 'conditionList');
    requirePermission(c.get('user'), 'condition');
    return c.json(await op(ctx(c)));
  });

  api.post('/conditions/:seq/search', async (c) => {
    const op = opOf(c, 'conditions', 'conditionSearch');
    requirePermission(c.get('user'), 'condition');
    return c.json(await op(ctx(c), c.req.param('seq')));
  });

  api.get('/probe/realtime', async (c) => {
    const op = opOf(c, 'probe', 'realtimeProbe');
    requirePermission(c.get('user'), 'info');
    return c.json(await op(ctx(c)));
  });

  app.route('/api', api);

  app.notFound((c) => c.json({ error: '없는 주소입니다.' }, 404));

  app.onError((err, c) => {
    if (err instanceof AuthError) return c.json({ error: err.message }, err.status);
    if (err instanceof InputError) return c.json({ error: err.message }, 400);
    if (err instanceof UnsupportedError) {
      return c.json({ error: err.message, code: 'NOT_SUPPORTED', broker: err.broker.id, feature: err.feature }, 501);
    }
    if (err instanceof UnsupportedValueError) {
      return c.json({ error: err.message, code: 'NOT_SUPPORTED', broker: err.broker.id, feature: err.feature, allowed: err.allowed }, 400);
    }
    if (err instanceof BrokerError) return c.json(err.body(), err.refused ? 422 : 503);
    // 요청 헤더·본문은 찍지 않는다 (키가 들어 있음). 주소 대신 라우트 패턴, 메시지 대신 오류 이름만
    // (주소와 오류 메시지에 링크 토큰이 들어 있을 수 있다)
    console.error(`[app] ${c.req.method} ${routePath(c)} ${err.name}`);
    return c.json({ error: '서버 오류가 났습니다.' }, 500);
  });

  return app;
}
