import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store, type Permission } from '../src/store.ts';
import { KiwoomClient } from '../src/brokers/kiwoom/client.ts';
import { OrderLog } from '../src/audit.ts';
import { createApp } from '../src/app.ts';
import { keyFingerprint } from '../src/brokers/kiwoom/index.ts';
import { ENDPOINTS, FakeKiwoom, currentConsent, kiwoomOnly } from './helpers.ts';

const APP_KEY = 'APPKEY-SECRET-LOOKING-123';
const SECRET = 'SECRETKEY-VERY-PRIVATE-456';

/** pinned: 키가 이미 묶인 사용자 (기본). 처음 쓰는 키를 보는 테스트만 false */
function setup(permissions: Permission[] = ['info', 'balance', 'buy', 'sell', 'condition'], pinned = true) {
  const dir = mkdtempSync(join(tmpdir(), 'kb-api-'));
  const store = new Store(join(dir, 'users.json'));
  const fake = new FakeKiwoom();
  const client = new KiwoomClient(ENDPOINTS, fake.fetch);
  const orderLog = new OrderLog(join(dir, 'orders.jsonl'));
  const brokers = kiwoomOnly({ client, fillCheckWaitsMs: [0, 0, 0] });
  const app = createApp({
    store, brokers, orderLog, admin: { verify: async () => null }, site: { publicOrigin: 'https://gw.test', serverIp: '127.0.0.1' },
  });
  const user = store.createUser({ name: '홍길동', mode: 'mock', permissions });
  const { token } = store.redeemInvite(store.createInvite(user.id))!;
  store.updateUser(user.id, { consent: currentConsent() });
  if (pinned) store.updateUser(user.id, { keyPin: keyFingerprint(APP_KEY) });
  const headers = { authorization: `Bearer ${token}.${APP_KEY}.${SECRET}` };
  const get = (path: string) => app.request(path, { headers });
  const post = (path: string, body: unknown) =>
    app.request(path, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { dir, store, fake, app, user, token, get, post, orderLog, features: brokers.kiwoom!.features };
}

test('GET /api/me returns the caller\'s name, mode, permissions and account number (ka00001)', async () => {
  const { get, app, fake, features } = setup(['info']);
  fake.reply('/api/dostk/acnt', { body: { return_code: 0, return_msg: '', acctNo: '5012345678' } });
  const r = await get('/api/me');
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { name: '홍길동', mode: 'mock', permissions: ['info'], accounts: ['5012345678'], features, usFeatures: [] });
  const sent = fake.apiCalls()[0];
  assert.equal(sent.headers['api-id'], 'ka00001');
  assert.deepEqual(sent.body, {});
  assert.equal((await app.request('/api/me')).status, 401);
});

test('GET /api/me still answers when Kiwoom refuses the keys: accounts is null with the reason', async () => {
  const { get, fake, store, user } = setup([], false);
  fake.reply('/oauth2/token', { status: 400, body: { return_code: 3, return_msg: '[8001:앱키가 올바르지 않습니다]' } });
  const r = await get('/api/me');
  assert.equal(r.status, 200);
  const body: any = await r.json();
  assert.equal(body.name, '홍길동');
  assert.equal(body.accounts, null);
  assert.match(body.accountsError, /8001/);
  assert.equal(store.getUser(user.id)!.keyPin, null, 'Kiwoom refused the key, so it must not pin');
});

test('no permission → 403 and Kiwoom is never called', async () => {
  const { get, fake } = setup(['balance']);
  const r = await get('/api/stocks/005930');
  assert.equal(r.status, 403);
  assert.equal(fake.calls.length, 0);
});

test('there is no generic passthrough to arbitrary Kiwoom APIs', async () => {
  const { get, post, fake } = setup();
  assert.equal((await get('/api/kiwoom?apiId=kt00018&endpoint=/api/dostk/acnt')).status, 404);
  assert.equal((await post('/api/call', { apiId: 'kt10000', path: '/api/dostk/ordr' })).status, 404);
  assert.equal(fake.calls.length, 0);
});

test('stock info calls ka10001 and returns readable numbers', async () => {
  const { get, fake } = setup(['info']);
  fake.reply('/api/dostk/stkinfo', {
    body: { return_code: 0, stk_cd: '005930', stk_nm: '삼성전자', cur_prc: '-75000', pred_pre: '-100', flu_rt: '-0.13', trde_qty: '10386116', mac: '4477000', per: '12.50', pbr: '1.10' },
  });
  const r = await get('/api/stocks/005930');
  assert.equal(r.status, 200);
  const body: any = await r.json();
  assert.equal(body.name, '삼성전자');
  assert.equal(body.price, 75000);
  assert.equal(body.change, -100);
  assert.equal(body.changeRate, -0.13);
  assert.equal(body.per, 12.5);
  const sent = fake.apiCalls()[0];
  assert.equal(sent.headers['api-id'], 'ka10001');
  assert.deepEqual(sent.body, { stk_cd: '005930' });
});

test('the app key is pinned only after Kiwoom accepts it, so a typo on first use is not locked in', async () => {
  const { app, store, user, token, fake } = setup(['info'], false);
  const withKey = (appKey: string) =>
    app.request('/api/stocks/005930', { headers: { authorization: `Bearer ${token}.${appKey}.${SECRET}` } });

  fake.reply('/oauth2/token', { status: 400, body: { return_code: 3, return_msg: '[8001:앱키가 올바르지 않습니다]' } });
  assert.equal((await app.request('/api/me', { headers: { authorization: `Bearer ${token}.TYPO.${SECRET}` } })).status, 200);
  assert.equal(store.getUser(user.id)!.keyPin, null, 'Kiwoom refused the key on /me, so it must not pin');

  fake.reply('/oauth2/token', { status: 400, body: { return_code: 3, return_msg: '[8001:앱키가 올바르지 않습니다]' } });
  assert.equal((await withKey('TYPO')).status, 422);
  assert.equal(store.getUser(user.id)!.keyPin, null, 'Kiwoom refused the key, so it must not pin');

  assert.equal((await withKey(APP_KEY)).status, 200);
  assert.equal(store.getUser(user.id)!.keyPin, keyFingerprint(APP_KEY));
  assert.equal((await withKey('TYPO')).status, 403);
});

test('balance says when it stopped at the page cap while Kiwoom had more', async () => {
  const { get, fake } = setup(['balance']);
  for (let i = 0; i < 8; i += 1) {
    fake.reply('/api/dostk/acnt', { body: { return_code: 0, acnt_evlt_remn_indv_tot: [{ stk_cd: 'A005930' }] }, headers: { 'cont-yn': 'Y', 'next-key': `P${i}` } });
  }
  const body: any = await (await get('/api/balance')).json();
  assert.equal(fake.apiCalls().length, 5);
  assert.equal(body.truncated, true);
});

test('Kiwoom unreachable on a read is a 503 that says so, not a generic 500', async () => {
  const { get, fake } = setup(['info']);
  fake.reply('/oauth2/token', new TypeError('fetch failed'));
  const r = await get('/api/stocks/005930');
  assert.equal(r.status, 503);
  assert.match(((await r.json()) as { error: string }).error, /키움 서버에 연결하지 못했습니다/);
});

test('bad stock code is 400 without calling Kiwoom', async () => {
  const { get, fake } = setup(['info']);
  assert.equal((await get('/api/stocks/5930')).status, 400);
  assert.equal(fake.calls.length, 0);
});

test('a US ticker is a 400 without calling Kiwoom, and me says no feature takes one', async () => {
  const { get, post, fake } = setup(['info', 'buy']);
  const buy = await post('/api/orders/buy', { code: 'NVDA', qty: 1, type: 'limit', price: 185.5, confirm: true });
  assert.equal(buy.status, 400);
  assert.equal(((await buy.json()) as { error: string }).error, '종목코드는 6자리여야 합니다 (예: 005930).');
  assert.equal((await get('/api/orders/available?side=buy&code=NVDA&price=185')).status, 400);
  for (const path of ['/api/stocks/NVDA', '/api/stocks/NVDA/chart', '/api/stocks/NVDA/orderbook', '/api/stocks/NVDA/profile']) {
    const r = await get(path);
    assert.equal(r.status, 400, path);
    assert.equal(((await r.json()) as { error: string }).error, '종목코드는 6자리여야 합니다 (예: 005930).', path);
  }
  assert.equal(fake.calls.length, 0);
  fake.reply('/api/dostk/acnt', { body: { return_code: 0, return_msg: '', acctNo: '5012345678' } });
  assert.deepEqual(((await (await get('/api/me')).json()) as { usFeatures: unknown }).usFeatures, []);
});

test('balance follows continuation pages and normalizes holdings', async () => {
  const { get, fake } = setup(['balance']);
  fake.reply(
    '/api/dostk/acnt',
    {
      body: {
        return_code: 0, tot_pur_amt: '000000001000000', tot_evlt_amt: '000000001100000', tot_evlt_pl: '000000000100000', tot_prft_rt: '10.00', prsm_dpst_aset_amt: '000000005000000',
        acnt_evlt_remn_indv_tot: [{ stk_cd: 'A005930', stk_nm: '삼성전자', rmnd_qty: '000000000000010', trde_able_qty: '000000000000010', pur_pric: '000000000070000', cur_prc: '000000075000', evlt_amt: '000000000750000', evltv_prft: '000000000050000', prft_rt: '7.14' }],
      },
      headers: { 'cont-yn': 'Y', 'next-key': 'P2' },
    },
    {
      body: { return_code: 0, acnt_evlt_remn_indv_tot: [{ stk_cd: 'A000660', stk_nm: 'SK하이닉스', rmnd_qty: '000000000000001', cur_prc: '-00000200000' }] },
      headers: { 'cont-yn': 'N' },
    },
  );
  const r = await get('/api/balance');
  assert.equal(r.status, 200);
  const body: any = await r.json();
  assert.equal(body.totals.evaluation, 1100000);
  assert.equal(body.totals.estimatedAssets, 5000000);
  assert.deepEqual(body.holdings.map((h: { code: string }) => h.code), ['005930', '000660']);
  assert.equal(body.holdings[0].qty, 10);
  assert.equal(body.holdings[1].price, 200000);
  assert.equal(body.truncated, false);

  const calls = fake.apiCalls();
  assert.equal(calls.length, 2);
  assert.equal(calls[0].headers['api-id'], 'kt00018');
  assert.deepEqual(calls[0].body, { qry_tp: '1', dmst_stex_tp: 'KRX' });
  assert.equal(calls[1].headers['next-key'], 'P2');
});

test('order without confirm is only a preview: nothing sent, nothing logged', async () => {
  const { post, fake, dir } = setup(['buy']);
  const r = await post('/api/orders/buy', { code: '005930', qty: 10, type: 'market' });
  assert.equal(r.status, 200);
  const body: any = await r.json();
  assert.equal(body.preview, true);
  assert.deepEqual(body.order, { side: 'buy', code: '005930', qty: 10, type: 'market', price: null, mode: 'mock' });
  assert.equal(fake.calls.length, 0);
  assert.equal(existsSync(join(dir, 'orders.jsonl')), false);
});

test('confirmed market buy sends kt10000 with market type and logs it', async () => {
  const { post, fake, orderLog } = setup(['buy']);
  fake.reply('/api/dostk/ordr', { body: { return_code: 0, return_msg: '매수주문이 완료되었습니다', ord_no: '0000123' } });
  const r = await post('/api/orders/buy', { code: '005930', qty: 10, type: 'market', confirm: true });
  assert.equal(r.status, 200);
  const body: any = await r.json();
  assert.equal(body.ok, true);
  assert.equal(body.orderNo, '0000123');

  const sent = fake.apiCalls()[0];
  assert.equal(sent.headers['api-id'], 'kt10000');
  assert.deepEqual(sent.body, { dmst_stex_tp: 'KRX', stk_cd: '005930', ord_qty: '10', ord_uv: '', trde_tp: '3' });

  const [entry] = orderLog.recent(10);
  assert.equal(entry.outcome, 'accepted');
  assert.equal(entry.orderNo, '0000123');
  assert.equal(entry.userName, '홍길동');
});

test('confirmed limit sell sends kt10001 with price', async () => {
  const { post, fake } = setup(['sell']);
  fake.reply('/api/dostk/ordr', { body: { return_code: 0, ord_no: '0000124' } });
  const r = await post('/api/orders/sell', { code: '005930', qty: 3, type: 'limit', price: 76000, confirm: true });
  assert.equal(r.status, 200);
  const sent = fake.apiCalls()[0];
  assert.equal(sent.headers['api-id'], 'kt10001');
  assert.deepEqual(sent.body, { dmst_stex_tp: 'KRX', stk_cd: '005930', ord_qty: '3', ord_uv: '76000', trde_tp: '0' });
});

test('invalid orders are rejected before reaching Kiwoom', async () => {
  const { post, fake } = setup(['buy']);
  const bad = [
    { code: '005930', qty: 0, type: 'market', confirm: true },
    { code: '005930', qty: 1.5, type: 'market', confirm: true },
    { code: '5930', qty: 1, type: 'market', confirm: true },
    { code: '005930', qty: 1, type: 'limit', confirm: true },
    { code: '005930', qty: 1, type: 'market', price: 70000, confirm: true },
    { code: '005930', qty: 1, type: 'stop', confirm: true },
    { code: '005930', qty: 1, type: 'market', confirm: 'yes' },
  ];
  for (const b of bad) assert.equal((await post('/api/orders/buy', b)).status, 400, JSON.stringify(b));
  assert.equal(fake.calls.length, 0);
});

test('buy permission does not allow sell', async () => {
  const { post, fake } = setup(['buy']);
  assert.equal((await post('/api/orders/sell', { code: '005930', qty: 1, type: 'market', confirm: true })).status, 403);
  assert.equal(fake.calls.length, 0);
});

test('order timeout is never retried and is logged as unknown', async () => {
  const { post, fake, orderLog } = setup(['buy']);
  fake.reply('/api/dostk/ordr', new Error('The operation was aborted due to timeout'));
  const r = await post('/api/orders/buy', { code: '005930', qty: 1, type: 'market', confirm: true });
  assert.equal(r.status, 500);
  const body: any = await r.json();
  assert.equal(body.outcome, 'unknown');
  assert.equal(fake.apiCalls().length, 1);
  assert.equal(orderLog.recent(1)[0].outcome, 'unknown');
});

test('rejected order is logged with Kiwoom\'s message', async () => {
  const { post, fake, orderLog } = setup(['buy']);
  fake.reply('/api/dostk/ordr', { body: { return_code: 20, return_msg: '[2000:주문가능금액이 부족합니다]' } });
  const r = await post('/api/orders/buy', { code: '005930', qty: 1, type: 'market', confirm: true });
  assert.equal(r.status, 422);
  const entry = orderLog.recent(1)[0];
  assert.equal(entry.outcome, 'rejected');
  assert.match(entry.message, /주문가능금액/);
});

test('the relay never answers 502 or 504: refused is 422, no answer is 503, unknown order is 500', async () => {
  // Cloudflare 는 중계 서버의 502·504 를 제 응답으로 바꿔 버린다 (에이전트가 outcome 과 error 를 못 본다)
  const { get, post, fake, orderLog } = setup();
  const timeout = () => new Error('The operation was aborted due to timeout');
  fake.reply('/api/dostk/ordr',
    { body: { return_code: 20, return_msg: '[2000:주문가능금액이 부족합니다]' } }, timeout(),
    { body: { return_code: 20, return_msg: '[2000:취소가능수량이 없습니다]' } }, timeout());
  // 수량·주문번호를 바꿔 이중 주문 막기(409)에 걸리지 않게 한다
  const orders = [
    await post('/api/orders/buy', { code: '005930', qty: 1, type: 'market', confirm: true }),
    await post('/api/orders/buy', { code: '005930', qty: 2, type: 'market', confirm: true }),
    await post('/api/orders/cancel', { orderNo: '0000123', code: '005930', confirm: true }),
    await post('/api/orders/cancel', { orderNo: '0000124', code: '005930', confirm: true }),
  ];
  assert.deepEqual(orders.map((r) => r.status), [422, 500, 422, 500]);
  const bodies: any[] = await Promise.all(orders.map((r) => r.json()));
  assert.deepEqual(bodies.map((b) => [b.ok, b.outcome]), [[false, 'rejected'], [false, 'unknown'], [false, 'rejected'], [false, 'unknown']]);
  assert.match(bodies[0].error, /주문가능금액이 부족합니다/);
  assert.match(bodies[1].error, /접수 여부를 알 수 없습니다/);
  assert.match(bodies[2].error, /취소가능수량이 없습니다/);
  assert.match(bodies[3].error, /접수됐는지 알 수 없습니다/);
  assert.deepEqual(orderLog.recent(4).map((e) => [e.side, e.outcome]), [['cancel', 'unknown'], ['cancel', 'rejected'], ['buy', 'unknown'], ['buy', 'rejected']]);

  // 조회: 키움이 코드로 거절하면 422, 답하지 않거나(연결 실패) 거절 없이 답하면(HTTP 5xx) 503
  fake.reply('/api/dostk/stkinfo', { body: { return_code: 1700, return_msg: 'x' } }, new TypeError('fetch failed'), { status: 502, body: { error: 'bad gateway' } });
  const lookups = [await get('/api/stocks/005930'), await get('/api/stocks/005930'), await get('/api/stocks/005930')];
  assert.deepEqual(lookups.map((r) => r.status), [422, 503, 503]);
  assert.deepEqual(await lookups[0].json(), { error: '키움 오류: x', kiwoomCode: 1700 });
  assert.deepEqual(await lookups[1].json(), { error: '키움 서버에 연결하지 못했습니다.', kiwoomCode: null });
  assert.deepEqual(await lookups[2].json(), { error: '키움 오류: HTTP 502', kiwoomCode: null });
});

test('keys, secrets and access tokens never reach logs or the order record', async () => {
  const { post, get, fake, dir, token } = setup();
  const printed: string[] = [];
  const orig = { log: console.log, error: console.error, warn: console.warn, info: console.info };
  for (const k of Object.keys(orig) as Array<keyof typeof orig>) console[k] = (...a: unknown[]) => { printed.push(a.map(String).join(' ')); };
  try {
    fake.reply('/api/dostk/ordr', { body: { return_code: 0, ord_no: '1' } }, new Error('boom'));
    await post('/api/orders/buy', { code: '005930', qty: 1, type: 'market', confirm: true });
    // 수량을 바꿔 이중 주문 막기(409)에 걸리지 않고 키움 오류(boom) 경로까지 가게 한다
    await post('/api/orders/buy', { code: '005930', qty: 2, type: 'market', confirm: true });
    fake.reply('/api/dostk/stkinfo', new Error('network down'));
    await get('/api/stocks/005930');
  } finally {
    Object.assign(console, orig);
  }
  const record = readFileSync(join(dir, 'orders.jsonl'), 'utf8');
  for (const secret of [APP_KEY, SECRET, token]) {
    assert.ok(!record.includes(secret), 'order record leaks a secret');
    assert.ok(!printed.some((l) => l.includes(secret)), 'console leaks a secret');
  }
});
