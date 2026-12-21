/**
 * 가이드(/)는 증권사를 말하지 않는다: 어느 증권사가 붙은 서버든 같은 글이고, 증권사 이름이나 그 증권사만의 말(프로그램, 주소, API 번호, 키 이름)이 없다.
 * 증권사마다 다른 규칙은 AI 가 볼 수 있는 것(me 의 mode·features, 미리보기의 message, 결과의 칸)에 묶어 쓴다.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/app.ts';
import { OrderLog } from '../src/audit.ts';
import { Store } from '../src/store.ts';
import { FEATURES, type Feature } from '../src/brokers/features.ts';
import { KiwoomClient } from '../src/brokers/kiwoom/client.ts';
import { kiwoomBroker } from '../src/brokers/kiwoom/index.ts';
import { TossClient } from '../src/brokers/toss/client.ts';
import { tossBroker } from '../src/brokers/toss/index.ts';
import type { Brokers } from '../src/brokers/types.ts';
import { FEATURE_COMMANDS, guideText } from '../src/guide.ts';
import { ENDPOINTS } from './helpers.ts';

const noNetwork = async (): Promise<Response> => {
  throw new Error('no network in tests');
};
const kiwoom = kiwoomBroker({ client: new KiwoomClient(ENDPOINTS, noNetwork) });
const toss = tossBroker({ client: new TossClient({ rest: 'https://toss.invalid', fetch: noNetwork }) });
const ORIGIN = 'https://gw.test';
const text = guideText(ORIGIN);

const sectionOf = (title: string) => text.split(`\n## ${title}`)[1].split('\n## ')[0];
const subOf = (title: string) => text.split(`\n### ${title}`)[1].split(/\n##+ /)[0];
const rules = sectionOf('AI 가 지킬 것');
const ruleWith = (...words: string[]) => rules.split('\n- ').find((r) => words.every((w) => r.includes(w)));

test('the guide never names a broker', () => {
  for (const b of [kiwoom, toss]) {
    for (const word of [b.name, b.shortName, b.id]) assert.ok(!text.toLowerCase().includes(word.toLowerCase()), `the guide says ${word}`);
  }
});

test('the guide has nothing that tells which broker it is: programs, addresses, API numbers, key names', () => {
  const hints: [string, RegExp][] = [
    ['a broker program or portal', /영웅문|WTS|HTS|포털|openapi\.|\/img\//i],
    ['a login method of one broker', /공동인증서|간편인증|QR/],
    ['a broker API number', /\bk[at]\d{5}\b|\bTR\b/],
    ['the key names of one broker', /앱 키|시크릿 키|App Key|Secret Key|client_id|client_secret|base64url/i],
    ['account or exchange words of one broker', /종합매매|투자자지시|SOR|NXT|KRX/],
    ['a field or question that names the broker', /brokerName|kiwoomCode|어느 증권사를 연결/],
  ];
  for (const [what, re] of hints) {
    const line = text.split('\n').find((l) => re.test(l));
    assert.equal(line, undefined, `${what}: ${line}`);
  }
});

test('/ and /guide serve the same text whichever brokers the server has', async () => {
  for (const brokers of [{ kiwoom }, { kiwoom, toss }, { toss }] as Brokers[]) {
    const dir = mkdtempSync(join(tmpdir(), 'kgw-guide-'));
    const app = createApp({
      store: new Store(join(dir, 'users.json')), brokers, orderLog: new OrderLog(join(dir, 'orders.jsonl')),
      admin: { verify: async () => null }, site: { publicOrigin: ORIGIN, serverIp: '203.0.113.10' },
    });
    for (const path of ['/', '/guide']) assert.equal(await (await app.request(path)).text(), text, `${Object.keys(brokers).join('+')} ${path}`);
  }
});

test('the feature table lists every feature with its meaning and commands, and has no column for a broker', () => {
  const table = subOf('되는 기능 (features)').split('\n').filter((l) => l.startsWith('|'));
  assert.equal(table[0], '| 기능 (features) | 뜻 | 명령 |');
  assert.equal(table[1], '|---|---|---|');
  assert.deepEqual(table.slice(2), (Object.keys(FEATURES) as Feature[]).map((f) => `| ${f} | ${FEATURES[f]} | ${FEATURE_COMMANDS[f].join(', ')} |`));
  assert.match(subOf('되는 기능 (features)'), /me 결과의 features 가 그 사용자의 증권사에서 되는 기능/);
});

test('the agent does not ask which broker: the user picks it on the application form', () => {
  const first = rules.split('\n- ')[1];
  assert.match(first, /어느 증권사인지는 묻지 마세요/);
  assert.match(first, /신청서에서 직접 고르고/);
  assert.match(subOf('1단계.'), /증권사는 사용자가 신청서에서 직접 고릅니다[^\n]*어느 증권사인지 묻지 마세요/);
});

test('account, key and server IP steps are on the pages the user opens, and the guide sends the user there', () => {
  const prep = subOf('2~4단계.');
  assert.match(prep, /받는 방법은 증권사마다 달라, 신청을 확인한 화면과 초대 화면에 단계별로 나옵니다/);
  assert.match(prep, /증권사에 서버 IP 를 등록해야 합니다/);
  assert.match(prep, /실전과 모의투자 키가 서로 다른 증권사가 있습니다/);
  assert.match(prep, /채팅에 붙여 넣지 말고, 6단계의 초대 화면에만/);
  const setup = sectionOf('1. 처음 준비');
  const order = ['### 1단계.', '### 2~4단계.', '### 5단계.', '### 6단계.', '### 7단계.'].map((h) => setup.indexOf(h));
  assert.ok(order.every((i) => i >= 0), 'every step');
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
});

test('rules that depended on the broker name are tied to what the agent can see', () => {
  // 실제 주문: 모드로
  assert.match(ruleWith('mode', '"real"', '실제 주문') ?? '', /미리보기를 보여 줄 때마다 실제 주문이라고 말하세요/);
  // 팔 수 있는 수량: 그 칸이 null 일 때
  assert.match(ruleWith('sellableQty') ?? '', /sellableQty 가 null 이면[^\n]*available 종목코드 sell 가격 의 orderableQty/);
  // 되는 기능과 값: features 로
  assert.match(ruleWith('features', 'NOT_SUPPORTED') ?? '', /권하거나 부르기 전에 me 의 features/);
  const orderRules = subOf('증권사에 따라 다른 주문 규칙');
  assert.match(orderRules, /어느 증권사인지 몰라도 되게, 서버의 답/);
  // 취소·정정 수량: 어느 증권사든 맞는 값과, 미리보기의 message
  assert.match(orderRules, /취소\(cancel\): 수량을 빼거나 0 으로 보내면 어느 증권사든 남은 수량 전부/);
  assert.match(orderRules, /정정\(modify\): 가격을 바꿀 때만 쓰고, 수량에는 그 주문의 남은 수량\(orders 나 order-status 의 remainingQty\)/);
  assert.match(orderRules, /수량도 바꾸려면[^\n]*message 가 정정 후 주문 수량을 숫자로 말할 때만[^\n]*아니면 남은 수량을 취소한 뒤 새로 주문/);
  assert.match(orderRules, /remainingQty 가 null 이면[^\n]*정정하지 말고/);
  assert.doesNotMatch(orderRules, /message 가 그 수량을 어떻게 읽었는지 알려 주니/, 'not every broker\'s preview states what the quantity means');
  // 어느 주문번호로 확인하는가: 그 칸이 왔는지로
  assert.match(orderRules, /originalOrderNo 가 같이 왔으면/);
  // 고액 주문: 증권사의 거절로
  assert.match(orderRules, /고액 주문: 증권사가 고액 주문이라 확인이 필요하다며 거절하면/);
});

test('the guide says since when it does not name the broker', () => {
  const added = sectionOf('최근 추가 (2026-12-15)');
  assert.match(added, /2026-12-18 부터 이 문서는 증권사 이름을 말하지 않습니다/);
  assert.match(added, /2026-12-18 부터 me 는 증권사 이름을 주지 않습니다/);
});

// ── 예전 test/guide-brokers.test.ts 에서 남은 규칙: 증권사 이름 대신 AI 가 볼 수 있는 것으로 적혀 있는지 ──────────

const usage = sectionOf('2. 사용');
const errors = sectionOf('오류와 대처');
const reference = text.split('## 3. 결과 해석')[1];
const orders = subOf('주문 (매수는');
const orderRules = subOf('증권사에 따라 다른 주문 규칙');
/** "3. 결과 해석" 끝의 "증권사에 따라 다른 값" 목록 */
const otherValues = text.split('\n증권사에 따라 다른 값')[1].split('\n## ')[0];

test('every feature names the stock_openapi_gw.py commands that use it, and those commands are in the usage section', () => {
  assert.deepEqual(Object.keys(FEATURE_COMMANDS), Object.keys(FEATURES));
  for (const [f, cmds] of Object.entries(FEATURE_COMMANDS)) {
    assert.ok(cmds.length > 0, f);
    for (const cmd of cmds) assert.ok(usage.includes(`python3 stock_openapi_gw.py ${cmd}`), `${f}: usage shows ${cmd}`);
  }
});

test('the title and the naming rule call the service the "중계 서버", with no broker in front', () => {
  assert.equal(text.split('\n')[0], '# 중계 서버 사용법 (AI 에이전트용: Muse, Grok Bot 등)');
  assert.ok(rules.includes('\n- 사용자에게 이 서버를 말할 때는 "중계 서버" 라고 하세요. relay, 릴레이 같은 말은 쓰지 마세요.\n'));
});

test('a feature the broker lacks: features is false, the answer is 501 NOT_SUPPORTED, nothing was sent, no imitation', () => {
  const line = sectionOf('안 되는 것').split('\n').find((l) => l.startsWith('- 증권사에 없는 기능'));
  assert.ok(line, 'the not-supported section has the line');
  for (const re of [/me 의 features 가 false 인 기능/, /501/, /NOT_SUPPORTED/, /아무것도 보내지 않습니다/, /흉내 내지 마세요/]) assert.match(line!, re, String(re));
  const first = rules.split('\n- ')[1];
  assert.match(first, /stock_openapi_gw\.py me[^\n]*features/, 'the first rule reads features from me');
  assert.match(reference, /GET \/api\/me\n→ [^\n]*"accounts"[^\n]*"features"/, 'me returns features');
  const e501 = errors.split('\n- ').find((l) => l.startsWith('501'));
  assert.ok(e501, 'the errors section explains 501');
  for (const re of [/NOT_SUPPORTED/, /보내지 않았습니다/, /흉내 내지 마세요/]) assert.match(e501!, re, String(re));
  const exit = usage.split('\n').find((l) => l.startsWith('종료 코드:'));
  assert.match(exit!, /NOT_SUPPORTED[^\n]*1|1[^\n]*NOT_SUPPORTED/, 'the exit codes say a NOT_SUPPORTED answer ends with 1');
});

test('400 for a value outside the list: code NOT_SUPPORTED and allowed only for a value the server knows but the broker does not take', () => {
  const scoped = /이 서버가 아는 값(인데|이지만) 그 증권사가 받지 않는 값/;
  const table = subOf('되는 기능 (features)');
  assert.match(table, /목록에 없는 값을 넣으면 400/);
  assert.match(table, new RegExp(`400 에서 ${scoped.source}이면 code "NOT_SUPPORTED" 와 allowed[^\\n]*그 밖의 틀린 값은 error 문장만`));
  const features = ruleWith('features', 'NOT_SUPPORTED')!;
  assert.match(features, /false[^\n]*권하지 마세요/);
  assert.match(features, /목록에 없는 값은 400/);
  assert.match(features, new RegExp(`${scoped.source}이면 code "NOT_SUPPORTED" 와 allowed`));
  const e501 = errors.split('\n- ').find((l) => l.startsWith('501'))!;
  assert.match(e501, new RegExp(`400 에 code "NOT_SUPPORTED" 와 allowed 가 오면 ${scoped.source}`));
  assert.match(sectionOf('최근 추가 (2026-12-15)'), new RegExp(`${scoped.source}은 400`));
});

test('403 for a missing permission, and a feature the broker lacks is 501 whatever the permissions', () => {
  const line = reference.split('\n').find((l) => l.startsWith('응답은 JSON 입니다.'))!;
  assert.match(line, /권한이 없는 기능은 403 이 옵니다\. 그 증권사에 없는 기능은 권한이 있든 없든 501 \(code "NOT_SUPPORTED"\) 입니다\.$/);
});

test('the connect flow: stored key → me → done; no key → mail link → secure input or /apply → me again', () => {
  const first = rules.split('\n- ')[1];
  const at = (s: string, from = 0) => {
    const i = first.indexOf(s, from);
    assert.ok(i >= 0, `the first rule says ${s}`);
    return i;
  };
  const stored = at('저장된 통합 키');
  const me = at('stock_openapi_gw.py me', stored);
  const done = at('끝입니다', me);
  const link = at('"메일로 받은 링크가 있나요?"', done);
  const input = at('보안 저장소 입력 화면을 띄워', link);
  const apply = at(`${ORIGIN}/apply`, input);
  const prepare = at('신청을 확인한 화면', apply);
  const after = at('저장한 뒤 me', prepare);
  assert.ok(stored < me && me < done && done < link && link < input && input < apply && apply < prepare && prepare < after);
  for (const word of ['mode', '권한', '계좌', 'features']) assert.ok(first.slice(me, link).includes(word), `me confirms ${word}`);
  // 예전 규칙도 그대로: /recover, 기다리지 않기, 채팅에 키 넣지 않기
  assert.match(first, /\/recover/);
  assert.match(first, /채팅에 키를 붙여 넣으라고 하지 마세요/);
  assert.match(first, /me 가 성공할 때까지 stock, balance, 주문, 조건검색을 부르지 마세요/);
});

test('agent rules: null means not given, the account number always, the preview shows the account', () => {
  const nulls = rules.split('\n- ').find((r) => r.includes('null') && r.includes('주지 않'));
  assert.ok(nulls, 'a rule on null values');
  assert.match(nulls!, /0 이나 짐작한 값으로 채우지/);
  // null 의 뜻을 따로 적은 칸(accounts → accountsError 등)은 그 뜻대로: 모든 null 이 "증권사가 주지 않음" 은 아니다
  assert.match(nulls!, /따로 뜻을 적은 칸은 그 뜻대로[^\n]*accounts[^\n]*accountsError[^\n]*그 밖의 칸은 그 증권사가 그 값을 주지 않는 것/);
  const account = rules.split('\n- ').find((r) => r.startsWith('계좌번호를 항상 같이 보여 주세요'));
  assert.ok(account, 'account number always');
  assert.match(account!, /주문 미리보기/);
  assert.match(account!, /통합 키를 만들 때 계좌를 골랐다면 그 계좌이고, me 의 accounts 에서 첫 번째가 그 계좌/);
  assert.match(orders, /미리보기 내용\(계좌번호, 종목, 수량, 주문 유형 typeName, 가격, 모의\/실전\)/, 'the preview shown to the user names the account');
});

test('the high-value flow: refused first (422, nothing accepted), the amount confirmed by the user, then --confirm-high-value; a resend inside 10 seconds is 409', () => {
  const hv = orderRules.slice(orderRules.indexOf('고액 주문'));
  for (const re of [/422 "rejected"/, /접수된 것은 없습니다/, /주문 금액을 사용자에게 확인받은 뒤에만/, /--confirm-high-value/, /"confirmHighValue": true/,
    /매수·매도·정정/, /10초 안에[^\n]*409/, /되풀이해서 보내지 마세요/, /확인하기 전에는 붙이지 마세요/]) {
    assert.match(hv, re, String(re));
  }
  assert.ok(hv.indexOf('422') < hv.indexOf('확인받은 뒤에만'), 'refused first, then confirmed by the user');
  assert.match(ruleWith('--confirm-high-value') ?? '', /금액을 확인받았을 때만/);
  assert.match(usage, /python3 stock_openapi_gw\.py buy [^\n]*--confirm-high-value/, 'the usage shows the flag');
  // 409 뒤에 다시 보내는 것은 앞 요청이 접수된 것 없이 거절됐을 때만
  assert.match(orderRules, /앞 요청이 422 로 거절되어 접수된 것이 없을 때에만, 10초 넘게 기다렸다가 한 번만 다시 보내세요/);
  assert.match(orderRules, /그 밖의 409 는 앞 주문이 들어갔는지부터 확인합니다/);
  assert.match(text, /"unknown": 확인하다 오류가 남 \(error\)\. 주문 자체는 접수된 것입니다\. 위 outcome 의 "unknown"\(접수 여부를 모름\)과 다른 뜻입니다\./);
});

test('cancel and modify: what a broker may refuse, the new order number, and which number to check', () => {
  assert.match(orderRules, /주문 전체만 취소할 수 있는 증권사가 있어, 일부 수량의 취소는 400 으로 거절될 수 있습니다 \(아무것도 보내지 않음\)/);
  assert.match(orderRules, /0 은 받지 않는 증권사가 있습니다/);
  assert.match(orderRules, /일부라도 체결된 주문[^\n]*400[^\n]*아무것도 보내지 않[^\n]*남은 수량을 취소한 뒤 새로 주문/);
  assert.match(orderRules, /orderNo\(새 주문번호[^\n]*originalOrderNo\(원래 주문번호\)/);
  assert.match(orderRules, /취소: [^\n]*원래 주문번호[^\n]*order-status/);
  assert.match(orderRules, /정정: [^\n]*원래 주문번호[^\n]*"replaced"[^\n]*새 주문번호\(orderNo\)/);
  assert.match(orderRules, /"rejected" 이고 filledQty 가 null[^\n]*거부한 취소·정정 요청/);
  // 원래 주문이 돌아갔다고 단정하지 않는다: 원래 번호의 order-status 결과로만 판단
  assert.equal(orderRules.split('order-status 결과로만 판단하세요').length - 1, 1);
  assert.match(orderRules, /원래 주문번호로 order-status 를 다시 보고 그 결과로만 판단하세요/);
  assert.doesNotMatch(orderRules, /이전 상태로 돌아가 있으니/);
  assert.match(usage.split('\n').find((l) => l.startsWith('python3 stock_openapi_gw.py cancel'))!, /남은 수량 전부만 되는 증권사도 있습니다/);
  assert.match(usage.split('\n').find((l) => l.startsWith('python3 stock_openapi_gw.py modify'))!, /수량의 뜻은 증권사마다 다릅니다/);
});

test('order status words: canceled, rejected, replaced, partial that ended, brokerStatus', () => {
  assert.match(orders, /- "canceled": [^\n]*취소/);
  assert.match(orders, /- "replaced": [^\n]*새 주문번호/);
  assert.match(orders, /- "rejected": 접수된 뒤 증권사\(거래소\)가 거부/);
  assert.match(orders, /- "notFound": [^\n]*증권사 목록에 늦게/);
  assert.match(orders, /"rejected" 에 reason 없이 brokerStatus\(증권사 상태 글자\)가 같이 오는 증권사가 있습니다/);
  assert.match(otherValues, /"open", "partial", "filled", "rejected", "canceled", "replaced", "notFound", "unknown"/);
  assert.match(otherValues, /brokerStatus/);
});

test('a "partial" with remainingQty 0 is what the relay shows, never stated as a certain end: no cancel, and the user confirms in the broker app before a replacement order', () => {
  for (const line of text.split('\n')) {
    assert.doesNotMatch(line, /remainingQty 가 0 이면 일부만 체결되고 끝난 주문입니다/, line);
    assert.doesNotMatch(line, /끝난 주문\([^)]*remainingQty 가 0 인 "partial"/, line);
  }
  const line = orders.split('\n').find((l) => l.startsWith('"partial" 인데 remainingQty 가 0 이면')) ?? '';
  assert.match(line, /중계 서버가 일부만 체결되고 끝난 주문으로 보여 주는 것입니다/);
  assert.match(line, /cancel 을 권하지 마세요/);
  assert.match(line, /체결되지 않은 수량을 새로 주문하기 전에는[^\n]*남은 수량이 더 이상 대기 중이 아닌지[^\n]*증권사 앱에서 먼저 확인받으세요/);
});

test('cancel is offered only for an order still open; an ended order is not offered a cancel', () => {
  const fill = rules.split('\n- ').find((r) => r.startsWith('매수·매도를 --confirm 으로 보낸 뒤에는'))!;
  assert.match(fill, /아직 남은 주문\("open", 또는 remainingQty 가 남은 "partial"\)이면 cancel 로 취소할지도/);
  assert.match(fill, /끝난 주문\("canceled", "rejected"\)과 중계 서버가 끝난 주문으로 보여 주는 remainingQty 가 0 인 "partial" 에는 cancel 을 권하지 마세요[^\n]*400/);
  assert.match(orders, /끝난 주문\("canceled", "rejected"\)과 중계 서버가 끝난 주문으로 보여 주는 remainingQty 가 0 인 "partial" 은 cancel 이 400[^\n]*remainingQty 가 남은 "open", "partial" 에만/);
});

test('rejected (422, not accepted) vs unknown (500, never resend) vs NOT_SUPPORTED (501, nothing sent), and the "not sent" refusal', () => {
  assert.match(errors, /\n- 종료 코드 1, 422: 증권사가 거절했습니다[^\n]*"rejected" 이니 접수되지 않은 것/);
  assert.match(errors, /\n- "outcome": "unknown" \(HTTP 500, 또는 종료 코드 3\): 접수 여부를 모릅니다\. 절대 다시 보내지 마세요/);
  assert.match(errors, /\n- 501, code "NOT_SUPPORTED": [^\n]*보내지 않았습니다/);
  assert.match(errors, /\n- 503: 증권사가 답하지 않았습니다/);
  assert.match(errors, /\n- 409: [^\n]*증권사에는 가지 않았습니다/);
  assert.match(errors, /주문 요청[^\n]*401 이나 403[^\n]*보내지 않았습니다/, 'a 401 or 403 on an order request: that request was not sent');
  const i = orderRules.indexOf('- error 가 주문(또는 취소 요청, 정정 요청)을 "보내지 않았습니다" 라고 말하는 422');
  assert.ok(i >= 0, 'the "not sent" passage');
  const passage = orderRules.slice(i);
  assert.match(passage, /토큰[^\n]*계좌[^\n]*밀려/);
  assert.match(passage, /접수된 것은 없으니[^\n]*다시 확인받고 보내도 됩니다\.\n  매수·매도는 같은 주문을 10초 안에 다시 보내면 409 로 막히니 \(증권사에 가지 않음\), 다시 보낼 때는 10초 넘게 기다렸다가 보내세요\./);
  assert.doesNotMatch(passage, /취소·정정[^\n]*10초/, 'cancel and modify are not blocked for 10 seconds');
});

test('no sentence promises that a suspension or a broker change stops an order already sent', () => {
  for (const line of text.split('\n')) {
    if (/정지|증권사를 바꾸|바꾸면|바꾼 뒤/.test(line)) assert.doesNotMatch(line, /(주문|예약)[^\n]*(멈춥니다|멈춰|취소됩니다|막힙니다|나가지 않습니다)/, line);
  }
});

test('switching broker: ask the operator; first say old orders stay live at the old broker; then the old key is dead, a new link, the new notice, a new key', () => {
  const rule = rules.split('\n- ').find((r) => r.startsWith('증권사를 바꾸고 싶다고 하면'));
  assert.ok(rule);
  for (const re of [/운영자에게 요청/, /이미 넣은 주문과 예약은 그 증권사에 그대로 살아 있고/, /그 증권사 앱에서 직접 확인하고 취소/, /401/,
    /새 증권사의 키 입력 링크가 메일로 오거나 운영자가 전해 줍니다/, /고지에 동의/, /통합 키를 새로 만들어/,
    /바꾼 뒤에는 me 를 다시 실행해 mode 를 확인/, /실전투자만 있는 증권사로 바꾸면[^\n]*실제 돈/]) {
    assert.match(rule!, re, String(re));
  }
  assert.ok(rule!.indexOf('그대로 살아 있고') < rule!.indexOf('401'), 'the old orders come before the request');
  const e401 = errors.split('\n- ').find((l) => l.startsWith('401'))!;
  assert.match(e401, /메일로 오거나 운영자가 전해 준 새 증권사의 키 입력 링크/);
});

test('wanting both brokers: a separate mail address and account; this agent holds one combined key', () => {
  const rule = rules.split('\n- ').find((r) => r.startsWith('두 증권사를 함께 쓰고 싶다고 하면'));
  assert.ok(rule);
  for (const re of [/계정 하나로는 한 번에 증권사 하나만/, /다른 메일 주소로 따로 신청/, /통합 키\(stock-openapi-gw\) 하나만/, /다른 에이전트/]) assert.match(rule!, re, String(re));
});

test('the values a broker may return as null or with another meaning are each named, never given a value', () => {
  const want: [string, string[]][] = [
    ['GET /api/stocks/{종목코드}:', ['upperLimit', 'lowerLimit', 'high250', 'low250', 'marketCap', 'per', 'pbr', 'eps', 'roe', 'sales', 'operatingProfit', 'netIncome', 'open, high, low, volume', 'change, changeRate']],
    ['GET /api/stocks/{종목코드}/profile:', ['state', 'auditInfo', 'listedShares', 'lastPrice', 'orderWarning', 'market']],
    ['GET /api/stocks/{종목코드}/chart:', ['features.chart', 'period=minute&unit=N', '봉이 시작한 시각', 'amount']],
    ['GET /api/stocks/{종목코드}/orderbook:', ['totalAskQty', 'totalBidQty']],
    ['GET /api/index/{001|101}:', ['volume', 'amount', 'rising', 'unchanged', 'falling', 'upperLimit', 'lowerLimit']],
    ['GET /api/index/{001|101}/chart:', ['index-chart', 'volume']],
    ['GET /api/balance:', ['수수료·세금을 뺀', 'evaluation - purchase', 'usdTotals', 'currency "USD"', 'profitRate', 'estimatedAssets', 'sellableQty']],
    ['GET /api/orders/available:', ['orderableCash', 'orderableQty']],
    ['GET /api/orders/open', ['증권사 상태 글자', 'name', 'originalOrderNo']],
    ['GET /api/orders/filled?date=', ['주문 하나가 한 줄', 'fillNo', 'orderType', 'exchange', 'totals', '거부한 취소·정정 요청의 기록은 나오지 않']],
    ['POST /api/orders/buy', ['brokerStatus', '"poll"']],
  ];
  for (const [head, words] of want) {
    const item = otherValues.split('\n- ').find((l) => l.startsWith(head));
    assert.ok(item, `the list has ${head}`);
    for (const w of words) assert.ok(item!.includes(w), `${head} names ${w}`);
  }
  assert.match(otherValues, /null[^\n]*0 이나 다른 값으로 채우지/);
  assert.match(otherValues, /일부 증권사에만 해당/);
});

test('facts true for one broker only are written as "some brokers", so none is wrong for the other', () => {
  assert.match(orders, /--wait 0[^\n]*source 는 없거나 "poll"/);
  assert.match(orders, /일부만 체결되고 나머지가 취소된 주문이 "filled" 로 나오는 증권사가 있습니다/);
  assert.match(orders, /order-status 가 오늘 것만 봐서 지난 날 주문이 notFound 로 나오는 증권사가 있습니다/);
  assert.match(usage, /fills --date[^\n]*증권사에 따라 체결 하나하나가 한 줄[^\n]*체결이 있는 주문 하나가 한 줄/);
  assert.match(usage, /--type limit-ioc[^\n]*되는 유형은 me 의 features\.order 에 있는 값/);
  assert.match(sectionOf('안 되는 것'), /거래소 고르기: 주문이 나갈 거래소를 정하는 값은 없습니다/);
  assert.match(reference, /source\("realtime" 또는 "poll"\)는 waitSec 가 1 이상일 때 옵니다/);
  // 조회가 한 번도 되지 않은 fill 에는 source 가 없다: "언제나 poll" 은 조회가 된 fill 일 때만
  const always = text.split('\n').filter((l) => l.includes('언제나') && l.includes('"poll"'));
  assert.equal(always.length, 2, 'the fill reference and the list of other values');
  for (const l of always) assert.ok(l.includes('조회가 된 fill'), l);
  assert.match(otherValues, /조회가 한 번도 되지 않았으면 source 없이 \{"status": "unknown", "error"\}/);
});

test('the guide keeps the section order, the command groups, and the 502/504 rule in one line', () => {
  const at = (h: string) => {
    const i = text.indexOf(`\n## ${h}`);
    assert.ok(i >= 0, `"## ${h}" exists`);
    return i;
  };
  const order = ['사람이 보고 있다면', '쓸 수 있는 AI 에이전트', 'AI 가 지킬 것', '1. 처음 준비', '2. 사용', '안 되는 것', '오류와 대처', '3. 결과 해석',
    '최근 추가 (2026-12-15)', '최근 추가 (2026-12-11)'].map(at);
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  const groups = ['되는 기능 (features)', '시세·종목', '수급·순위·테마·업종·ETF', '뉴스', '내 계좌·기록', '주문 (매수는', '증권사에 따라 다른 주문 규칙', '예약주문', '조건검색', '종료 코드']
    .map((g) => usage.indexOf(`\n### ${g}`));
  groups.forEach((i, n) => assert.ok(i >= 0, `group ${n}`));
  assert.deepEqual(groups, [...groups].sort((a, b) => a - b));
  const lines = text.split('\n').filter((l) => /\b50[24]\b/.test(l));
  assert.ok(lines.length > 0);
  for (const l of lines) assert.match(l, /^- 중계 서버가 쓰지 않은 응답/, l);
});

test('the 2026-12-15 additions list every client change as a re-download item and the server-side changes as not needing one', () => {
  const [download, server] = sectionOf('최근 추가 (2026-12-15)').split('서버가 하는 일이라 stock_openapi_gw.py 를 다시 받지 않아도 되는 것');
  assert.ok(server, 'two lists');
  assert.match(download, /다시 받아야/);
  assert.match(download, /curl -fsSLO https:\/\/gw\.test\/stock_openapi_gw\.py/);
  for (const re of [/--confirm-high-value/, /buy, sell, modify/, /NOT_SUPPORTED[^\n]*종료 코드 1/, /다시 받기 전의 클라이언트는[^\n]*종료 코드 3/, /도움말/]) {
    assert.match(download, re, String(re));
  }
  for (const re of [/me 의 features/, /501/, /orderNo, originalOrderNo/]) assert.match(server, re, String(re));
  assert.doesNotMatch(server, /다시 받아야/);
});

test('the lost-answer rule, the unattended-run rule and the pasted-key rule are among the rules the AI keeps', () => {
  assert.match(rules, /--confirm 으로 보낸 명령의 답을 받지 못했으면 접수 여부를 모르는 것입니다[\s\S]*도구가 시간 제한으로 명령을 끊어[\s\S]*절대 다시 보내지 마세요[\s\S]*1~2분 뒤 한 번 더[\s\S]*--wait 를 그보다 짧게/, 'the lost-answer rule');
  assert.match(rules, /예약 기능으로 사용자 없이 도는 실행\(브리핑 등\)에서는 조회만 하고, --confirm 을 붙인 명령은 절대 보내지 마세요/, 'the unattended-run rule');
  assert.match(rules, /채팅에 붙여 넣었으면 그 값을 쓰지도 저장하지도 마세요[\s\S]*https:\/\/gw\.test\/recover 에서 다시 받고[\s\S]*키 묶음 해제/, 'the pasted-key rule');
  assert.match(rules, /운영자에게 문의하라고 안내할 때는 https:\/\/gw\.test\/privacy 에 있는 문의처/, 'where the operator\'s contact is');
  assert.match(rules, /파일이 없으면 me 를 부르기 전에 다시 받습니다 \(curl -fsSLO https:\/\/gw\.test\/stock_openapi_gw\.py\)/, 'fetch the client first');
});

test('the briefing section only reads, and leaves out what features says the broker lacks', () => {
  const briefing = subOf('브리핑 (예약 기능이 있는 에이전트)');
  assert.match(briefing, /한국 시간으로 확인받고[^\n]*관심 종목은 사용자에게 물어/, 'time zone and watchlist come from the user');
  assert.match(briefing, /조회만 합니다\. --confirm 을 붙인 명령\(매수, 매도, 취소, 정정, 예약주문\)은 절대 보내지 마세요/, 'reads only');
  assert.match(briefing, /index 001, index 101[^\n]*stock 종목코드, balance[^\n]*orders/, 'the usual lookups');
  assert.match(briefing, /지난 브리핑의 값이나 짐작한 값으로 채우지 마세요/, 'no stale or guessed values');
  assert.match(briefing, /features 가 true 인 것만[^\n]*false 면 브리핑에 넣지 말고, 물으면 없다고 말하세요/);
  assert.match(briefing, /브리핑에도 계좌번호를 적습니다/);
});

// ── 미국 종목 (2026-12-21): 증권사 이름 없이 me 의 usFeatures 로 묶어 쓴다 ──────────────

test('US stocks: the guide ties them to usFeatures, the ticker and the currency field, and no longer says domestic stocks only', () => {
  const us = subOf('미국 종목 (usFeatures)');
  for (const re of [
    /me 결과의 usFeatures/, /비어 있으면[^\n]*미국 종목을 받지 않습니다/, /400/, /stock NVDA/, /chart NVDA day/, /search NVDA/,
    /currency "USD"/, /currency 가 없으면 원/, /환율/, /usdTotals/, /한국 시간/, /미국 거래일/,
    /수량은 정수/, /소수 둘째 자리/, /넷째 자리/, /가격만 바꿉니다[^\n]*원래 주문 수량/, /index[^\n]*미국 지수/, /확인하지 않았습니다/,
  ]) assert.match(us, re, String(re));
  assert.ok(!text.includes('국내 주식만 됩니다'), 'no "domestic stocks only"');
  const cannot = sectionOf('안 되는 것');
  assert.match(cannot, /해외주식[^\n]*usFeatures/);
  assert.doesNotMatch(cannot, /국내 주식만/);
  const reference = sectionOf('3. 결과 해석');
  assert.match(reference, /GET \/api\/me\n[^\n]*"usFeatures"/);
  assert.match(reference, /GET \/api\/stocks\/\{종목코드\}\n/, 'the address no longer says six characters only');
  assert.match(reference, /미국 종목\(티커\)[^\n]*currency "USD"/);
});

test('the 2026-12-21 additions say what needs the client again (a dollar price with decimals) and what does not', () => {
  const [download, server] = sectionOf('최근 추가 (2026-12-21)').split('서버가 하는 일이라 stock_openapi_gw.py 를 다시 받지 않아도 되는 것');
  assert.ok(server, 'two lists');
  assert.match(download, /curl -fsSLO https:\/\/gw\.test\/stock_openapi_gw\.py/);
  assert.match(download, /소수[^\n]*종료 코드 2/);
  for (const re of [/usFeatures/, /stock, chart, orderbook, profile, search/, /balance/]) assert.match(server, re, String(re));
  assert.ok(text.indexOf('\n## 최근 추가 (2026-12-21)') < text.indexOf('\n## 최근 추가 (2026-12-15)'), 'newest first');
});
