import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store, type BrokerId, type Permission } from '../src/store.ts';
import { KiwoomClient } from '../src/brokers/kiwoom/client.ts';
import { keyFingerprint } from '../src/brokers/kiwoom/index.ts';
import { KIWOOM_ONBOARDING } from '../src/brokers/kiwoom/onboarding.ts';
import { FEATURES, type FeatureTable } from '../src/brokers/features.ts';
import type { Ops } from '../src/brokers/ops.ts';
import { BrokerError, type Broker, type Brokers } from '../src/brokers/types.ts';
import { OrderLog } from '../src/audit.ts';
import { createApp } from '../src/app.ts';
import { ENDPOINTS, FakeKiwoom, currentConsent, kiwoomOnly } from './helpers.ts';

const APP_KEY = 'APPKEY-1';

/** 키가 이미 묶이고 고지에 동의한 사용자. brokers: 키움 브로커를 바꿔 끼울 때 */
function setup(o: { permissions?: Permission[]; broker?: BrokerId; brokers?: (kiwoom: Brokers) => Brokers } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'kb-port-'));
  const store = new Store(join(dir, 'users.json'));
  const fake = new FakeKiwoom();
  const orderLog = new OrderLog(join(dir, 'orders.jsonl'));
  const kiwoom = kiwoomOnly({ client: new KiwoomClient(ENDPOINTS, fake.fetch) });
  const app = createApp({
    store, brokers: o.brokers ? o.brokers(kiwoom) : kiwoom, orderLog,
    admin: { verify: async () => null }, site: { publicOrigin: 'https://gw.test', serverIp: '127.0.0.1' },
  });
  const user = store.createUser({ name: 'a', mode: 'mock', permissions: o.permissions ?? ['info'], broker: o.broker });
  const { token } = store.redeemInvite(store.createInvite(user.id))!;
  store.updateUser(user.id, { consent: { ...currentConsent(), broker: user.broker }, keyPin: keyFingerprint(APP_KEY) });
  const headers = { authorization: `Bearer ${token}.${APP_KEY}.SECRET-1` };
  const get = (path: string) => app.request(path, { headers });
  const post = (path: string, body: unknown) =>
    app.request(path, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { fake, get, post, orderLog };
}

test('a user whose broker has no implementation gets 403 and no broker call', async () => {
  const { get, fake } = setup({ broker: 'toss' });
  const r = await get('/api/me');
  assert.equal(r.status, 403);
  assert.deepEqual(await r.json(), { error: '이 계정의 증권사는 이 서버에서 쓸 수 없습니다. 운영자에게 문의하세요.' });
  assert.equal(fake.calls.length, 0);
});

/** 키움 브로커에서 조건검색을 빼고 차트·주문 값을 줄인 증권사 */
const reduced = (b: Brokers): Brokers => {
  const k = b.kiwoom!;
  return {
    kiwoom: {
      ...k,
      features: { ...k.features, conditions: false, chart: ['minute:1', 'day'], order: ['market', 'limit'] },
      ops: { ...k.ops, conditionList: undefined, conditionSearch: undefined },
    },
  };
};

test('an operation the broker does not have answers 501 NOT_SUPPORTED without calling the broker', async () => {
  const { get, fake } = setup({ permissions: ['condition'], brokers: reduced });
  const r = await get('/api/conditions');
  assert.equal(r.status, 501);
  assert.deepEqual(await r.json(), { error: '키움증권에는 조건검색 기능이 없습니다.', code: 'NOT_SUPPORTED', broker: 'kiwoom', feature: 'conditions' });
  assert.equal(fake.apiCalls().length, 0);
});

test('a chart period outside the broker table answers 400 with the allowed values and no broker call', async () => {
  const { get, fake } = setup({ brokers: reduced });
  for (const q of ['period=week', 'period=minute&unit=5']) {
    const r = await get(`/api/stocks/005930/chart?${q}`);
    assert.equal(r.status, 400, q);
    const body: any = await r.json();
    assert.equal(body.code, 'NOT_SUPPORTED');
    assert.equal(body.feature, 'chart');
    assert.deepEqual(body.allowed, ['minute:1', 'day']);
  }
  assert.equal(fake.apiCalls().length, 0);
});

test('an order type outside the broker table is refused before the preview', async () => {
  const { post, fake } = setup({ permissions: ['buy'], brokers: reduced });
  const r = await post('/api/orders/buy', { code: '005930', qty: 1, type: 'best' });
  assert.equal(r.status, 400);
  const body: any = await r.json();
  assert.equal(body.feature, 'order');
  assert.deepEqual(body.allowed, ['market', 'limit']);
  assert.equal(fake.apiCalls().length, 0);
});

test('me lists the feature table of the broker but does not name the broker', async () => {
  const { get } = setup({ brokers: reduced });
  const r = await get('/api/me');
  assert.equal(r.status, 200);
  const body: any = await r.json();
  assert.deepEqual(Object.keys(body), ['name', 'mode', 'permissions', 'accounts', 'features', 'usFeatures']);
  assert.doesNotMatch(JSON.stringify(body), /kiwoom|키움/i);
  assert.equal(body.features.conditions, false);
  assert.deepEqual(body.features.chart, ['minute:1', 'day']);
});

test('a Kiwoom error still answers 422 with kiwoomCode', async () => {
  const { get, fake } = setup();
  fake.reply('/api/dostk/stkinfo', { body: { return_code: 1700, return_msg: 'x' } });
  const r = await get('/api/stocks/005930');
  assert.equal(r.status, 422);
  const body: any = await r.json();
  assert.deepEqual(Object.keys(body), ['error', 'kiwoomCode']);
  assert.deepEqual(body, { error: '키움 오류: x', kiwoomCode: 1700 });
});

/** 키움 브로커의 표·기능을 바꾼 증권사 */
const variant = (features: Partial<FeatureTable>, drop: (keyof Ops)[] = []) => (b: Brokers): Brokers => {
  const k = b.kiwoom!;
  const ops: Partial<Ops<any>> = { ...k.ops };
  for (const name of drop) delete ops[name];
  return { kiwoom: { ...k, features: { ...k.features, ...features }, ops } };
};

async function refusedValue(path: string, features: Partial<FeatureTable>, feature: string, allowed: string[]) {
  const { get, fake } = setup({ brokers: variant(features) });
  const r = await get(path);
  assert.equal(r.status, 400, path);
  const body: any = await r.json();
  assert.equal(body.code, 'NOT_SUPPORTED', path);
  assert.equal(body.feature, feature, path);
  assert.deepEqual(body.allowed, allowed, path);
  assert.equal(fake.apiCalls().length, 0, path);
}

test('an index chart period outside the broker table answers 400 with no broker call', async () => {
  await refusedValue('/api/index/001/chart?period=minute', { 'index-chart': ['day'] }, 'index-chart', ['day']);
});

test('a ranking kind outside the broker table answers 400 with no broker call', async () => {
  await refusedValue('/api/rankings/change', { rank: ['volume'] }, 'rank', ['volume']);
});

test('an index code outside the broker table answers 400 with no broker call', async () => {
  await refusedValue('/api/index/002', { index: ['001', '101'] }, 'index', ['001', '101']);
  await refusedValue('/api/index/002/chart?period=day', { index: ['001', '101'] }, 'index', ['001', '101']);
});

test('a feature switched off in the table answers 501 even when the operation exists', async () => {
  const { get, fake } = setup({ permissions: ['condition'], brokers: variant({ conditions: false }) });
  const r = await get('/api/conditions');
  assert.equal(r.status, 501);
  assert.equal(((await r.json()) as any).feature, 'conditions');
  assert.equal(fake.apiCalls().length, 0);
});

test('a missing operation answers 501 even when the table says the feature is on', async () => {
  const { get, fake } = setup({ permissions: ['condition'], brokers: variant({}, ['conditionList']) });
  const r = await get('/api/conditions');
  assert.equal(r.status, 501);
  assert.equal(((await r.json()) as any).feature, 'conditions');
  assert.equal(fake.apiCalls().length, 0);
});

test('me answers accounts null, not 501, for a broker without an account lookup', async () => {
  const { get, fake } = setup({ brokers: variant({}, ['accountNumbers']) });
  const r = await get('/api/me');
  assert.equal(r.status, 200);
  const body: any = await r.json();
  assert.equal(body.accounts, null);
  assert.equal('accountsError' in body, false);
  assert.equal('broker' in body, false);
  assert.equal(fake.apiCalls().length, 0);
});

test('the index chart table check runs in the route, before an op that never reads the query', async () => {
  let called = false;
  const base = variant({ 'index-chart': ['day'] });
  const { get } = setup({
    brokers: (b) => {
      const v = base(b);
      return { kiwoom: { ...v.kiwoom!, ops: { ...v.kiwoom!.ops, indexChart: async () => { called = true; return {} as any; } } } };
    },
  });
  const r = await get('/api/index/001/chart?period=minute');
  assert.equal(r.status, 400);
  assert.deepEqual(((await r.json()) as any).allowed, ['day']);
  assert.equal(called, false);
});

// ── 공통 주문 흐름 (src/orders.ts): 키움을 부르지 않는 증권사로 ─────────────

/** 증권사가 거절한다고 답한 오류 */
class Refused extends BrokerError {
  readonly answered = true;
  readonly refused = true;
  body() {
    return { error: this.message };
  }
}

type Send = () => Promise<{ orderNo: string | null; message: string }>;

/** beginOrder 가 대본대로 움직이는 세션을 돌려주는 증권사 (키움을 부르지 않는다). sends: 보낼 때마다 앞에서부터 하나씩 쓴다 */
function scripted(...sends: Send[]) {
  const count = { begin: 0, send: 0, fill: 0, close: 0 };
  const off = Object.fromEntries(Object.keys(FEATURES).map((f) => [f, false])) as FeatureTable;
  const broker: Broker<{ appKey: string }> = {
    id: 'kiwoom', name: '키움증권', shortName: '키움', modes: ['mock', 'real'],
    ...KIWOOM_ONBOARDING,
    parseCreds: ([appKey]) => ({ appKey: appKey! }),
    fingerprint: (creds) => keyFingerprint(creds.appKey),
    prove: async () => {},
    dropUser: () => {},
    features: { ...off, order: true },
    ops: {
      beginOrder: async () => {
        count.begin += 1;
        return {
          send: () => {
            count.send += 1;
            return sends.shift()!();
          },
          fill: async () => {
            count.fill += 1;
            return { status: 'filled' };
          },
          close: () => {
            count.close += 1;
          },
        };
      },
    },
  };
  return { count, brokers: (): Brokers => ({ kiwoom: broker }) };
}

const BUY = { code: '005930', qty: 1, type: 'market', confirm: true };
const accepted: Send = async () => ({ orderNo: '0000001', message: '접수' });
const timeout: Send = async () => {
  throw new Error('timeout');
};

test('without confirm the common flow answers a preview and never begins a broker session', async () => {
  const s = scripted(accepted);
  const { post, orderLog } = setup({ permissions: ['buy'], brokers: s.brokers });
  const r = await post('/api/orders/buy', { code: '005930', qty: 1, type: 'market' });
  assert.equal(r.status, 200);
  const body: any = await r.json();
  assert.equal(body.preview, true);
  assert.equal(body.typeName, '시장가');
  assert.equal(s.count.begin, 0);
  assert.equal(orderLog.recent(10).length, 0);
});

test('a second identical confirmed order within 10 seconds is blocked before the broker', async () => {
  const s = scripted(accepted, accepted);
  const { post, orderLog } = setup({ permissions: ['buy'], brokers: s.brokers });
  assert.equal((await post('/api/orders/buy', BUY)).status, 200);
  const again = await post('/api/orders/buy', BUY);
  assert.equal(again.status, 409);
  const body: any = await again.json();
  assert.equal(body.ok, false);
  assert.ok(body.error.includes('10초 안에 다시 보내서 막았습니다. 키움에는 보내지 않았습니다.'), body.error);
  assert.equal(s.count.begin, 1);
  assert.equal(s.count.send, 1);
  assert.equal(orderLog.recent(10).length, 1);
});

test('a send that throws a non-refusal error is logged unknown, answered 500 and not retried', async () => {
  const s = scripted(timeout);
  const { post, orderLog } = setup({ permissions: ['buy'], brokers: s.brokers });
  const r = await post('/api/orders/buy', BUY);
  assert.equal(r.status, 500);
  const body: any = await r.json();
  assert.equal(body.outcome, 'unknown');
  assert.equal(body.error, '키움 응답을 받지 못해 주문 접수 여부를 알 수 없습니다. 잔고나 주문 내역을 먼저 확인하고, 다시 주문할지 사용자에게 물어보세요.');
  assert.equal(body.fill, undefined);
  assert.equal(s.count.send, 1);
  assert.equal(s.count.fill, 0);
  const [entry] = orderLog.recent(1);
  assert.equal(entry.outcome, 'unknown');
  assert.equal(entry.broker, 'kiwoom');
  assert.equal(entry.message, 'timeout');
});

test('a send the broker refuses is logged rejected and answered 422', async () => {
  const s = scripted(async () => {
    throw new Refused('주문가능금액이 부족합니다');
  });
  const { post, orderLog } = setup({ permissions: ['buy'], brokers: s.brokers });
  const r = await post('/api/orders/buy', BUY);
  assert.equal(r.status, 422);
  const body: any = await r.json();
  assert.equal(body.outcome, 'rejected');
  assert.equal(body.error, '주문가능금액이 부족합니다');
  assert.equal(body.fill, undefined);
  assert.equal(s.count.send, 1);
  assert.equal(s.count.fill, 0);
  const [entry] = orderLog.recent(1);
  assert.equal(entry.outcome, 'rejected');
  assert.equal(entry.broker, 'kiwoom');
  assert.equal(entry.message, '주문가능금액이 부족합니다');
});

test('the session is closed after an accepted order and after a failed one', async () => {
  const s = scripted(accepted, timeout);
  const { post } = setup({ permissions: ['buy'], brokers: s.brokers });
  const ok = await post('/api/orders/buy', BUY);
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), {
    ok: true, outcome: 'accepted', orderNo: '0000001', message: '접수',
    order: { side: 'buy', code: '005930', qty: 1, type: 'market', price: null, mode: 'mock' }, fill: { status: 'filled' }, broker: 'kiwoom', brokerName: '키움증권',
  });
  assert.equal(s.count.fill, 1);
  assert.equal(s.count.close, 1);
  assert.equal((await post('/api/orders/buy', { ...BUY, qty: 2 })).status, 500);
  assert.equal(s.count.begin, 2);
  assert.equal(s.count.fill, 1);
  assert.equal(s.count.close, 2);
});

// ── 통합 키의 부분과 거래 모드 ──────────────────────────────────────────────

/** 키움을 부르지 않는 토스 증권사 (실전만). 부른 횟수를 센다. parseCreds 는 받은 부분을 그대로 기록한다 */
function tossBroker() {
  const count = { parse: 0, prove: 0, op: 0 };
  const parsed: (readonly string[])[] = [];
  const off = Object.fromEntries(Object.keys(FEATURES).map((f) => [f, false])) as FeatureTable;
  const broker: Broker<{ parts: readonly string[] }> = {
    id: 'toss', name: '토스증권', shortName: '토스', modes: ['real'],
    ...KIWOOM_ONBOARDING,
    parseCreds: (parts) => {
      count.parse += 1;
      parsed.push(parts);
      return { parts };
    },
    fingerprint: (creds) => `toss:${creds.parts.join('|')}`,
    prove: async () => {
      count.prove += 1;
    },
    dropUser: () => {},
    features: { ...off, order: true },
    ops: {
      accountNumbers: async () => {
        count.op += 1;
        return {} as any;
      },
      beginOrder: async () => {
        count.op += 1;
        throw new Error('beginOrder must not be called');
      },
    },
  };
  return { broker, count, parsed };
}

/** 토스 사용자와 앱. bind: 키가 묶이고 고지에 동의한 상태로 둔다 (링크 화면 테스트는 묶지 않는다) */
function tossSetup(mode: 'mock' | 'real', key = 'token.aaa.bbb.42') {
  const dir = mkdtempSync(join(tmpdir(), 'kb-port-toss-'));
  const store = new Store(join(dir, 'users.json'));
  const t = tossBroker();
  const app = createApp({
    store, brokers: { toss: t.broker }, orderLog: new OrderLog(join(dir, 'orders.jsonl')),
    admin: { verify: async () => null }, site: { publicOrigin: 'https://gw.test', serverIp: '127.0.0.1' },
  });
  const user = store.createUser({ name: 'a', mode, permissions: ['info', 'buy'], broker: 'toss' });
  store.updateUser(user.id, { consent: { ...currentConsent(), broker: 'toss' } });
  const parts = key.split('.').slice(1);
  const bind = () => store.updateUser(user.id, { keyPin: t.broker.fingerprint(t.broker.parseCreds(parts)) });
  return { store, app, user, t, bind };
}

test('every key part after the access token reaches the broker parser', async () => {
  const { store, app, user, t, bind } = tossSetup('real');
  const { token } = store.redeemInvite(store.createInvite(user.id))!;
  bind();
  t.parsed.length = 0;
  const r = await app.request('/api/me', { headers: { authorization: `Bearer ${token}.aaa.bbb.42` } });
  assert.equal(r.status, 200);
  assert.deepEqual(t.parsed, [['aaa', 'bbb', '42']]);
});

const NO_MOCK = '토스증권에는 모의투자가 없습니다. 운영자에게 문의하세요.';

test('a user whose mode the broker does not offer gets 403 and no broker call', async () => {
  const { store, app, user, t } = tossSetup('mock');
  const { token } = store.redeemInvite(store.createInvite(user.id))!;
  const headers = { authorization: `Bearer ${token}.aaa.bbb.42`, 'content-type': 'application/json' };
  const me = await app.request('/api/me', { headers });
  assert.equal(me.status, 403);
  assert.deepEqual(await me.json(), { error: NO_MOCK.replace('토스증권', '증권사') }, 'me does not name the broker');
  const buy = await app.request('/api/orders/buy', { method: 'POST', headers, body: JSON.stringify({ code: '005930', qty: 1, type: 'market', confirm: true }) });
  assert.equal(buy.status, 403);
  assert.deepEqual(await buy.json(), { error: NO_MOCK });
  assert.deepEqual(t.count, { parse: 0, prove: 0, op: 0 });
});

test('a key link for a user whose mode the broker does not offer is refused and stays usable', async () => {
  const { store, app, user, t } = tossSetup('mock');
  const raw = store.createInvite(user.id);
  const r = await app.request(`/l/${raw}`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://gw.test', 'cf-connecting-ip': '198.51.100.7' },
    body: new URLSearchParams({ appKey: 'aaa', secretKey: 'bbb' }),
  });
  assert.equal(r.status, 403);
  assert.ok((await r.text()).includes(NO_MOCK));
  assert.equal(t.count.prove, 0);
  assert.equal(t.count.parse, 0);
  assert.equal(store.peekLink(raw)?.kind, 'invite', 'the link was not used');
});
