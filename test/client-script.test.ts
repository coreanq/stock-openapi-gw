import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { serve } from '@hono/node-server';
import { Store } from '../src/store.ts';
import { KiwoomClient } from '../src/brokers/kiwoom/client.ts';
import { OrderLog } from '../src/audit.ts';
import { createApp } from '../src/app.ts';
import { NOTICE_TEXT } from '../src/consent.ts';
import { NOTICE_CHANGED_AT } from '../src/notice.ts';
import { TossClient } from '../src/brokers/toss/client.ts';
import { tossBroker, type TossCreds } from '../src/brokers/toss/index.ts';
import type { Feature } from '../src/brokers/features.ts';
import { FEATURE_COMMANDS } from '../src/guide.ts';
import { ENDPOINTS, FakeKiwoom, currentConsent, kiwoomOnly, tossConsent } from './helpers.ts';

const ORIGIN = 'https://gw.test';

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'kb-client-'));
  const store = new Store(join(dir, 'users.json'));
  const fake = new FakeKiwoom();
  const orderLog = new OrderLog(join(dir, 'orders.jsonl'));
  const app = createApp({
    store, brokers: kiwoomOnly({ client: new KiwoomClient(ENDPOINTS, fake.fetch) }), orderLog,
    admin: { verify: async () => null }, site: { publicOrigin: ORIGIN, serverIp: '203.0.113.10' },
  });
  const user = store.createUser({ name: '홍길동', mode: 'mock', permissions: ['info', 'balance', 'buy', 'sell', 'condition'] });
  const { token } = store.redeemInvite(store.createInvite(user.id))!;
  store.updateUser(user.id, { consent: currentConsent() });
  return { dir, app, fake, token };
}

test('the ready-made client is served at /stock_openapi_gw.py with every function the agent needs', async () => {
  const { app } = setup();
  const r = await app.request('/stock_openapi_gw.py');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type') ?? '', /text\/plain.*utf-8/i);
  const py = await r.text();
  assert.ok(py.includes(`BASE = "${ORIGIN}/api"`));
  for (const fn of ['me', 'stock', 'balance', 'buy', 'sell', 'conditions', 'condition_search']) {
    assert.match(py, new RegExp(`^def ${fn}\\(`, 'm'), `defines ${fn}()`);
  }
  assert.ok(py.includes('STOCK_OPENAPI_GW_CREDENTIAL'), 'reads the one combined secret from the environment');
  assert.ok(!py.includes('Muse 용') && !py.includes('Muse 보안 저장소'), 'not written for Muse alone');
  assert.ok(!/x-kiwoom/i.test(py), 'sends no separate Kiwoom headers');
  assert.ok(!py.includes('203.0.113.10'), 'does not carry the server IP');
});

function findPython(): string | null {
  for (const cmd of ['python3', 'python']) {
    try {
      execFileSync(cmd, ['--version'], { stdio: 'ignore' });
      return cmd;
    } catch {
      // 다음 후보
    }
  }
  return null;
}

const python = findPython();

/** 서버를 띄우고, 그 주소를 가리키게 고친 stock_openapi_gw.py 를 파이썬으로 실행하는 run() 을 준다 */
async function startClient(app: { fetch: (req: Request) => Response | Promise<Response>; request: (path: string) => Response | Promise<Response> }, dir: string) {
  const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 });
  await new Promise((resolve) => server.once('listening', resolve));
  const port = (server.address() as AddressInfo).port;
  const py = (await (await app.request('/stock_openapi_gw.py')).text()).replace(`BASE = "${ORIGIN}/api"`, `BASE = "http://127.0.0.1:${port}/api"`);
  const file = join(dir, 'stock_openapi_gw.py');
  writeFileSync(file, py);
  const run = (args: string[], credential?: string) =>
    new Promise<{ code: number; out: string; err: string }>((resolve) => {
      const env: NodeJS.ProcessEnv = { ...process.env, PYTHONIOENCODING: 'utf-8' };
      delete env.STOCK_OPENAPI_GW_CREDENTIAL;
      if (credential !== undefined) env.STOCK_OPENAPI_GW_CREDENTIAL = credential;
      execFile(python!, [file, ...args], { env }, (e, out, err) =>
        resolve({ code: e ? Number((e as { code?: number }).code ?? 1) : 0, out: String(out), err: String(err) }));
    });
  return { run, close: () => server.close() };
}

test('the client works end to end against the server (one combined secret, order preview only)', { skip: python ? false : 'python not installed' }, async () => {
  const { dir, app, token } = setup();
  const { run, close } = await startClient(app, dir);
  try {
    const cred = `${token}.APPKEY-1.SECRET-1`;

    const me = await run(['me'], cred);
    assert.equal(me.code, 0, me.err);
    assert.equal(JSON.parse(me.out).name, '홍길동');

    const preview = await run(['buy', '005930', '1'], cred);
    assert.equal(preview.code, 0, preview.err);
    assert.equal(JSON.parse(preview.out).preview, true);

    const missing = await run(['me']);
    assert.equal(missing.code, 2);
    assert.match(missing.err, /STOCK_OPENAPI_GW_CREDENTIAL/);

    const wrong = await run(['me'], 'kgw_wrong.APPKEY-1.SECRET-1');
    assert.equal(wrong.code, 1);
    assert.ok(JSON.parse(wrong.out).error);
    assert.ok(!wrong.out.includes('SECRET-1') && !wrong.err.includes('SECRET-1'), 'never prints the secret');

    const usage = await run(['buy', '005930', 'ten'], cred);
    assert.equal(usage.code, 2);
  } finally {
    close();
  }
});

test('a confirmed order that loses the connection warns that it may have gone through; a lookup does not', { skip: python ? false : 'python not installed' }, async () => {
  const { dir, app, token } = setup();
  const { run, close } = await startClient(app, dir);
  close(); // 접속이 안 되는 상태 (보낸 뒤 응답을 못 받은 경우와 같은 처지)
  const cred = `${token}.APPKEY-1.SECRET-1`;
  for (const args of [['buy', '005930', '1', '--confirm'], ['cancel', '0000123', '005930', '--confirm']]) {
    const r = await run(args, cred);
    assert.equal(r.code, 3, args.join(' '));
    assert.match(r.err, /접수됐는지 모릅니다[^\n]*다시 보내지 마세요/, `${args[0]} warns not to resend`);
  }
  const lookup = await run(['me'], cred);
  assert.equal(lookup.code, 3);
  assert.doesNotMatch(lookup.err, /다시 보내지 마세요/);
});

test('the client has a function for every new feature', async () => {
  const { app } = setup();
  const py = await (await app.request('/stock_openapi_gw.py')).text();
  for (const fn of ['chart', 'orderbook', 'search_stocks', 'profile', 'index', 'index_chart', 'cash', 'open_orders', 'fills', 'order_status',
    'available', 'cancel', 'modify', 'condition_search']) {
    assert.match(py, new RegExp(`^def ${fn}\\(`, 'm'), `defines ${fn}()`);
  }
  for (const cmd of ['chart ', 'orderbook ', 'search ', 'profile ', 'index ', 'cash ', 'orders ', 'fills ', 'order-status ', 'available ',
    'cancel ', 'modify ', 'condition-search ']) {
    assert.ok(py.includes(`python3 stock_openapi_gw.py ${cmd}`), `usage lists ${cmd.trim()}`);
  }
  assert.match(py, /python3 stock_openapi_gw\.py buy [^\n]*--type/, 'usage shows --type for buy');
});

test('the client runs the new commands; cancel stays a preview until --confirm; search 0 points to condition-search', { skip: python ? false : 'python not installed' }, async () => {
  const { dir, app, fake, token } = setup();
  const { run, close } = await startClient(app, dir);
  try {
    const cred = `${token}.APPKEY-1.SECRET-1`;
    const okBody = (b: Record<string, unknown>) => ({ body: { return_code: 0, return_msg: '', ...b } });

    fake.reply('/api/dostk/chart', okBody({ stk_min_pole_chart_qry: [{ cur_prc: '-78800', trde_qty: '7913', cntr_tm: '20250917132000' }] }));
    const chart = await run(['chart', '005930', 'minute', '5', '--count', '2'], cred);
    assert.equal(chart.code, 0, chart.err);
    assert.equal(JSON.parse(chart.out).rows[0].close, 78800);
    assert.deepEqual(fake.apiCalls().at(-1)!.body, { stk_cd: '005930', tic_scope: '5', upd_stkpc_tp: '1' });

    const before = fake.apiCalls().length;
    const preview = await run(['cancel', '0000123', '005930'], cred);
    assert.equal(preview.code, 0, preview.err);
    assert.equal(JSON.parse(preview.out).preview, true);
    assert.equal(fake.apiCalls().length, before, 'a cancel preview sends nothing');

    fake.reply('/api/dostk/ordr', okBody({ ord_no: '0000124', return_msg: '매수취소 주문입력이 완료되었습니다' }));
    const cancel = await run(['cancel', '0000123', '005930', '2', '--confirm'], cred);
    assert.equal(cancel.code, 0, cancel.err);
    assert.equal(JSON.parse(cancel.out).outcome, 'accepted');
    assert.deepEqual(fake.apiCalls().at(-1)!.body, { dmst_stex_tp: 'KRX', orig_ord_no: '0000123', stk_cd: '005930', cncl_qty: '2' });

    const best = await run(['buy', '005930', '3', '--type', 'best'], cred);
    assert.equal(best.code, 0, best.err);
    assert.equal(JSON.parse(best.out).typeName, '최유리지정가');

    const seq = await run(['search', '0'], cred);
    assert.equal(seq.code, 2);
    assert.match(seq.err, /condition-search/);

    for (const args of [['chart', '005930'], ['buy', '005930', '1', '--type'], ['orders', '--confirm'], ['me', '--count', '3']]) {
      assert.equal((await run(args, cred)).code, 2, args.join(' '));
    }
  } finally {
    close();
  }
});

test('the client has a function and a usage line for every added command', async () => {
  const { app } = setup();
  const py = await (await app.request('/stock_openapi_gw.py')).text();
  for (const fn of ['investors', 'investors_total', 'market_investors', 'strength', 'after_hours', 'short', 'credit', 'rank', 'themes', 'theme',
    'sectors', 'sector', 'sector_investors', 'etf', 'etf_list', 'news', 'news_detail', 'history', 'pnl', 'pnl_today', 'journal', 'reserved',
    'reserve_buy', 'reserve_sell', 'reserve_cancel', 'probe']) {
    assert.match(py, new RegExp(`^def ${fn}\\(`, 'm'), `defines ${fn}()`);
  }
  for (const cmd of ['investors ', 'investors-total ', 'market-investors', 'strength ', 'after-hours ', 'short ', 'credit ', 'rank ', 'themes',
    'theme ', 'sectors', 'sector ', 'sector-investors', 'etf ', 'etf list', 'news', 'news-detail ', 'history ', 'fills --date', 'pnl ',
    'pnl-today ', 'journal', 'reserved', 'reserve-buy ', 'reserve-sell ', 'reserve-cancel ', 'probe']) {
    assert.ok(py.includes(`python3 stock_openapi_gw.py ${cmd}`), `usage lists ${cmd.trim()}`);
  }
  assert.ok(!py.includes('`'), 'no backticks in the Python source');
});

test('the client describes reserved as today\'s registrations and the reservation timing as Kiwoom takes it', async () => {
  const { app } = setup();
  const py = await (await app.request('/stock_openapi_gw.py')).text();
  assert.match(py, /reserved \[주문일\][^\n]*오늘 등록한 예약/, 'usage line');
  assert.match(py, /def reserved\([^\n]*\n\s+"""[^\n]*오늘 등록한 예약/, 'docstring');
  assert.match(py, /def reserve_buy\([\s\S]*?07:30 전에 넣으면 그날 아침/, 'reserve_buy docstring');
  assert.ok(!py.includes('다음 거래일 장 시작 전에 주문으로 나감'), 'the old "next trading day" wording is gone');
});

test('the client passes reserved --registered through and refuses it with an order date or on other commands', { skip: python ? false : 'python not installed' }, async () => {
  const { dir, app, fake, token } = setup();
  const { run, close } = await startClient(app, dir);
  try {
    const cred = `${token}.APPKEY-1.SECRET-1`;
    fake.reply('/api/dostk/ordr', { body: { return_code: 0, return_msg: '', result_list: [] } });
    const r = await run(['reserved', '--registered', '20261209'], cred);
    assert.equal(r.code, 0, r.err);
    const sent = fake.apiCalls().at(-1)!;
    assert.equal(sent.headers['api-id'], 'kt03318');
    assert.equal(sent.body.base_dt, '20261209');
    const before = fake.apiCalls().length;
    for (const args of [['reserved', '20261211', '--registered', '20261209'], ['reserved', '--registered'], ['balance', '--registered', '20261209']]) {
      assert.equal((await run(args, cred)).code, 2, args.join(' '));
    }
    assert.equal(fake.apiCalls().length, before, 'refused before calling the server');
  } finally {
    close();
  }
});

test('the client runs the added commands with their options', { skip: python ? false : 'python not installed' }, async () => {
  const { dir, app, fake, token } = setup();
  const { run, close } = await startClient(app, dir);
  try {
    const cred = `${token}.APPKEY-1.SECRET-1`;
    const okBody = (b: Record<string, unknown>) => ({ body: { return_code: 0, return_msg: '', ...b } });
    const last = () => fake.apiCalls().at(-1)!;

    fake.reply('/api/dostk/stkinfo', okBody({ stk_invsr_orgn: [] }));
    const inv = await run(['investors', '005930', '--by', 'qty', '--date', '20261201', '--count', '5'], cred);
    assert.equal(inv.code, 0, inv.err);
    assert.deepEqual(last().body, { dt: '20261201', stk_cd: '005930', amt_qty_tp: '2', trde_tp: '0', unit_tp: '1' });

    fake.reply('/api/dostk/rkinfo', okBody({ pred_pre_flu_rt_upper: [] }));
    const rank = await run(['rank', 'change', '--direction', 'down', '--market', 'kosdaq', '--count', '5'], cred);
    assert.equal(rank.code, 0, rank.err);
    assert.equal(last().headers['api-id'], 'ka10027');
    assert.equal(last().body.sort_tp, '3');
    assert.equal(last().body.mrkt_tp, '101');

    fake.reply('/api/dostk/etf', okBody({ etfall_mrpr: [] }));
    assert.equal((await run(['etf', 'list'], cred)).code, 0);
    assert.equal(last().headers['api-id'], 'ka40004');

    fake.reply('/api/dostk/acnt', okBody({ acnt_ord_cntr_prst_array: [] }));
    const fills = await run(['fills', '--date', '20261201'], cred);
    assert.equal(fills.code, 0, fills.err);
    assert.equal(last().headers['api-id'], 'kt00009');

    fake.reply('/api/dostk/acnt', okBody({ trst_ovrl_trde_prps_array: [] }));
    const hist = await run(['history', '20261101', '20261130', '--type', 'buy'], cred);
    assert.equal(hist.code, 0, hist.err);
    assert.equal(last().body.tp, '4');

    const before = fake.apiCalls().length;
    const preview = await run(['reserve-buy', '005930', '1', '75000'], cred);
    assert.equal(preview.code, 0, preview.err);
    assert.equal(JSON.parse(preview.out).preview, true);
    assert.equal(fake.apiCalls().length, before, 'a reservation preview sends nothing');

    fake.reply('/api/dostk/ordr', okBody({ rgst_dt: '20261211', rgst_seq: '0000010' }));
    const reserved = await run(['reserve-buy', '005930', '1', '--confirm'], cred);
    assert.equal(reserved.code, 0, reserved.err);
    assert.equal(JSON.parse(reserved.out).seq, '0000010');
    assert.deepEqual(last().body, { rsrv_ord_tp: '1', trde_tp: '03', stk_cd: '005930', ord_qty: '1', dmst_stex_tp: 'KRX' });

    fake.reply('/api/dostk/ordr', okBody({}));
    const cancel = await run(['reserve-cancel', '0000010', '20261211', '20261211', '--confirm'], cred);
    assert.equal(cancel.code, 0, cancel.err);
    assert.deepEqual(last().body, { ord_dt: '20261211', rgst_dt: '20261211', rgst_seq: '0000010', rsrv_ord_tp: '1' });

    for (const args of [['rank'], ['reserve-buy', '005930', 'ten'], ['chart', '005930', 'day', '--by', 'qty'], ['etf'], ['probe', 'x'],
      ['reserve-cancel', '1', '20261211'], ['fills', '--count', '3']]) {
      assert.equal((await run(args, cred)).code, 2, args.join(' '));
    }
  } finally {
    close();
  }
});

test('a confirmed reservation that loses the connection points to reserved, not orders', { skip: python ? false : 'python not installed' }, async () => {
  const { dir, app, token } = setup();
  const { run, close } = await startClient(app, dir);
  close();
  const cred = `${token}.APPKEY-1.SECRET-1`;
  for (const args of [['reserve-sell', '005930', '1', '--confirm'], ['reserve-cancel', '0000010', '20261211', '20261211', '--confirm']]) {
    const r = await run(args, cred);
    assert.equal(r.code, 3, args.join(' '));
    assert.match(r.err, /접수됐는지 모릅니다[^\n]*다시 보내지 마세요[^\n]*reserved/, `${args[0]} warns not to resend and to check reserved`);
  }
});

test('a confirmed order that gets a 5xx the relay did not write warns not to resend and exits 3; the relay\'s own order answer still exits 1', { skip: python ? false : 'python not installed' }, async () => {
  const { dir, app, fake, token } = setup();
  // 중계 서버 앞의 Cloudflare 가 제 오류로 답한 경우 (중계 서버의 답이 아니다)
  const cloudflareJson = () => Response.json({ cloudflare_error: true, error_code: 502, title: 'Bad gateway', retryable: true, retry_after: 60 }, { status: 502 });
  const cloudflareHtml = () => new Response('<html><body><h1>504 Gateway time-out</h1></body></html>', { status: 504, headers: { 'content-type': 'text/html' } });
  const front: Record<string, () => Response> = {
    '/api/orders/buy': cloudflareJson,
    '/api/reservations/cancel': cloudflareJson,
    '/api/orders/cancel': cloudflareHtml,
    '/api/stocks/005930': cloudflareJson,
  };
  let cloudflare = true;
  const { run, close } = await startClient({
    fetch: (req) => {
      const own = cloudflare ? front[new URL(req.url).pathname] : undefined;
      return own ? own() : app.fetch(req);
    },
    request: (path) => app.request(path),
  }, dir);
  try {
    const cred = `${token}.APPKEY-1.SECRET-1`;
    for (const args of [['buy', '005930', '1', '--confirm'], ['cancel', '0000123', '005930', '--confirm'], ['reserve-cancel', '0000010', '20261211', '20261211', '--confirm']]) {
      const r = await run(args, cred);
      assert.equal(r.code, 3, args.join(' '));
      assert.match(r.err, /중계 서버의 답을 받지 못해 접수됐는지 모릅니다[^\n]*다시 보내지 마세요/, `${args[0]} warns not to resend`);
      assert.match(r.err, args[0].startsWith('reserve') ? /reserved/ : /orders[^\n]*fills[^\n]*balance/, `${args[0]} says where to check`);
    }
    const lookup = await run(['stock', '005930'], cred);
    assert.equal(lookup.code, 1);
    assert.equal(JSON.parse(lookup.out).cloudflare_error, true);
    assert.doesNotMatch(lookup.err, /다시 보내지 마세요/);
    assert.equal(fake.calls.length, 0, 'nothing reached Kiwoom');

    // 중계 서버의 주문 답(outcome 있음)은 예전처럼: 본문을 찍고 종료 코드 1, 이 경고는 내지 않는다
    cloudflare = false;
    fake.reply('/api/dostk/ordr', new Error('The operation was aborted due to timeout'), { body: { return_code: 20, return_msg: '[2000:취소가능수량이 없습니다]' } });
    const unknown = await run(['cancel', '0000123', '005930', '--confirm'], cred);
    assert.equal(unknown.code, 1, unknown.err);
    assert.equal(JSON.parse(unknown.out).outcome, 'unknown');
    assert.match(unknown.err, /접수 여부를 모릅니다/, 'the unknown warning is still printed');
    assert.doesNotMatch(unknown.err, /중계 서버의 답을 받지 못해/);
    const rejected = await run(['cancel', '0000124', '005930', '--confirm'], cred);
    assert.equal(rejected.code, 1, rejected.err);
    assert.equal(JSON.parse(rejected.out).outcome, 'rejected');
    assert.equal(rejected.err, '');
  } finally {
    close();
  }
});

test('buy and sell --confirm wait for the fill by default; --wait 0 keeps the quick check; --wait is checked', { skip: python ? false : 'python not installed' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'kb-client-wait-'));
  const store = new Store(join(dir, 'users.json'));
  const fake = new FakeKiwoom();
  let opened = 0;
  // 테스트에는 키움 웹소켓이 없다: 열려고 하면 센 뒤 실패 → 중계 서버는 조회로 확인
  const openSocket = async () => {
    opened += 1;
    throw new Error('no websocket in tests');
  };
  const orderLog = new OrderLog(join(dir, 'orders.jsonl'));
  const app = createApp({
    store, brokers: kiwoomOnly({ client: new KiwoomClient(ENDPOINTS, fake.fetch, { openSocket }), fillCheckWaitsMs: [0] }), orderLog,
    admin: { verify: async () => null }, site: { publicOrigin: ORIGIN, serverIp: '203.0.113.10' },
  });
  const user = store.createUser({ name: '홍길동', mode: 'mock', permissions: ['buy', 'sell'] });
  const { token } = store.redeemInvite(store.createInvite(user.id))!;
  store.updateUser(user.id, { consent: currentConsent() });
  const { run, close } = await startClient(app, dir);
  try {
    const cred = `${token}.APPKEY-1.SECRET-1`;
    const okBody = (b: Record<string, unknown>) => ({ body: { return_code: 0, return_msg: '', ...b } });

    fake.reply('/api/dostk/ordr', okBody({ ord_no: '0000123' }));
    const waited = await run(['buy', '005930', '1', '--confirm'], cred);
    assert.equal(waited.code, 0, waited.err);
    assert.equal(JSON.parse(waited.out).fill.source, 'poll');
    assert.equal(opened, 1, 'the default asks the server to wait');

    fake.reply('/api/dostk/ordr', okBody({ ord_no: '0000124' }));
    const quick = await run(['sell', '005930', '1', '75000', '--confirm', '--wait', '0'], cred);
    assert.equal(quick.code, 0, quick.err);
    assert.equal(JSON.parse(quick.out).fill.source, undefined);
    assert.equal(opened, 1, '--wait 0 opens no socket');

    const refused = await run(['buy', '005930', '2', '--confirm', '--wait', '46'], cred);
    assert.equal(refused.code, 1);
    assert.equal(JSON.parse(refused.out).error, 'waitSec 는 0~45 초입니다.');

    const before = fake.apiCalls().length;
    for (const args of [['buy', '005930', '1', '--confirm', '--wait', 'x'], ['orders', '--wait', '5'], ['reserve-buy', '005930', '1', '--wait', '5']]) {
      assert.equal((await run(args, cred)).code, 2, args.join(' '));
    }
    assert.equal(fake.apiCalls().length, before, 'refused before calling the server');
  } finally {
    close();
  }
});

test('the client documents --wait and the fill source', async () => {
  const { app } = setup();
  const py = await (await app.request('/stock_openapi_gw.py')).text();
  assert.match(py, /python3 stock_openapi_gw\.py buy [^\n]*--confirm[^\n]*--wait/, 'usage shows --wait');
  assert.match(py, /def buy\([^)]*wait=20/, 'buy() waits 20 seconds by default');
  assert.match(py, /def sell\([^)]*wait=20/, 'sell() waits 20 seconds by default');
  assert.match(py, /def buy\([\s\S]*?rejected/, 'buy() docstring names rejected');
  assert.match(py, /def buy\([\s\S]*?source/, 'buy() docstring names the fill source');
  assert.ok(!py.includes('`'), 'no backticks in the Python source');
});

// ── 403 의 error 문장과 notice 필드 ───────────────────────

/** 고지 동의 상태가 다른 사용자 하나와 그 사용자의 통합 키 */
function appWith(o: { consent: { version: string; at: string } | null }) {
  const dir = mkdtempSync(join(tmpdir(), 'kb-client-'));
  const store = new Store(join(dir, 'users.json'));
  const fake = new FakeKiwoom();
  const orderLog = new OrderLog(join(dir, 'orders.jsonl'));
  const app = createApp({
    store, brokers: kiwoomOnly({ client: new KiwoomClient(ENDPOINTS, fake.fetch), now: () => NOTICE_CHANGED_AT + 86_400_000 }), orderLog,
    admin: { verify: async () => null }, site: { publicOrigin: ORIGIN, serverIp: '203.0.113.10' },
    now: () => NOTICE_CHANGED_AT + 86_400_000,
  });
  const user = store.createUser({ name: '홍길동', mode: 'mock', permissions: ['info', 'buy', 'sell'] });
  const { token } = store.redeemInvite(store.createInvite(user.id))!;
  store.updateUser(user.id, { consent: o.consent });
  return { dir, app, cred: `${token}.APPKEY-1.SECRET-1` };
}

test('the client prints the server\'s 403 message as it is, on stderr', { skip: python ? false : 'python not installed' }, async () => {
  const needed = appWith({ consent: null });
  const a = await startClient(needed.app, needed.dir);
  try {
    const r = await a.run(['me'], needed.cred);
    assert.equal(r.code, 1);
    assert.equal(JSON.parse(r.out).error, '책임 고지 동의가 필요합니다. 메일로 받은 링크에서 동의하세요.');
    assert.equal(r.err.trim(), '책임 고지 동의가 필요합니다. 메일로 받은 링크에서 동의하세요.');
  } finally {
    a.close();
  }
});

test('the client prints the notice field to stderr once per run, and not when there is none', { skip: python ? false : 'python not installed' }, async () => {
  const old = appWith({ consent: { version: '2026-01-01', at: '2026-01-02T00:00:00.000Z' } });
  const a = await startClient(old.app, old.dir);
  try {
    const r = await a.run(['me'], old.cred);
    assert.equal(r.code, 0, r.err);
    assert.equal(JSON.parse(r.out).notice, NOTICE_TEXT, 'the JSON on stdout is untouched');
    assert.equal(r.err.trim(), NOTICE_TEXT);
    // 한 번 실행 안에서 여러 번 불러도 한 번만
    const twice = await new Promise<{ err: string }>((resolve) => {
      const env: NodeJS.ProcessEnv = { ...process.env, PYTHONIOENCODING: 'utf-8', STOCK_OPENAPI_GW_CREDENTIAL: old.cred };
      execFile(python!, ['-c', 'import stock_openapi_gw; stock_openapi_gw.me(); stock_openapi_gw.me(); stock_openapi_gw.stock("005930")'], { env, cwd: old.dir }, (_e, _out, err) => resolve({ err: String(err) }));
    });
    assert.equal(twice.err.split(NOTICE_TEXT).length - 1, 1, 'printed once for three calls');
  } finally {
    a.close();
  }

  const current = appWith({ consent: currentConsent() });
  const b = await startClient(current.app, current.dir);
  try {
    const r = await b.run(['me'], current.cred);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.err, '');
  } finally {
    b.close();
  }
});

// ── 증권사가 둘일 때 (2026-12-15): --confirm-high-value, NOT_SUPPORTED, me, 취소·정정 번호, 도움말 ──────

test('the client sends confirmHighValue only with --confirm-high-value, on buy, sell and modify, and refuses the flag on other commands', { skip: python ? false : 'python not installed' }, async () => {
  const { dir, app, fake, token } = setup();
  const posted: Array<{ path: string; body: Record<string, unknown> }> = [];
  const { run, close } = await startClient({
    fetch: async (req) => {
      if (req.method === 'POST') posted.push({ path: new URL(req.url).pathname, body: (await req.clone().json()) as Record<string, unknown> });
      return app.fetch(req);
    },
    request: (path) => app.request(path),
  }, dir);
  try {
    const cred = `${token}.APPKEY-1.SECRET-1`;
    for (const args of [['buy', '005930', '1', '--confirm-high-value'], ['sell', '005930', '1', '75000', '--confirm-high-value'], ['modify', '0000123', '005930', '0', '74000', '--confirm-high-value']]) {
      const r = await run(args, cred);
      assert.equal(r.code, 0, `${args.join(' ')}: ${r.err}`);
      assert.equal(JSON.parse(r.out).preview, true, 'still a preview without --confirm');
      assert.equal(posted.at(-1)!.body.confirmHighValue, true, args.join(' '));
    }
    for (const args of [['buy', '005930', '1'], ['sell', '005930', '1', '75000'], ['modify', '0000123', '005930', '0', '74000']]) {
      assert.equal((await run(args, cred)).code, 0);
      assert.ok(!('confirmHighValue' in posted.at(-1)!.body), `${args.join(' ')} sends no confirmHighValue`);
    }
    const before = posted.length;
    for (const args of [['cancel', '0000123', '005930', '--confirm-high-value'], ['orders', '--confirm-high-value'], ['reserve-buy', '005930', '1', '--confirm-high-value'],
      ['stock', '005930', '--confirm-high-value']]) {
      const r = await run(args, cred);
      assert.equal(r.code, 2, args.join(' '));
      assert.match(r.err, /--confirm-high-value[^\n]*buy, sell, modify/);
    }
    assert.equal(posted.length, before, 'refused before calling the server');
    assert.equal(fake.apiCalls().length, 0, 'previews only: nothing reached Kiwoom');
  } finally {
    close();
  }
});

test('the client functions take confirm_high_value on buy, sell and modify', async () => {
  const { app } = setup();
  const py = await (await app.request('/stock_openapi_gw.py')).text();
  for (const fn of ['buy', 'sell', 'modify']) assert.match(py, new RegExp(`^def ${fn}\\([^)]*confirm_high_value=False\\)`, 'm'), fn);
  assert.match(py, /if confirm_high_value:\n\s+body\["confirmHighValue"\] = True/);
});

const TOSS_CREDS: TossCreds = { clientId: 'made-up-client', clientSecret: 'made-up-secret', accountSeq: null };

/** 토스 사용자(키 묶임·고지 동의 끝)와 앱. 가짜 토스는 토큰·계좌 목록과 replies 에 넣은 답만 준다 (그 밖은 418) */
function tossSetup() {
  const dir = mkdtempSync(join(tmpdir(), 'kb-client-toss-'));
  const store = new Store(join(dir, 'users.json'));
  const sent: Array<{ method: string; path: string; body: string }> = [];
  const replies = new Map<string, unknown>();
  const fetchToss = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    sent.push({ method, path: url.pathname, body: init?.body ? String(init.body) : '' });
    if (url.pathname === '/oauth2/token') return Response.json({ access_token: 'tok-1', token_type: 'Bearer', expires_in: 86_400 });
    if (url.pathname === '/api/v1/accounts') return Response.json({ result: [{ accountNo: '111-11-111111', accountSeq: 1, accountType: 'BROKERAGE' }] });
    const reply = replies.get(`${method} ${url.pathname}`);
    if (reply !== undefined) return Response.json({ result: reply });
    return Response.json({ error: { code: 'no-reply', message: `준비된 답 없음 ${method} ${url.pathname}` } }, { status: 418 });
  };
  const toss = tossBroker({ client: new TossClient({ rest: 'https://toss.test', fetch: fetchToss, gapsMs: {} }), fillCheckWaitsMs: [0] });
  const app = createApp({
    store, brokers: { toss }, orderLog: new OrderLog(join(dir, 'orders.jsonl')),
    admin: { verify: async () => null }, site: { publicOrigin: ORIGIN, serverIp: '203.0.113.10' },
  });
  const user = store.createUser({ name: '토스사용자', mode: 'real', permissions: ['info', 'balance', 'buy', 'sell'], broker: 'toss' });
  const { token } = store.redeemInvite(store.createInvite(user.id))!;
  store.updateUser(user.id, { consent: tossConsent(), keyPin: toss.fingerprint(TOSS_CREDS) });
  const b64 = (v: string) => Buffer.from(v, 'utf8').toString('base64url');
  return { dir, app, sent, replies, cred: [token, b64(TOSS_CREDS.clientId), b64(TOSS_CREDS.clientSecret)].join('.') };
}

test('a NOT_SUPPORTED answer (501, or 400 with allowed) exits 1 with the server\'s message and allowed, and no "unknown" warning even on --confirm', { skip: python ? false : 'python not installed' }, async () => {
  const s = tossSetup();
  const { run, close } = await startClient(s.app, s.dir);
  try {
    const missing = await run(['reserve-buy', '005930', '1', '--confirm'], s.cred);
    assert.equal(missing.code, 1, missing.err);
    const body = JSON.parse(missing.out);
    assert.deepEqual([body.code, body.broker, body.feature], ['NOT_SUPPORTED', 'toss', 'reservations'], 'the JSON is printed as it is');
    assert.ok(missing.err.includes(body.error), 'the server\'s message on stderr');
    assert.doesNotMatch(missing.err, /접수|다시 보내지 마세요/, 'not the lost-answer warning: nothing was sent');

    const value = await run(['buy', '005930', '1', '--type', 'best', '--confirm'], s.cred);
    assert.equal(value.code, 1, value.err);
    const v = JSON.parse(value.out);
    assert.deepEqual([v.code, v.allowed], ['NOT_SUPPORTED', ['market', 'limit']]);
    assert.ok(value.err.includes(v.error), 'the server\'s message on stderr');
    assert.match(value.err, /market, limit/, 'allowed on stderr');
    assert.doesNotMatch(value.err, /접수|다시 보내지 마세요/);

    const lookup = await run(['cash'], s.cred);
    assert.equal(lookup.code, 1);
    assert.match(lookup.err, /토스증권에는 예수금 기능이 없습니다/);

    assert.deepEqual(s.sent.filter((c) => c.method === 'POST' && c.path.startsWith('/api/v1/orders')), [], 'nothing reached Toss');
  } finally {
    close();
  }
});

test('a 501 the relay did not write (no NOT_SUPPORTED code) on --confirm is still a lost answer: exit 3 and the warning', { skip: python ? false : 'python not installed' }, async () => {
  const { dir, app, token } = setup();
  const { run, close } = await startClient({
    fetch: (req) => (new URL(req.url).pathname === '/api/orders/buy' ? Response.json({ error: 'Not Implemented' }, { status: 501 }) : app.fetch(req)),
    request: (path) => app.request(path),
  }, dir);
  try {
    const r = await run(['buy', '005930', '1', '--confirm'], `${token}.APPKEY-1.SECRET-1`);
    assert.equal(r.code, 3);
    assert.match(r.err, /중계 서버의 답을 받지 못해 접수됐는지 모릅니다[^\n]*다시 보내지 마세요/);
  } finally {
    close();
  }
});

test('me prints the feature table as the server gives it, without the broker or its name', { skip: python ? false : 'python not installed' }, async () => {
  const { dir, app, token } = setup();
  const { run, close } = await startClient(app, dir);
  try {
    const r = await run(['me'], `${token}.APPKEY-1.SECRET-1`);
    assert.equal(r.code, 0, r.err);
    const me = JSON.parse(r.out);
    assert.deepEqual(['broker' in me, 'brokerName' in me], [false, false]);
    assert.equal(me.features.conditions, true);
    assert.deepEqual(me.features.order, ['market', 'limit', 'limit-ioc', 'best', 'best-ioc']);
  } finally {
    close();
  }
});

test('a confirmed Toss cancel prints both the new order number and the original one', { skip: python ? false : 'python not installed' }, async () => {
  const s = tossSetup();
  s.replies.set('GET /api/v1/orders/ORIG-1', {
    orderId: 'ORIG-1', symbol: '005930', side: 'BUY', orderType: 'LIMIT', timeInForce: 'DAY', status: 'PENDING', price: '70000', quantity: '10',
    orderAmount: null, currency: 'KRW', orderedAt: '2026-12-15T09:30:00+09:00', canceledAt: null,
    execution: { filledQuantity: '0', averageFilledPrice: null, filledAmount: null, commission: null, tax: null, filledAt: null, settlementDate: null },
  });
  s.replies.set('POST /api/v1/orders/ORIG-1/cancel', { orderId: 'CANCEL-2' });
  const { run, close } = await startClient(s.app, s.dir);
  try {
    const r = await run(['cancel', 'ORIG-1', '005930', '--confirm'], s.cred);
    assert.equal(r.code, 0, r.err);
    const out = JSON.parse(r.out);
    assert.deepEqual([out.outcome, out.orderNo, out.originalOrderNo, out.brokerName], ['accepted', 'CANCEL-2', 'ORIG-1', '토스증권']);
  } finally {
    close();
  }
});

test('the help names the service 중계 서버, shows features but no broker for me, lists --confirm-high-value, and labels exactly the commands Toss lacks', async () => {
  const { app } = setup();
  const py = await (await app.request('/stock_openapi_gw.py')).text();
  const help = py.split('"""')[1];
  assert.match(help.split('\n')[0], /^중계 서버 클라이언트/);
  const meHelp = help.split('\n').find((l) => /python3 stock_openapi_gw\.py me /.test(l))!;
  assert.match(meHelp, /되는 기능/);
  assert.doesNotMatch(meHelp, /증권사/);
  assert.match(help, /python3 stock_openapi_gw\.py buy [^\n]*--confirm-high-value/);
  assert.match(help, /--confirm-high-value[\s\S]*buy, sell, modify/);
  assert.match(help, /NOT_SUPPORTED[^\n]*1/, 'the exit codes name NOT_SUPPORTED');
  const toss = tossBroker({ client: new TossClient({ rest: 'https://toss.invalid' }) });
  const commands = (Object.entries(FEATURE_COMMANDS) as [Feature, string[]][]).flatMap(([f, cmds]) => cmds.map((c) => ({ f, c })))
    .sort((a, b) => b.c.length - a.c.length);
  const lines = help.split('\n');
  let labelled = 0;
  lines.forEach((line, i) => {
    if (!line.startsWith('  python3 stock_openapi_gw.py ') || line.startsWith('  python3 stock_openapi_gw.py me ')) return;
    const rest = line.slice('  python3 stock_openapi_gw.py '.length);
    const hit = commands.find(({ c }) => rest === c || rest.startsWith(`${c} `));
    assert.ok(hit, `a feature for: ${line}`);
    let entry = line;
    for (let j = i + 1; j < lines.length && /^ {10,}\S/.test(lines[j]); j++) entry += `\n${lines[j]}`;
    const label = entry.includes('[키움증권만]');
    if (label) labelled += 1;
    if (toss.features[hit!.f] === false) assert.ok(label, `${hit!.c} is labelled Kiwoom-only`);
    else if (!entry.includes('--type')) assert.ok(!label, `${hit!.c} is not labelled Kiwoom-only`);
    else assert.ok(label, 'the other order types are Kiwoom-only');
  });
  assert.ok(labelled > 20);
  assert.match(help, /\[키움증권만\][^\n]*(표시|계정)/, 'the help says what the label means');
  // 표시가 붙은 명령은 501, 표시가 붙은 값(--type)은 400. 400 의 code·allowed 는 중계 서버가 아는 값일 때만
  assert.match(help, /그 명령은 501 \(code NOT_SUPPORTED\),\s+그 값은 400/);
  assert.match(help, /목록에 없는 값은 400 이고,\s+중계 서버가 아는 값인데 내 증권사가 받지 않는 값이면 code NOT_SUPPORTED 와 allowed/);
  // 통합 키가 없을 때의 안내는 증권사에 상관없는 말 (키움 키 모양을 적지 않는다)
  assert.ok(py.includes('통합 키(초대 화면에서 만든 값 하나)를 이 변수로 넘기세요'));
  assert.ok(!py.includes('접속토큰.앱키.시크릿'));
});

// ── 통합 키가 밖으로 나가지 않게 ─────────────────────────

test('a combined key broken by a line break, a space or a non-ASCII letter is refused without printing any part of it', { skip: python ? false : 'python not installed' }, async () => {
  const { dir, app, token } = setup();
  const { run, close } = await startClient(app, dir);
  try {
    for (const gap of ['\n', '\r\n', ' ', '키']) {
      const r = await run(['me'], `${token}.APPKEY-1.SECRET${gap}TAIL-1`);
      assert.equal(r.code, 2, JSON.stringify(gap));
      assert.match(r.err, /STOCK_OPENAPI_GW_CREDENTIAL/);
      for (const part of [token, 'APPKEY-1', 'SECRET', 'TAIL-1']) {
        assert.ok(!r.out.includes(part) && !r.err.includes(part), `${JSON.stringify(gap)}: prints ${part}`);
      }
    }
  } finally {
    close();
  }
});

test('the client does not follow a redirect: the combined key goes to no other address', { skip: python ? false : 'python not installed' }, async () => {
  const { dir, app, token } = setup();
  const seen: (string | null)[] = [];
  const other = serve({ fetch: (req) => { seen.push(req.headers.get('authorization')); return Response.json({}); }, hostname: '127.0.0.1', port: 0 });
  await new Promise((resolve) => other.once('listening', resolve));
  const { run, close } = await startClient({
    fetch: () => Response.redirect(`http://127.0.0.1:${(other.address() as AddressInfo).port}/login`, 302),
    request: (path) => app.request(path),
  }, dir);
  try {
    for (const args of [['me'], ['buy', '005930', '1', '--confirm']]) {
      const r = await run(args, `${token}.APPKEY-1.SECRET-1`);
      assert.deepEqual(seen, [], `${args[0]}: nothing reaches the other address`);
      assert.equal(r.code, 1, args[0]);
    }
  } finally {
    close();
    other.close();
  }
});

/** 응답을 정해 둔 서버에 클라이언트를 붙인다 */
async function clientAgainst(answer: (req: Request) => Response) {
  const { dir, app } = setup();
  return { dir, ...(await startClient({ fetch: answer, request: (path) => app.request(path) }, dir)) };
}

const LONG_KEY = 'kgw_made_up_access_token.made-up-app-key-1.made-up-secret-key-1';

test('an answer that repeats the combined key or a part of it is printed with the key hidden', { skip: python ? false : 'python not installed' }, async () => {
  for (const status of [200, 400, 502]) {
    for (const json of [true, false]) {
      const { run, close } = await clientAgainst((req) => {
        const text = `got ${req.headers.get('authorization')} and made-up-secret-key-1`;
        return json ? Response.json({ error: text, notice: text }, { status }) : new Response(text, { status });
      });
      try {
        const r = await run(['me'], LONG_KEY);
        for (const part of LONG_KEY.split('.')) assert.ok(!(r.out + r.err).includes(part), `${status} json=${json}: prints ${part}`);
        if (json) assert.equal(JSON.parse(r.out).error, 'got Bearer *** and ***');
      } finally {
        close();
      }
    }
  }
});

test('no error of the imported client carries the combined key in its local variables', { skip: python ? false : 'python not installed' }, async () => {
  const cases: [string, (() => Response) | null, string][] = [
    ['refused', () => Response.json({ error: 'no' }, { status: 400 }), LONG_KEY],
    ['redirect', () => new Response(null, { status: 302, headers: { location: 'http://127.0.0.1:1/' } }), LONG_KEY],
    ['not JSON', () => new Response('<html>'), LONG_KEY],
    ['no connection', null, LONG_KEY],
    ['broken key', null, `${LONG_KEY}\nTAIL`],
  ];
  for (const [name, answer, credential] of cases) {
    const { dir, close } = await clientAgainst(answer ?? (() => new Response()));
    if (!answer) close();
    // 지역 변수까지 적는 오류 보고 도구(Sentry, IPython 등)와 같은 방식으로 찍는다. 숨은 앞선 오류(__context__)도 따라간다
    const file = join(dir, 'report.py');
    writeFileSync(file, [
      'import traceback, stock_openapi_gw',
      'try:',
      '    stock_openapi_gw.me()',
      'except Exception as e:',
      '    while e is not None:',
      '        print(type(e).__name__, "".join(traceback.TracebackException.from_exception(e, capture_locals=True).format()))',
      '        e = e.__cause__ or e.__context__',
    ].join('\n'));
    const out = await new Promise<string>((resolve) => {
      execFile(python!, [file], { env: { ...process.env, PYTHONIOENCODING: 'utf-8', STOCK_OPENAPI_GW_CREDENTIAL: credential } }, (_e, o, err) => resolve(String(o) + String(err)));
    });
    if (answer) close();
    assert.match(out, name === 'broken key' ? /^UsageError/ : /^GatewayError/, `${name}: ${out}`);
    for (const part of LONG_KEY.split('.')) assert.ok(!out.includes(part), `${name}: shows ${part}`);
  }
});

test('a confirmed order whose answer cannot be read warns not to resend and exits 3, not 1', { skip: python ? false : 'python not installed' }, async () => {
  const { run, close } = await clientAgainst(() => new Response('{"outcome": "acc'));
  try {
    const order = await run(['buy', '005930', '1', '--confirm'], LONG_KEY);
    assert.equal(order.code, 3, order.err);
    assert.match(order.err, /접수됐는지 모릅니다[^\n]*다시 보내지 마세요/);
    assert.match(JSON.parse(order.out).error, /중계 서버의 답을 읽지 못했습니다/);
    assert.doesNotMatch(order.err, /Traceback/);
    const lookup = await run(['me'], LONG_KEY);
    assert.equal(lookup.code, 3);
    assert.doesNotMatch(lookup.err, /Traceback|다시 보내지 마세요/);
  } finally {
    close();
  }
});

test('the client sends a dollar price with decimals for a US ticker on available, buy, sell and modify; quantities and won prices stay whole numbers', { skip: python ? false : 'python not installed' }, async () => {
  const s = tossSetup();
  s.replies.set('GET /api/v1/buying-power', { currency: 'USD', cashBuyingPower: '3500.5' });
  s.replies.set('GET /api/v1/orders/US-1', {
    orderId: 'US-1', symbol: 'AAPL', side: 'BUY', orderType: 'LIMIT', timeInForce: 'DAY', status: 'PENDING', price: '185.5', quantity: '3',
    orderAmount: null, currency: 'USD', orderedAt: '2026-12-15T23:30:00+09:00', canceledAt: null,
    execution: { filledQuantity: '0', averageFilledPrice: null, filledAmount: null, commission: null, tax: null, filledAt: null, settlementDate: null },
  });
  const asked: string[] = [];
  const posted: string[] = [];
  const { run, close } = await startClient({
    fetch: async (req) => {
      const url = new URL(req.url);
      asked.push(url.pathname + url.search);
      if (req.method === 'POST') posted.push(await req.clone().text());
      return s.app.fetch(req);
    },
    request: (path) => s.app.request(path),
  }, s.dir);
  try {
    const available = await run(['available', 'AAPL', 'buy', '185.5'], s.cred);
    assert.equal(available.code, 0, available.err);
    assert.ok(asked.includes('/api/orders/available?code=AAPL&side=buy&price=185.5'), asked.join(' | '));
    assert.equal(JSON.parse(available.out).currency, 'USD');

    const buy = await run(['buy', 'AAPL', '3', '185.5'], s.cred);
    assert.equal(buy.code, 0, buy.err);
    assert.deepEqual([JSON.parse(buy.out).preview, JSON.parse(buy.out).order.currency], [true, 'USD']);
    assert.deepEqual([JSON.parse(posted.at(-1)!).qty, JSON.parse(posted.at(-1)!).price], [3, 185.5]);

    const sell = await run(['sell', 'AAPL', '2', '0.1234'], s.cred);
    assert.equal(sell.code, 0, sell.err);
    assert.equal(JSON.parse(posted.at(-1)!).price, 0.1234);

    const modify = await run(['modify', 'US-1', 'AAPL', '3', '186.25'], s.cred);
    assert.equal(modify.code, 0, modify.err);
    assert.deepEqual([JSON.parse(posted.at(-1)!).qty, JSON.parse(posted.at(-1)!).price], [3, 186.25]);

    // 원화 가격은 그대로 정수로 보낸다
    assert.equal((await run(['buy', '005930', '1', '75000'], s.cred)).code, 0);
    assert.match(posted.at(-1)!, /"price": ?75000[,}]/);

    const before = posted.length;
    for (const args of [['buy', 'AAPL', '1.5', '185.5'], ['buy', 'AAPL', '3', 'nan'], ['buy', 'AAPL', '3', '1e3'], ['modify', 'US-1', 'AAPL', '3.0', '186.25'], ['cancel', 'US-1', 'AAPL', '1.5']]) {
      const r = await run(args, s.cred);
      assert.equal(r.code, 2, args.join(' '));
      assert.match(r.err, /수량[^\n]*정수/, args.join(' '));
    }
    assert.equal(posted.length, before, 'refused before calling the server');
  } finally {
    close();
  }
});

test('the client help and functions say where a US ticker and a dollar price go', async () => {
  const { app } = setup();
  const py = await (await app.request('/stock_openapi_gw.py')).text();
  const help = py.split('"""')[1];
  assert.match(help, /stock NVDA[^\n]*usFeatures/);
  assert.match(help, /buy NVDA 1 185\.5[^\n]*달러/);
  assert.match(py, /def stock\(code\):\r?\n    """[^\n]*미국 티커/);
  assert.match(py, /def available\(code, side, price\):\r?\n    """[^\n]*달러/);
});
