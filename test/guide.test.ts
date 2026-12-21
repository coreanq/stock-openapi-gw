import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FEATURE_COMMANDS, guideText } from '../src/guide.ts';
import type { Feature, FeatureSupport } from '../src/brokers/features.ts';
import type { Broker } from '../src/brokers/types.ts';
import { loadConfig } from '../src/config.ts';
import { serverBrokers } from '../src/server-brokers.ts';
import type { User } from '../src/store.ts';
// 가이드는 하나다: 어느 증권사가 붙은 서버든 같은 글 (test/guide-generic.test.ts)
const text = guideText('https://gw.test');
const usage = text.split('## 2. 사용')[1].split('\n## ')[0];
const reference = text.split('## 3. 결과 해석')[1];
const rules = text.split('## AI 가 지킬 것')[1].split('\n## ')[0];
const guideTest = test;

guideTest('the usage section lists every added command', () => {
  for (const cmd of ['investors ', 'investors-total ', 'market-investors ', 'strength ', 'after-hours ', 'short ', 'credit ', 'rank ', 'themes ',
    'theme ', 'sectors ', 'sector ', 'sector-investors ', 'etf ', 'etf list', 'news ', 'news-detail ', 'probe ', 'history ', 'pnl ', 'pnl-today ',
    'journal ', 'reserved ', 'fills --date ', 'reserve-buy ', 'reserve-sell ', 'reserve-cancel ']) {
    assert.ok(usage.includes(`stock_openapi_gw.py ${cmd}`), `usage lists ${cmd.trim()}`);
  }
});

guideTest('the reference lists every added endpoint', () => {
  for (const p of ['/investors?', '/investors/total?', '/api/market/investors?', '/strength?', '/after-hours', '/short?', '/credit?',
    '/api/rankings/', '/api/themes?', '/api/themes/', '/api/sectors?', '/api/sectors/investors?', '/stocks?', '/api/etf/', '/api/etfs?',
    '/api/news?', '/api/news/', '/api/probe/realtime', '/api/history?', '/api/pnl?', '/api/pnl/today?', '/api/journal?', '/api/reservations',
    '/api/orders/filled?date=', 'POST /api/reservations/buy', 'POST /api/reservations/sell', 'POST /api/reservations/cancel']) {
    assert.ok(reference.includes(p), `reference mentions ${p}`);
  }
});

guideTest('the guide says how far back history goes is unconfirmed and that history may lag by settlement', () => {
  assert.match(usage, /얼마나 거슬러[^\n]*확인하지 않았/);
  assert.match(usage, /history[^\n]*D\+2/);
});

guideTest('reservations: the quantity rule covers them and accepted only means registered', () => {
  assert.match(rules, /예약 매수·매도[^\n]*수량[^\n]*반드시 물어/);
  assert.match(usage, /예약의 "accepted" 는 예약이 등록됐다는 뜻/);
  assert.match(usage, /reserved/);
});

guideTest('the order type rule: ask market or limit before the preview when the user did not say, and never fall back to market', () => {
  const rule = rules.split('\n- ').find((r) => r.includes('매매 방식'));
  assert.ok(rule, 'a rule about the order type');
  assert.match(rule, /매수·매도\(예약 매수·매도 포함\)에서 사용자가 매매 방식\(시장가인지 지정가인지\)을 말하지 않았으면 미리보기 전에 반드시 물어보세요/);
  assert.match(rule, /가격을 말했으면 지정가/, 'a stated price already answers it');
  assert.match(rule, /가격을 말하지 않았다고 시장가로 정하지 마세요/, 'no default to market');
  assert.match(rule, /가격을 빼고 보내면 시장가/, 'why: the command without a price is a market order');
  assert.match(rule, /지정가[^\n]*가격도 사용자에게 받고[^\n]*현재가로 짐작/, 'the limit price comes from the user');
  assert.ok(rules.indexOf('매매 방식') > rules.indexOf('수량을 추측하거나'), 'right after the quantity rule');
  assert.ok(rules.indexOf('매매 방식') < rules.indexOf('--confirm 으로 보낸 명령의 답을 받지 못했으면'));
});

test('agents with an older client are told to download it again, because it can show or forward the combined key', () => {
  const line = section('최근 추가 (2026-12-15)').split('\n').find((l) => /2026-12-16 보안 수정/.test(l));
  assert.ok(line, 'the guide names the security fix');
  for (const re of [/파일이 이미 있어도/, /다시 받으세요/, /통합 키[^\n]*오류 글/, /다른 주소/]) assert.match(line, re);
});

// ── 구성: 연결 방법 → 명령(용도별) → 안 되는 것 → 오류와 대처 → 최근 추가 ──────────────

const section = (heading: string) => {
  const i = text.indexOf(`\n## ${heading}`);
  assert.ok(i >= 0, `the guide has a "## ${heading}" section`);
  return text.slice(i + 1).split('\n## ')[0];
};

guideTest('the guide is ordered: connection, commands by purpose, what does not work, errors, recent additions', () => {
  const at = (h: string) => {
    const i = text.indexOf(`\n## ${h}`);
    assert.ok(i >= 0, `"## ${h}" exists`);
    return i;
  };
  const order = ['사람이 보고 있다면', 'AI 가 지킬 것', '1. 처음 준비', '2. 사용', '안 되는 것', '오류와 대처', '최근 추가 (2026-12-11)'].map(at);
  assert.deepEqual(order, [...order].sort((a, b) => a - b), 'sections come in this order');
  assert.ok(at('최근 추가 (2026-12-11)') > at('3. 결과 해석'), 'the recent additions are the last section');
});

guideTest('the commands are grouped by purpose, in this order, and each command sits in its group', () => {
  const groups = ['시세·종목', '수급·순위·테마·업종·ETF', '뉴스', '내 계좌·기록', '주문', '예약주문', '조건검색'];
  const idx = groups.map((g) => usage.indexOf(`\n### ${g}`));
  idx.forEach((i, n) => assert.ok(i >= 0, `group ${groups[n]} exists`));
  assert.deepEqual(idx, [...idx].sort((a, b) => a - b), 'groups are in the planned order');
  const body = (n: number) => usage.slice(idx[n], idx[n + 1] ?? usage.length);
  const expected: Array<[number, string[]]> = [
    [0, ['stock 005930', 'search ', 'profile ', 'chart 005930', 'orderbook ', 'index 001', 'after-hours ', 'strength ', 'short ', 'credit ']],
    [1, ['investors ', 'investors-total ', 'market-investors ', 'rank change', 'themes ', 'theme 319', 'sectors ', 'sector 013', 'sector-investors ', 'etf 069500', 'etf list']],
    [2, ['news [', 'news-detail ']],
    [3, ['balance', 'cash', 'history ', 'pnl ', 'pnl-today ', 'journal', 'orders', 'fills ', 'order-status ']],
    [4, ['available ', 'buy 005930 10 ', 'sell ', 'cancel ', 'modify ']],
    [5, ['reserved', 'reserve-buy ', 'reserve-sell ', 'reserve-cancel ']],
    [6, ['conditions', 'condition-search ']],
  ];
  for (const [n, cmds] of expected) for (const c of cmds) assert.ok(body(n).includes(`stock_openapi_gw.py ${c}`), `${groups[n]} lists ${c.trim()}`);
});

guideTest('the not-supported section names what cannot be done', () => {
  const s = section('안 되는 것');
  for (const re of [/실시간 알림/, /푸시|push/i, /기간 예약/, /조건부지정가/, /거래소 고르기/, /신용/, /대주/, /해외주식/, /선물옵션/, /증권사 API 직접 부르기/]) {
    assert.match(s, re, String(re));
  }
  assert.match(s, /증권사의 API 번호나 주소를 직접 부르지 말고 이 문서의 명령만/, 'no direct call of a broker API');
});

guideTest('the errors section says what to do for each kind of failure', () => {
  const s = section('오류와 대처');
  for (const re of [/400/, /401/, /403/, /409/, /422/, /500|unknown/, /종료 코드/, /다시 보내지|다시 주문하지/]) assert.match(s, re, String(re));
});

guideTest('the errors section names 422, 503, 500 for an unknown order, and the rule for an answer the relay did not write', () => {
  const s = section('오류와 대처');
  assert.match(s, /\n- 종료 코드 1, 422: 증권사가 거절했습니다[^\n]*"rejected"/, '422: the broker refused');
  assert.match(s, /\n- 503: 증권사가 답하지 않았습니다[^\n]*조회는[^\n]*다시/, '503: the broker did not answer, a lookup may be tried again');
  assert.match(s, /\n- "outcome": "unknown" \(HTTP 500, 또는 종료 코드 3\): 접수 여부를 모릅니다\. 절대 다시 보내지 마세요/, 'an unknown order is 500 and is never resent');
  const rule = s.split('\n- ').find((b) => b.startsWith('중계 서버가 쓰지 않은 응답'));
  assert.ok(rule, 'the errors section has the rule for an answer the relay did not write');
  for (const re of [/"cloudflare_error": true/, /502/, /504/, /520~527/, /HTML/, /Bad gateway/, /retryable/, /중계 서버의 답이 아닙니다/,
    /--confirm/, /buy, sell, cancel, modify, reserve-\*/, /접수 여부를 모릅니다/, /다시 보내지/, /사용자에게/, /조회/]) assert.match(rule!, re, String(re));
});

guideTest('the recent additions say an old client ends a lost confirmed order with exit code 1, so the script must be downloaded again', () => {
  const line = section('최근 추가 (2026-12-11)').split('\n').find((l) => /중계 서버가 쓰지 않은 응답/.test(l));
  assert.ok(line, 'the re-download list names the answer the relay did not write');
  for (const re of [/--confirm/, /종료 코드 3/, /다시 받기 전의 클라이언트는 종료 코드 1/, /거절로 읽지 말고/, /접수 여부를 모르는/]) assert.match(line!, re, String(re));
});

guideTest('the guide no longer says 502 or 504 come from the relay: only the rule for an answer it did not write names them', () => {
  const lines = text.split('\n').filter((l) => /\b50[24]\b/.test(l));
  assert.ok(lines.length > 0, 'the rule names 502 and 504');
  for (const l of lines) assert.match(l, /^- 중계 서버가 쓰지 않은 응답/, l);
});

guideTest('the recent additions section lists the new commands', () => {
  const s = section('최근 추가 (2026-12-11)');
  for (const cmd of ['investors', 'investors-total', 'market-investors', 'strength', 'after-hours', 'short', 'credit', 'rank', 'themes', 'theme', 'sectors',
    'sector', 'sector-investors', 'etf', 'news', 'news-detail', 'probe', 'history', 'pnl', 'pnl-today', 'journal', 'reserved', 'fills --date',
    'reserve-buy', 'reserve-sell', 'reserve-cancel']) {
    assert.ok(s.includes(cmd), `recent additions lists ${cmd}`);
  }
});

guideTest('review rulings reach the guide: reserved is today\'s registrations, reservation timing, who may look, pnl --code', () => {
  assert.match(usage, /reserved \[주문일\][^\n]*오늘 등록한 예약/);
  assert.match(reference, /GET \/api\/reservations [^\n]*오늘 등록한 예약/);
  assert.match(usage, /07:30 전에 넣으면 그날 아침/);
  assert.doesNotMatch(text, /다음 거래일 장 시작 전\(KRX 08:20\)/, 'the old fixed 08:20 wording is gone');
  const reservations = usage.split('\n### 예약주문')[1].split('\n### ')[0];
  assert.match(reservations, /권한 balance, buy, sell 중 하나[^\n]*reserved|reserved[^\n]*권한 balance, buy, sell 중 하나/, 'reserved is open to balance, buy or sell');
  const account = usage.split('\n### 내 계좌·기록')[1].split('\n### ')[0];
  assert.doesNotMatch(account, /reserved/, 'reserved is no longer listed under the balance-only group');
  assert.match(usage, /pnl[^\n]*--code[^\n]*그 종목만[^\n]*(totals|합계)[^\n]*(빠|없|null)/, 'pnl --code drops the account-wide totals');
  assert.doesNotMatch(reference, /ka10072/, 'ka10072 is no longer used');
  assert.match(reference, /sellAmount[^\n]*(크기|양수)/, 'sell fields are magnitudes');
});

guideTest('the guide says how to cancel a reservation registered on an earlier day: reserved --registered', () => {
  const reservations = usage.split('\n### 예약주문')[1].split('\n### ')[0];
  assert.match(reservations, /reserved --registered/);
  assert.match(reservations, /reserve-cancel[\s\S]*--registered[\s\S]*이전[^\n]*등록/, '--registered is for earlier registrations, next to reserve-cancel');
  assert.match(reservations, /등록일을 모르면[^\n]*하루씩/, 'try earlier days one at a time');
  assert.match(reservations, /reserved 주문일[^\n]*registeredDate[^\n]*취소[^\n]*(못|없)/, 'rows by order date cannot be used to cancel');
  assert.match(reference, /GET \/api\/reservations\?registered=YYYYMMDD/);
  assert.match(reservations, /lookupError[^\n]*(직접 확인|사용자)/, 'a failed preview lookup means the user must confirm number and date');
});

guideTest('the guide explains the condition-search changes field in the 조건검색 group, the result reference and the recent additions', () => {
  const group = usage.split('\n### 조건검색')[1].split('\n### ')[0];
  assert.match(group, /changes[^\n]*마지막으로 같은 조건을 검색한 때와 비교/);
  assert.match(group, /서버가 다시 시작되면 null/);
  assert.match(group, /실시간 알림이 아니라 물어볼 때 비교/);
  assert.match(reference, /POST \/api\/conditions\/\{seq\}\/search[^\n]*"changes"/);
  assert.match(section('최근 추가 (2026-12-11)'), /changes/);
});

guideTest('the guide says truncated results are not compared and where the reason is', () => {
  const group = usage.split('\n### 조건검색')[1].split('\n### ')[0];
  assert.match(group, /truncated[^\n]*비교하지 않[^\n]*changesNote/);
  assert.match(reference, /changes:[^\n]*changesNote/);
});

guideTest('the guide explains waiting for the fill: --wait, fill.source, rejected, never resent, a wait inside one request', () => {
  const orders = usage.split('\n### 주문')[1].split('\n### ')[0];
  assert.match(orders, /--confirm[^\n]*--wait/, 'the order lines show --wait');
  assert.match(orders, /--wait[^\n]*기본 20/, 'the default is 20 seconds');
  assert.match(orders, /--wait 0[^\n]*예전/, '--wait 0 keeps the old quick check');
  assert.match(orders, /source[^\n]*"realtime"/);
  assert.match(orders, /source[^\n]*"poll"|"poll"[^\n]*조회/);
  assert.match(orders, /"rejected"[^\n]*reason/);
  assert.match(orders, /기다리는 동안[^\n]*다시 보내지 않/, 'waiting never resends the order');
  assert.match(orders, /요청 하나[^\n]*(알림|push)[^\n]*아닙니다/, 'a wait inside one request, not a push');
  assert.match(orders, /"partial"[^\n]*"open"[^\n]*order-status|"open"[^\n]*"partial"[^\n]*order-status/, 'on partial/open offer order-status later');
  assert.doesNotMatch(orders, /몇 초 동안 체결 여부/, 'the old "a few seconds" wording is gone');
  assert.match(reference, /"waitSec"/);
  assert.match(reference, /"fill": \{[^\n]*source/);
  assert.match(section('최근 추가 (2026-12-11)'), /--wait/);
  assert.match(section('안 되는 것'), /실시간 알림\(push\)/, 'push notifications are still not available');
});

// ── 메일 링크, 403 이유, notice, 실시간 접속, 문서 ──────────────────────

const repoFile = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

guideTest('the agent asks "메일로 받은 링크가 있나요?" before it opens the secure input for the combined key', () => {
  const question = '메일로 받은 링크가 있나요?';
  assert.ok(rules.includes(question), 'the rules carry the question');
  const first = rules.split('\n- ')[1];
  assert.ok(first.indexOf(question) >= 0 && first.indexOf(question) < first.indexOf('보안 저장소 입력 화면을 띄워'), 'asked before opening the input (first rule)');
  const step5 = text.split('### 5단계')[1].split('\n### ')[0];
  assert.ok(step5.indexOf(question) >= 0 && step5.indexOf(question) < step5.indexOf('보안 저장소 입력 화면'), 'asked before opening the input (step 5)');
  assert.match(first, /없으면[^\n]*\/apply/, 'no link: point the user to /apply');
  assert.match(first, /\/recover/, 'lost key or link: /recover');
});

guideTest('the agent never fills /apply, never opens or posts mail links, never asks for a pasted link; the user opens them', () => {
  assert.match(rules, /\/apply[^\n]*(채우|제출)[^\n]*(마세요|않)/, 'never fills the application form');
  assert.match(rules, /\/recover[^\n]*(메일 주소|이메일)[^\n]*(직접|본인)/, 'the user types the email on /recover themselves');
  const link = rules.split('\n- ').find((r) => r.includes('/invite/') && r.includes('/l/'));
  assert.ok(link, 'one rule names both /l/ and the old /invite/ links');
  assert.match(link, /열지/);
  assert.match(link, /POST/);
  assert.match(link, /붙여[^\n]*(달라|넣으라)/, 'does not ask the user to paste the link');
  assert.match(link, /브라우저[^\n]*직접|직접[^\n]*브라우저/, 'the user opens it in their own browser');
  assert.match(text.split('## 사람이 보고 있다면')[1].split('\n## ')[0], /\/apply/, 'the human section tells where to apply');
});

guideTest('the errors section gives the 403 reasons (permission, consent needed, suspended, key taken) and the notice field', () => {
  const s = section('오류와 대처');
  const e403 = s.split('\n- ').filter((l) => /^403/.test(l)).join('\n');
  assert.match(e403, /동의[^\n]*(메일로 받은|동의 링크)[^\n]*동의/, 'consent: agree from the mailed link');
  assert.match(e403, /정지[^\n]*운영자/, 'suspended: contact the operator');
  assert.match(e403, /권한/, 'the permission 403 is still explained');
  assert.match(e403, /"이미 다른 사용자에게 등록되어 있습니다"[^\n]*다른 키로 다시 해 보지 말고[^\n]*운영자에게 문의/, 'key taken: no retry with other keys, contact the operator');
  assert.ok(s.split('\n- ').filter((l) => /^503/.test(l)).every((l) => /^503: 증권사가 답하지 않았습니다/.test(l)), 'the relay answers 503 only when the broker did not answer');
  assert.doesNotMatch(text, /겹쳐|키 다시 넣기/, 'no stopped-for-overlap rule or re-key link anywhere in the guide');
  assert.match(s, /notice[^\n]*그대로/, 'the notice text is told as it is');
  assert.match(reference, /notice/, 'the reference documents the notice field');
});

guideTest('the order section says some brokers allow one realtime connection per key, and what that means for waiting', () => {
  const orders = usage.split('\n### 주문')[1].split('\n### ')[0];
  assert.match(orders, /키 하나에 실시간 접속 하나만 허용하는 증권사가 있습니다\. 같은 키로 다른 프로그램이 실시간 접속 중이면 체결을 기다리는 동안 그 접속이 끊기고, 반대로 그 프로그램이 접속하면 이쪽은 조회로 확인합니다\./);
});

guideTest('the recent additions do not tell users to re-download stock_openapi_gw.py for something the server does (condition changes)', () => {
  const s = section('최근 추가 (2026-12-11)');
  for (const line of s.split('\n')) {
    assert.ok(!(/changes/.test(line) && /다시 받/.test(line)), `changes is not a re-download item: ${line}`);
  }
  assert.match(s, /changes[^\n]*서버/, 'says changes comes from the server');
  assert.match(s, /다시 받[^\n]*(notice|403|503)|(notice|403|503)[^\n]*다시 받/, 'the client printing notice and 403/503 messages is a real re-download item');
});

test('README lists the new env vars with a meaning, and points to the operator steps in docs/deploy.md', () => {
  const readme = repoFile('README.md');
  for (const name of ['EMAIL_ACCOUNT_ID', 'EMAIL_API_TOKEN', 'EMAIL_FROM', 'TURNSTILE_SITE_KEY', 'TURNSTILE_SECRET_KEY', 'OPERATOR_CONTACT',
    'MAIL_DAILY_CONFIRM', 'MAIL_DAILY_RECOVER', 'MAIL_DAILY_ADMIN', 'MAIL_MONTHLY']) {
    assert.match(readme, new RegExp(`\\| \`${name}\`[^\\n]*\\|[^\\n]+\\|`), `README table row for ${name}`);
  }
  for (const [name, d] of [['MAIL_DAILY_CONFIRM', '50'], ['MAIL_DAILY_RECOVER', '20'], ['MAIL_DAILY_ADMIN', '30'], ['MAIL_MONTHLY', '2700']]) {
    assert.match(readme, new RegExp(`\\| \`${name}\`[^\\n]*기본 ${d}`), `${name} shows its default ${d}`);
  }
  assert.match(readme, /\/apply/);
  assert.match(readme, /docs\/deploy\.md[^\n]*(신청|운영자 설정|공개 신청)|(신청|운영자 설정|공개 신청)[^\n]*docs\/deploy\.md/);
});

test('docs/deploy.md: backup first, the operator steps in order, a live-check list, secrets only in pm2 config', () => {
  const deploy = repoFile('docs/deploy.md');
  assert.match(deploy, /백업[^\n]*data\/users\.json|data\/users\.json[^\n]*백업/);
  const order = ['SPF', 'EMAIL_ACCOUNT_ID', 'TURNSTILE_SITE_KEY', 'OPERATOR_CONTACT', 'Email Routing', '/admin', '신청 받기 켜기']
    .map((k) => {
      const i = deploy.indexOf(k, deploy.indexOf('공개 신청 열기'));
      assert.ok(i >= 0, `operator steps mention ${k}`);
      return i;
    });
  assert.deepEqual(order, [...order].sort((a, b) => a - b), 'operator steps come in this order');
  assert.match(deploy, /DKIM/);
  assert.match(deploy, /Email Sending/);
  assert.match(deploy, /실제 브라우저|브라우저로[^\n]*\/apply/);
  assert.match(deploy, /Turnstile[^\n]*(CSP|위젯)/);
  assert.match(deploy, /src\/notice\.ts/);
  assert.match(deploy, /본인[^\n]*(메일|주소)[^\n]*(시험|테스트)|시험 신청|테스트 신청/);
  assert.match(deploy, /pm2[^\n]*(비밀|값)[^\n]*(저장소|채팅)|(저장소|채팅)[^\n]*pm2/, 'secrets only in the pm2 config, not the repo or chat');
});

test('docs/deploy.md: the first deploy, then the users.json wipe, then the operator re-created; the key dispute steps; the update steps in order', () => {
  const deploy = repoFile('docs/deploy.md');
  const s7 = deploy.split('## 7.')[1].split('\n## ')[0];
  assert.match(s7, /처음 배포한 직후 `data\/users\.json` 을 지우고/, 'delete users.json right after the first deploy');
  assert.match(s7, /예전 사용자는 옮기지 않습니다/);
  const deployAt = s7.indexOf('bash ~/cloudshell-deploy.sh');
  const wipe = "bash ~/kiwoom_vm.sh '. ~/.nvm/nvm.sh; pm2 stop kiwoom-gw && rm -f ~/kiwoom-gw/data/users.json && pm2 restart kiwoom-gw'";
  const wipeAt = s7.indexOf(wipe);
  const recreateAt = s7.search(/사용자 추가 → 초대 링크 만들기 → [^\n]*키움 키를 넣고 고지에 동의 → [^\n]*통합 키를 AI 에이전트/);
  assert.ok(deployAt >= 0 && wipeAt >= 0 && recreateAt >= 0, 'deploy, wipe and re-create are all there');
  assert.ok(deployAt < wipeAt && wipeAt < recreateAt, 'deploy first (users.json still there), then stop-delete-restart in one command, then re-create the operator');
  assert.match(s7, /\*\*데이터를 반드시 백업\*\*/, 'the backup is required');
  assert.match(s7, /새 빌드는 처음 읽을 때 파일을 새 모양으로 바꿔 씁니다/, 'the new build rewrites the old file on first load');
  assert.match(s7, /되돌아가면 1번의 백업으로 `data\/users\.json` 을 되돌립니다/, 'after a rollback, restore users.json from the step-1 backup');
  assert.doesNotMatch(s7, /되돌릴 것이 없습니다/);
  assert.match(s7, /같은 키를 묶은 사용자들은[^\n]*그대로 쓰게 됩니다[^\n]*처음 묶을 때만/, 'not wiping keeps old shared keys working');
  assert.match(s7, /메모리의 사용자를 파일에 다시 써 넣지 못하게 먼저 멈춥니다/, 'why it stops before deleting');
  assert.doesNotMatch(s7, /pm2 reload/, 'does not rely on reload starting a stopped app');
  const dispute = deploy.split('## 키 다툼')[1].split('\n## ')[0];
  assert.match(dispute, /403/);
  assert.match(dispute, /아무도 멈추지 않습니다/);
  assert.match(dispute, /\*\*삭제\*\*하거나 \*\*정지한 뒤 키 묶음 해제\*\*/, 'delete, or suspend then unpin');
  assert.match(dispute, /\*\*키 묶음 해제만 하면\*\*[^\n]*다시 묶습니다/, 'unpin alone lets them re-bind');

  const update = deploy.split('## 업데이트')[1].split('\n## ')[0];
  const steps = [...update.matchAll(/^(\d)\. (.*)$/gm)].map((m) => m[2]);
  assert.match(steps[0], /백업/, 'the backup comes first');
  const at = (re: RegExp) => steps.findIndex((s) => re.test(s));
  assert.ok(at(/pack\.sh/) < at(/ecosystem\.config\.cjs/) && at(/ecosystem\.config\.cjs/) < at(/cloudshell-deploy/), steps.join(' | '));
  assert.doesNotMatch(update, /\d번 전에/, 'no step says to do it before an earlier-numbered one');
});

test('the example pm2 config has the new settings as empty placeholders with Korean comments', () => {
  const example = repoFile('deploy/ecosystem.config.cjs.example');
  for (const name of ['EMAIL_ACCOUNT_ID', 'EMAIL_API_TOKEN', 'EMAIL_FROM', 'TURNSTILE_SITE_KEY', 'TURNSTILE_SECRET_KEY', 'OPERATOR_CONTACT']) {
    assert.match(example, new RegExp(`${name}: '',\\s*//[^\\n]*[가-힣]`), `${name} is an empty placeholder with a comment`);
  }
});

test('a fresh install: the example config passes check_config once make_config has filled it in', () => {
  // vm-install.sh 의 make_config 가 하는 sed 치환을 그대로 읽어 같은 순서로 적용한다 (스크립트와 어긋나지 않게)
  const script = repoFile('deploy/vm-install.sh');
  const makeConfig = script.split('make_config() {')[1].split('\n}')[0];
  const subs = [...makeConfig.matchAll(/-e "s#(.+?)#(.*?)#"/g)];
  assert.equal(subs.length, 5, 'make_config replaces five values');
  const env: Record<string, string> = { PUBLIC_ORIGIN: 'https://gw.test', SERVER_IP: '192.0.2.10' };
  let config = repoFile('deploy/ecosystem.config.cjs.example');
  for (const [, pattern, replacement] of subs) {
    const value = replacement.replace(/\$(\w+)/g, (_, name: string) => env[name]);
    // sed 는 줄마다 첫 일치 하나: '.*' 는 그 줄 안에서만 늘어난다 (JS 의 . 도 줄바꿈을 넘지 않는다)
    config = config.replace(new RegExp(pattern, 'g'), () => value);
  }
  assert.ok(config.includes("PUBLIC_ORIGIN: 'https://gw.test'"), 'the substitutions applied');
  // check_config 는 설정 파일에 '<' 가 하나라도 있으면 설치를 멈춘다
  const left = config.split('\n').filter((line) => line.includes('<'));
  assert.deepEqual(left, [], 'no "<" left for check_config to stop on');
});

test('the docs carry placeholders only: no real address, domain or IP', () => {
  for (const f of ['README.md', 'docs/deploy.md', 'deploy/ecosystem.config.cjs.example']) {
    const body = repoFile(f);
    assert.doesNotMatch(body, /[\w.+-]+@(?!<)[\w-]+\.[A-Za-z]{2,}/, `${f} has no real email address`);
    assert.doesNotMatch(body, /\b(?!127\.0\.0\.1\b)\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/, `${f} has no IP address`);
  }
  assert.match(repoFile('docs/deploy.md'), /support@<도메인>/);
});

guideTest('step 6 warns that swapping the two key fields makes the broker refuse, and the link stays usable', () => {
  const step6 = text.split('### 6단계.')[1].split('\n### ')[0];
  assert.ok(step6.includes('두 칸을 서로 바꿔 넣지 않았는지'), 'names the swap');
  assert.ok(step6.includes('이 키를 확인하지 못했다는 문장'), 'says what the page shows');
  assert.ok(step6.includes('링크는 그대로 남아'), 'the link can be used again');
});

guideTest('step 1 is the application: the user applies at /apply, confirms the mail, waits for approval and prepares the broker key meanwhile', () => {
  const setup = text.split('## 1. 처음 준비')[1].split('\n## ')[0];
  const first = setup.indexOf('### 1단계.');
  assert.ok(first >= 0 && first < setup.indexOf('### 2~4단계.'), 'step 1 comes first');
  const step1 = setup.split('### 1단계.')[1].split('\n### ')[0];
  assert.ok(step1.startsWith(' 사용 신청'), 'step 1 is the application');
  assert.ok(step1.includes('https://gw.test/apply'), 'names /apply');
  assert.match(step1, /채우거나 제출하지/, 'the AI does not fill the form');
  assert.match(step1, /확인 메일/, 'the confirmation mail');
  assert.match(step1, /승인/, 'the operator approves');
  assert.match(step1, /기다리는 동안[^\n]*2~4단계/, 'prepare the broker key while waiting');
  assert.ok(step1.includes('지금은 신청을 받지 않습니다'), 'what a closed /apply looks like');
  assert.ok(setup.includes('### 2~4단계. 증권사 계좌, 키, 서버 IP 준비 (사용자가 직접)'), 'the account, key and server IP are steps 2 to 4');
  assert.ok(setup.includes('신청서에서 고른 모드'), 'the key matches the mode chosen on the form');
  assert.ok(!/5단계의 초대 화면|2단계의 키|3단계의 IP|5단계를 다시|5단계부터/.test(setup), 'no stale step references');
});

// ── 쓸 수 있는 AI 에이전트 (2026-12-13) ─────────────────────

guideTest('the guide lists the agents to use: Muse and Grok Bot, any other agent that meets the same bar, and Pickle as not recommended', () => {
  const s = text.split('## 쓸 수 있는 AI 에이전트')[1].split('\n## ')[0];
  assert.match(s, /채팅이 아닌 가려진 입력 화면/, 'bar 1: a masked input outside the chat');
  assert.match(s, /AI 모델에게 보여 주지 않/, 'bar 2: the model never sees the value');
  assert.match(s, /환경 변수 STOCK_OPENAPI_GW_CREDENTIAL 로 넘길 수/, 'bar 3: the value reaches stock_openapi_gw.py as the env var');
  const item = (name: string) => s.split('\n- ').find((l) => l.startsWith(name)) ?? '';
  assert.match(item('Muse'), /stock-openapi-gw/);
  assert.match(item('Muse'), /gw\.test 전용/);
  assert.match(item('Grok Bot'), /secure secret card/);
  assert.match(item('Grok Bot'), /STOCK_OPENAPI_GW_CREDENTIAL/);
  assert.match(item('Grok Bot'), /모든 Bot/, 'warns that every Bot on the account shares the secret');
  assert.match(item('Grok Bot'), /제3자 문서[^\n]*xAI 문서에는[^\n]*나와 있지 않/, 'the env var export is marked as unconfirmed');
  assert.match(item('Grok Bot'), /새 대화/, 'a chat started before saving may not see the secret');
  assert.match(item('피클'), /도움말에 나와 있지 않습니다/, 'absence is stated as what the help pages show');
  assert.match(item('그 밖의'), /같은 방식으로 쓸 수 있습니다/);
  assert.match(item('피클'), /권장하지 않습니다/);
  assert.match(item('피클'), /2026-12-13 공개 도움말 기준/, 'dated, not a permanent fact');
  assert.match(item('피클'), /채팅에 키를 넣어야/);
  assert.ok(text.indexOf('## 쓸 수 있는 AI 에이전트') < text.indexOf('## AI 가 지킬 것'), 'before the rules');
});

guideTest('an agent without a secure input stops instead of taking the key in chat, and never prints the credential', () => {
  const stop = rules.split('\n- ').find((r) => r.includes('보안 저장소 입력 화면이 없'));
  assert.ok(stop, 'a rule for agents without a secure input');
  assert.match(stop, /진행하지 마세요/);
  assert.match(stop, /채팅으로 받지 마세요/);
  assert.match(rules, /STOCK_OPENAPI_GW_CREDENTIAL[^\n]*출력하지 마세요[^\n]*echo/, 'never print the env var');
  const s7 = text.split('### 7단계')[1].split('\n### ')[0];
  assert.match(s7, /저장한 직후[^\n]*종료 코드 2[^\n]*\n[^\n]*다시 띄우지 말고[^\n]*새 대화/, 'right after saving, exit 2 means a new chat, not the input again (the link is spent)');
});

guideTest('the title, the human section and the setup steps speak of the AI agent, not only Muse', () => {
  assert.match(text.split('\n')[0], /AI 에이전트/);
  const human = text.split('## 사람이 보고 있다면')[1].split('\n## ')[0];
  assert.match(human, /Muse, Grok Bot/);
  assert.doesNotMatch(text.split('## 1. 처음 준비')[1].split('\n## ')[0], /Muse 에게|Muse 채팅|Muse 로 쓸|Muse 에 열려/);
});

test('README: personal use only, said in a warning box before the feature list, and the public server takes no applications', () => {
  const readme = repoFile('README.md');
  const top = readme.split('\n## 이런 걸 합니다')[0];
  assert.match(top, /> \[!WARNING\]\n> ### 개인 용도로만 쓰세요\n> \*\*본인 계좌를 본인이 쓰는 용도로만/);
  assert.match(top, /다른 사람에게[^\n]*증권사 API 이용 정책[^\n]*제 3자에게 배포하는 행위는 엄격히 금지/);
  const quick = readme.split('\n## 바로 써 보기')[1].split('\n## ')[0];
  assert.match(quick, /작성자가 개인 용도로 쓰는 중계 서버라 공개 신청을 받지 않습니다/);
  assert.match(quick, /자기 중계 서버를 운영하고[^\n]*자기 서버 주소로 바꿔/);
  assert.doesNotMatch(quick, /신청한 뒤 운영자가 승인하면 씁니다/);
});

test('README: Muse and Grok Bot both work, any agent with a secure store may be used, Pickle is not recommended', () => {
  const readme = repoFile('README.md');
  assert.match(readme.split('\n')[0], /Muse[^\n]*Grok Bot/);
  const s = readme.split('### 쓸 수 있는 AI 에이전트')[1].split('\n### ')[0];
  assert.match(s, /Muse/);
  assert.match(s, /Grok Bot/);
  assert.match(s, /STOCK_OPENAPI_GW_CREDENTIAL/);
  assert.match(s, /피클[^\n]*권장하지 않습니다/);
  assert.match(readme, /키움증권[^\n]*Meta[^\n]*xAI[^\n]*관계가 없는/);
});

test('README says the app key fingerprint (SHA-256) is stored, not that nothing is stored', () => {
  const readme = repoFile('README.md');
  assert.match(readme, /앱 키의 지문\(SHA-256 해시\)/);
  assert.ok(!readme.includes('중계 서버는 키를 저장하지 않습니다.'));
  assert.ok(!readme.includes('중계 서버는 키움 키를 저장하지 않습니다.'));
});

// ── README·배포 문서: 키움증권과 토스증권 (2026-12-15) ─────────────────────

/** 서버가 등록하는 증권사 (src/server.ts 와 같은 함수, 기본 설정: 키움·토스) */
const registeredBrokers = () =>
  Object.values(serverBrokers(loadConfig({ PUBLIC_ORIGIN: 'https://gw.test', SERVER_IP: '192.0.2.10' }))).filter((b): b is Broker<any> => b !== undefined);
/** "## 제목" 또는 "### 제목" 절 (같은 깊이나 더 얕은 다음 제목 앞까지) */
const docSection = (body: string, heading: string) => {
  const depth = heading.match(/^#+/)![0].length;
  const i = body.indexOf(`\n${heading}`);
  assert.ok(i >= 0, `has "${heading}"`);
  const rest = body.slice(i + 1 + heading.length);
  const next = rest.search(new RegExp(`\\n#{1,${depth}} `));
  return next < 0 ? rest : rest.slice(0, next);
};

test('README: the title, the intro and the English line cover both brokers; the screenshots are captioned as Kiwoom examples', () => {
  const readme = repoFile('README.md');
  const intro = readme.split('\n## ')[0];
  assert.match(readme.split('\n')[0], /키움증권[^\n]*토스증권/);
  assert.match(intro, /키움증권이나 토스증권 계좌/);
  assert.match(intro, /Kiwoom Securities[^\n]*Toss Securities/);
  const alt = (img: string) => intro.match(new RegExp(`!\\[([^\\]]*)\\]\\(docs/img/${img}\\)`))?.[1] ?? '';
  assert.match(alt('readme-intro.png'), /키움증권 모의투자 예시/, 'the order chat is a Kiwoom mock-trading example');
  assert.match(alt('readme-briefing.png'), /키움증권/, 'the briefing is a Kiwoom example');
  assert.match(alt('readme-briefing.png'), /오른·내린 종목 수와 수급은 키움증권에서만/, 'what Toss does not give is said');
});

test('README "이런 걸 합니다" and 책임 고지: one broker per person, Toss has no mock trading, both brokers in the disclaimer', () => {
  const readme = repoFile('README.md');
  const what = docSection(readme, '## 이런 걸 합니다');
  assert.match(what, /토스증권에는 모의투자가 없어 모든 주문이 실제 주문/);
  assert.match(what, /증권사는 사람마다 하나/);
  assert.match(what, /다른 메일 주소로 따로 신청/);
  assert.doesNotMatch(what, /- \*\*모의투자로 먼저\.\*\*/, 'mock-first is no longer promised for every user');
  const disclaimer = docSection(readme, '## 책임 고지');
  assert.match(disclaimer, /키움증권, 토스증권, Meta, xAI 와 관계가 없는/);
  assert.match(disclaimer, /토스증권 Open API/);
  assert.match(disclaimer, /증권사 API 변경/);
  assert.doesNotMatch(disclaimer, /키움 API 변경/);
  assert.match(disclaimer, /토스증권에는 모의투자가 없어 첫 주문부터 실제 주문/);
});

test('README: the agent is asked to connect "증권사", not "키움"; the combined key holds either broker\'s key', () => {
  const readme = repoFile('README.md');
  assert.ok(readme.includes('stock-openapi-gw 커넥터로 증권사 연결을 도와줘'), 'the sentence the guide tells people to say');
  assert.ok(!readme.includes('커넥터로 키움 연결을 도와줘'));
  const agents = readme.split('### 쓸 수 있는 AI 에이전트')[1].split('\n### ')[0];
  assert.match(agents, /키움증권은 앱 키와 시크릿 키, 토스증권은 client_id 와 client_secret/);
});

test('README "처음 한 번: 연결하기": the broker is picked on the form (no question from the agent), then the application, then a preparation block per broker', () => {
  const readme = repoFile('README.md');
  const s = docSection(readme, '### 처음 한 번: 연결하기');
  assert.ok(!s.includes('어느 증권사를 연결할까요'), 'the guide no longer has the agent ask which broker');
  const ask = s.indexOf('증권사는 신청서에서 직접 고릅니다. 에이전트는 어느 증권사인지 묻지 않습니다');
  const apply = s.indexOf('/apply');
  const kiwoomAt = s.indexOf('\n#### 키움증권 준비');
  const tossAt = s.indexOf('\n#### 토스증권 준비');
  assert.ok(ask >= 0 && apply >= 0 && kiwoomAt >= 0 && tossAt >= 0, 'question, application and both blocks are there');
  assert.ok(ask < apply && apply < kiwoomAt && kiwoomAt < tossAt, 'where the broker is picked comes first, then the application, then the two blocks');
  assert.match(s, /저장해 둔 에이전트는 신청 없이 저장된 통합 키로 연결을 확인/, 'a stored key goes straight to the check');
  assert.doesNotMatch(s, /통합 키로 증권사를 확인|이름, 증권사, 계좌번호|같은 증권사를 고릅니다/, 'me does not name the broker, so the agent neither checks nor shows it');
  assert.match(s, /토스증권은 운영자가 토스 신청을 열었을 때만 신청서에서 고를 수 있/);
  assert.match(s, /내 이름과 계좌번호를 보여 주면 연결 끝/, 'the agent shows the name and the account at the end');
  const kiwoom = docSection(s, '#### 키움증권 준비');
  for (const re of [/키움 포털/, /REST API/, /앱 키/, /시크릿 키/, /허용 IP/, /중계 서버 IP/, /모의투자/, /영웅문S#/]) assert.match(kiwoom, re, `Kiwoom: ${re}`);
  const toss = docSection(s, '#### 토스증권 준비');
  for (const re of [/WTS/, /설정 > Open API/, /client_id/, /client_secret/, /허용 IP 관리/, /중계 서버 IP/, /투자자지시 거래소가 통합\(SOR\)/,
    /모의투자가 없어[^\n]*모두 실제 주문/, /키 하나에 하나만 살아 있습니다/, /다른 프로그램/, /종합매매 계좌가 여러 개면[^\n]*고릅니다/]) assert.match(toss, re, `Toss: ${re}`);
});

test('README "그다음부터": the example is labelled Kiwoom mock trading, names the broker, and says every Toss preview is a real order', () => {
  const readme = repoFile('README.md');
  const s = docSection(readme, '### 그다음부터: 말로 조회하고 주문하기');
  assert.match(s, /\[키움증권 · 모의투자\] 계좌/);
  assert.match(s, /키움증권 모의투자 예시/);
  assert.match(s, /토스증권 주문 미리보기를 보여 줄 때마다 실제 주문/);
});

test('README "할 수 있는 말": every row names its command, and the marks per broker read back equal each registered broker\'s features', () => {
  const readme = repoFile('README.md');
  const lines = docSection(readme, '### 할 수 있는 말').split('\n');
  const start = lines.findIndex((l) => l.startsWith('|'));
  const cells = (l: string) => l.split('|').slice(1, -1).map((c) => c.trim());
  const header = cells(lines[start]);
  const brokers = registeredBrokers();
  assert.deepEqual(header.slice(-brokers.length), brokers.map((b) => b.name), 'one column per registered broker, at the end');
  const commandCol = header.indexOf('명령');
  assert.ok(commandCol >= 0, 'a command column');
  const featureOf = new Map<string, Feature>((Object.entries(FEATURE_COMMANDS) as [Feature, readonly string[]][]).flatMap(([f, cmds]) => cmds.map((c) => [c, f] as [string, Feature])));
  const rows = lines.slice(start + 2).filter((l) => l.startsWith('|')).map(cells);
  assert.ok(rows.length >= 15, 'every row is read');
  const covered = new Set<Feature>();
  for (const row of rows) {
    assert.equal(row.length, header.length, row.join(' | '));
    const commands = [...row[commandCol].matchAll(/`([^`]+)`/g)].map((m) => m[1]);
    assert.ok(commands.length > 0, `${row[0]}: names a command`);
    const marks = row.slice(-brokers.length);
    if (commands.join() === 'me') {
      assert.deepEqual(marks, brokers.map(() => '됨'), `${row[0]}: me works on every broker`);
      continue;
    }
    const features = [...new Set(commands.map((c) => featureOf.get(c)))];
    assert.equal(features.length, 1, `${row[0]}: its commands belong to one feature`);
    const f = features[0];
    assert.ok(f !== undefined, `${row[0]}: ${commands.join(', ')} is a command of a feature`);
    covered.add(f);
    // 값 목록 기능: 이 서버의 증권사 값을 모두 받으면 "됨", 아니면 받는 값을 `값` 으로 적는다
    const union = new Set(brokers.flatMap((b) => (Array.isArray(b.features[f]) ? b.features[f] as readonly string[] : [])));
    brokers.forEach((b, i) => {
      const mark = marks[i];
      const support: FeatureSupport = b.features[f];
      const where = `${row[0]} / ${b.name}: "${mark}"`;
      if (support === false) {
        assert.equal(mark, '안 됨', where);
      } else if (support === true || support.length === union.size) {
        assert.match(mark, /^됨( \(.+\))?$/, where);
      } else {
        const values = [...mark.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
        assert.doesNotMatch(mark, /^(안 )?됨/, where);
        assert.deepEqual([...values].sort(), [...support].sort(), where);
      }
    });
  }
  // 표에 줄이 없는 기능은 표 아래 한 줄에 "키움증권에서만 됩니다" 로 묶었다: 정말 키움증권만 되는지
  const rest = (Object.keys(FEATURE_COMMANDS) as Feature[]).filter((f) => !covered.has(f));
  assert.ok(rest.length > 0, 'some features have no row');
  for (const f of rest) {
    for (const b of brokers) assert.equal(b.features[f] !== false, b.id === 'kiwoom', `${f} without a row: on for ${b.name}?`);
  }
  const prose = lines.slice(start).find((l) => !l.startsWith('|') && l.includes('키움증권에서만 됩니다')) ?? '';
  assert.match(prose, /체결강도, 시간외단일가, 공매도, 신용융자, 기간 합계·장중·업종별 투자자 수급, 실시간 접속 확인/);
  assert.equal(rest.length, 8, `the line names the 8 features without a row: ${rest.join(', ')}`);
});

test('README: what the relay stores per broker, the Toss token rule, real orders only, and the Kiwoom-only addresses', () => {
  const readme = repoFile('README.md');
  const safety = docSection(readme, '## 안전장치');
  assert.match(safety, /키움증권은 앱 키의 지문\(SHA-256 해시\), 토스증권은 client_id 의 지문/);
  assert.match(safety, /시크릿 키와 client_secret 은 지문에 들어가지 않아/);
  assert.match(safety, /사용자마다 저장하는 것은[^\n]*증권사[^\n]*모드[^\n]*권한[^\n]*접속 토큰의 해시[^\n]*키 지문[^\n]*고지 동의 기록/);
  assert.match(safety, /토스증권은 키 하나에 접근 토큰 하나만 살아 있습니다/);
  assert.match(safety, /한 번 다시 받아 같은 요청을 한 번만 다시 보냅니다/);
  assert.match(safety, /토스증권 주문은 모두 실제 주문입니다/);
  assert.match(safety, /<접속 토큰>\.<client_id>\.<client_secret>/);
  assert.match(safety, /증권사에 보내지 않고 막습니다/);
  assert.doesNotMatch(safety, /키움에 보내지 않고|키움의 임의 API/);
  const how = docSection(readme, '## 어떻게 동작하나');
  assert.match(how, /──▶ 키움 REST API 또는 토스증권 Open API/);
  const routes = docSection(readme, '## 중계 서버가 여는 주소');
  assert.match(routes, /\| `\/api\/me` \|[^\n]*features/);
  assert.match(routes, /\| `\/api\/conditions`[^\n]*키움증권만/);
  assert.match(routes, /\| `\/api\/balance`, `\/api\/cash` \|[^\n]*예수금은 키움증권만/);
  assert.match(routes, /501/);
});

test('README operator sections: the Toss settings, the Toss apply switch with the policy caution as the operator\'s judgement, and switching a user\'s broker', () => {
  const readme = repoFile('README.md');
  for (const name of ['TOSS_ENABLED', 'TOSS_REST']) assert.match(readme, new RegExp(`\\| \`${name}\`[^\\n]*\\|[^\\n]+\\|`), `README table row for ${name}`);
  assert.match(readme, /\| `TOSS_ENABLED` \|[^\n]*`0` 이면 끕니다[^\n]*그 밖의 값이면 서버가 시작하지 않/);
  assert.match(readme, /\| `TOSS_REST` \|[^\n]*https:\/\/openapi\.tossinvest\.com/);
  const prep = docSection(readme, '## 운영자가 준비할 것');
  assert.match(prep, /증권사 키\(키움 앱 키·시크릿 키, 토스증권 client_id·client_secret\)는 설정에 넣지 않습니다/);
  assert.match(prep, /"제 3자에게 배포하는 행위는 엄격히 금지"/, 'quotes the Toss usage policy');
  assert.match(prep, /토스증권 공개 신청은 기본으로 닫혀/);
  assert.match(prep, /운영자가 직접 판단/);
  assert.match(prep, /토스 신청 받기 켜기/);
  assert.match(prep, /"토스 신청 받기 켜기", 다른 사람을 토스증권 사용자로 추가하기, 다른 사람의 증권사를 토스증권으로 바꾸기/, 'all three ways another person comes to use Toss');
  const users = docSection(readme, '## 운영자: 사용자 추가하기');
  assert.match(users, /^1\. [^\n]*다른 사람을 토스증권 사용자로 추가하기 전에는[^\n]*7번의 정책 주의/m, 'adding a Toss user points to the caution');
  assert.match(users, /증권사, 이름, 실전\/모의, 기능 권한/);
  assert.match(users, /증권사 바꾸기/);
  assert.match(users, /통합 키는 무효\(401\)/);
  assert.match(users, /새 증권사의 키 입력 링크/);
  assert.match(users, /이미 넣은 주문과 예약은 이전 증권사에 그대로/);
  assert.match(users, /모의투자 사용자를 토스증권으로 바꾸면[^\n]*실제 주문/);
  assert.match(users, /다른 메일 주소로 사용자를 하나 더/);
});

test('docs/deploy.md "토스를 켜는 빌드": settings, what Kiwoom users see, how to hold it back, the policy caution, the live checks in order, the rollback', () => {
  const deploy = repoFile('docs/deploy.md');
  const s = docSection(deploy, '### 토스를 켜는 빌드');
  assert.match(s, /\| `TOSS_ENABLED` \|/);
  assert.match(s, /\| `TOSS_REST` \|[^\n]*https:\/\/openapi\.tossinvest\.com/);
  assert.match(s, /설정하지 않으면 토스증권이 켜집니다/);
  assert.match(s, /그 밖의 값[^\n]*서버가 시작하지 않아[^\n]*되돌아갑니다/);
  assert.match(s, /`\/` 와 `\/guide` 의 사용법은 증권사 이름을 말하지 않는 글 하나라, 토스증권을 켜도 달라지지 않습니다/);
  assert.doesNotMatch(s, /두 증권사 사용법/);
  assert.match(s, /저장된 키움 통합 키는 그대로/);
  assert.match(s, /증권사를 묻지 말라/);
  assert.match(s, /토스증권 사용자가 생기지 않습니다/);
  assert.match(s, /`TOSS_ENABLED: '0'` 을 넣으면[^\n]*키움증권만/);
  assert.match(s, /값은 운영자가 VM 의 `deploy\/ecosystem\.config\.cjs` 에 직접 넣습니다/);
  assert.match(s, /"제 3자에게 배포하는 행위는 엄격히 금지"/);
  assert.match(s, /운영자가 직접 판단/);
  assert.match(s, /허용 IP 관리 에 이 서버의 IP\(`SERVER_IP`\)/);
  const checks = [/`me`/, /`stock 005930`/, /`balance`/, /1주 지정가[^\n]*`cancel`/, /1주 체결/].map((re) => {
    const i = s.search(re);
    assert.ok(i >= 0, `live check ${re}`);
    return i;
  });
  assert.deepEqual(checks, [...checks].sort((a, b) => a - b), 'me, quote, balance, one-share limit order and cancel, one-share fill');
  assert.match(s, /orderNo\)와 원래 주문번호\(originalOrderNo\)/);
  for (const re of [/주말이나 휴일에 `index 001`/, /주문번호\(orderNo\)가 어떤 모양/, /정정이 받아들여진 뒤[^\n]*원래 주문의 체결을 다시 세지/, /다른 계좌[^\n]*notFound/]) assert.match(s, re, String(re));
  assert.match(s, /다른 사람을 토스증권 사용자로 추가하거나\("사용자 추가 \(토스증권\)"\), 다른 사람을 토스증권으로 바꾸기 전에[^\n]*운영자가 직접 판단/, 'all three ways another person comes to use Toss');
  assert.doesNotMatch(s, /하한가/, 'Toss gives no lower limit through the relay');
  assert.match(s, /키는 초대 화면에만 넣고 채팅이나 이 문서에 적지 않습니다/);
  assert.match(s, /"이 계정의 증권사는 이 서버에서 쓸 수 없습니다" \(403\)/, 'rollback: the older build refuses with 403');
  assert.match(s, /주문도 없습니다/);
  assert.match(s, /`tossApplyOpen`/);
});

test('docs/deploy.md: the update steps hold Toss back before the deploy, the smoke script is Kiwoom-only, the key dispute covers both brokers', () => {
  const deploy = repoFile('docs/deploy.md');
  const update = deploy.split('## 업데이트')[1].split('\n## ')[0];
  const step3 = [...update.matchAll(/^(\d)\. (.*)$/gm)].map((m) => m[2]).find((l) => /ecosystem\.config\.cjs/.test(l)) ?? '';
  assert.match(step3, /TOSS_ENABLED: '0'/, 'the config step says how to keep Kiwoom only');
  assert.match(step3, /토스를 켜는 빌드/);
  assert.match(step3, /운영자가 직접 고칩니다/);
  assert.match(step3, /아무것도 넣지 않으면 토스증권이 켜집니다/, 'what happens when nothing is set');
  assert.doesNotMatch(step3, /두 증권사 사용법/);
  assert.match(step3, /저장된 키움 통합 키는 그대로/);
  assert.match(step3, /토스증권 사용자가 생기지 않습니다/);
  const s6 = docSection(deploy, '## 6. 첫 사용자로 확인 (키움증권 모의투자)');
  assert.match(s6, /`scripts\/smoke\.mjs` 는 키움증권 전용/);
  assert.match(s6, /토스를 켜는 빌드/);
  const dispute = docSection(deploy, '## 키 다툼 (운영자)');
  assert.match(dispute, /키움증권은 앱 키, 토스증권은 client_id/);
  assert.match(dispute, /이 토스증권 키는 이미 다른 사용자에게 등록되어 있습니다/);
  assert.match(docSection(deploy, '## 데이터'), /증권사 키·토큰 원문과 계좌번호 원문은 어디에도 저장되지 않습니다/);
});

test('the Kiwoom-only tools say so: scripts/smoke.mjs, and the package description names both brokers', () => {
  const smoke = repoFile('scripts/smoke.mjs');
  assert.match(smoke.split('*/')[0], /키움증권 사용자 전용/);
  const pkg = JSON.parse(repoFile('package.json')) as { description: string };
  assert.match(pkg.description, /키움증권[^"]*토스증권/);
});

test('the example pm2 config has the Toss settings as empty placeholders with Korean comments, and keeps both brokers\' keys out', () => {
  const example = repoFile('deploy/ecosystem.config.cjs.example');
  for (const name of ['TOSS_ENABLED', 'TOSS_REST']) assert.match(example, new RegExp(`${name}: '',\\s*//[^\\n]*[가-힣]`), `${name} is an empty placeholder with a comment`);
  assert.match(example.split('\n')[1], /키움 앱 키·시크릿 키, 토스증권 client_id·client_secret[^\n]*넣지 않습니다/);
  assert.equal(loadConfig({ PUBLIC_ORIGIN: 'https://gw.test', SERVER_IP: '192.0.2.10', TOSS_ENABLED: '', TOSS_REST: '' }).toss.enabled, true, 'the empty placeholders mean Toss on');
});

/** 신청서의 토스증권 선택은 운영자가 토스 신청을 열었을 때만 (src/apply.ts: 그 밖에는 증권사 선택이 없는 키움증권 신청서) */
const TOSS_OFFER = /토스증권은 운영자가 토스 신청을 열었을 때만 신청서에서 고를 수 있습니다/;

test('README: wherever it says how to sign up, Toss is offered only when the operator has opened Toss applications', () => {
  const readme = repoFile('README.md');
  const what = docSection(readme, '## 이런 걸 합니다');
  assert.doesNotMatch(what, /신청할 때 고르고/);
  assert.match(what, /운영자가 토스 신청을 열었을 때만 토스증권을 고를 수 있고, 그렇지 않으면 키움증권 신청서/);
  const quick = docSection(readme, '## 바로 써 보기');
  assert.doesNotMatch(quick, /증권사를 골라 신청/);
  assert.match(quick, /^1\. [^\n]*증권사는 신청서에서 직접 고릅니다[^\n]*토스증권은 운영자가 토스 신청을 열었을 때만 신청서에서 고를 수 있습니다/m, 'where the broker is picked is qualified at once');
  assert.match(quick, /^2\. [^\n]*토스증권이 "지금은 신청을 받지 않습니다" 로 나오면 키움증권 신청만 받습니다/m);
  const agents = docSection(readme, '### 쓸 수 있는 AI 에이전트');
  assert.match(agents, /다른 증권사도 쓰려면[^\n]*토스증권은 운영자가 토스 신청을 열었을 때만/);
  const first = docSection(readme, '### 처음 한 번: 연결하기');
  assert.match(first, /^2\. [^\n]*증권사는 신청서에서 직접 고릅니다[^\n]*\n[^\n]*토스증권은 운영자가 토스 신청을 열었을 때만 신청할 수 있습니다/m, 'where the broker is picked is followed by the qualification');
  assert.match(first, TOSS_OFFER);
});

test('README: the per-user record list names every field the store keeps', () => {
  // 사용자 기록의 칸마다 README 에 쓰는 말. User 에 칸이 생기거나 빠지면 이 객체가 타입 검사에서 걸린다
  const words: Record<keyof User, string> = {
    id: '사용자 번호', name: '이름', email: '메일 주소', broker: '증권사', mode: '모드', permissions: '권한', status: '상태',
    tokenHash: '접속 토큰의 해시', keyPin: '키 지문', consent: '고지 동의 기록', createdAt: '만든 시각', lastUsedAt: '최근 사용 시각',
  };
  const line = docSection(repoFile('README.md'), '## 안전장치').split('\n').find((l) => l.includes('사용자마다 저장하는 것은')) ?? '';
  for (const [field, word] of Object.entries(words)) assert.ok(line.includes(word), `${field}: "${word}" in "${line}"`);
});

test('docs/deploy.md: what a TOSS_ENABLED=0 server shows, how to turn Toss on later, and the live check makes its own Toss user with buy and sell', () => {
  const s = docSection(repoFile('docs/deploy.md'), '### 토스를 켜는 빌드');
  const hold = s.split('\n').find((l) => l.includes("`TOSS_ENABLED: '0'` 을 넣으면")) ?? '';
  assert.doesNotMatch(hold, /관리 화면이 지금처럼 키움증권만/, 'the admin page still shows the Toss rows');
  assert.match(hold, /신청서는 키움증권만의 것이고 \(사용법은 증권사를 말하지 않아 그대로\)/);
  assert.match(hold, /`\/recover`, `\/privacy`, `\/admin` 의 제목은 "키움 중계 서버" 그대로/);
  assert.match(hold, /토스증권 줄은 "받지 않음" 이고 그 이유에 "토스증권 연결 없음"/);
  assert.match(hold, /"토스 신청 받기 켜기" 버튼과 "사용자 추가 \(토스증권\)" 칸은 없습니다/);
  assert.match(s, /나중에 토스증권을 켜려면[^\n]*`TOSS_ENABLED: '1'` 로 바꾸고 `bash ~\/kiwoom-gw\/deploy\/vm-install\.sh restart`/);
  assert.match(s, /나중에 토스증권을 켜려면[^\n]*`pm2 restart kiwoom-gw`[^\n]*읽지 않을 수/);
  const make = s.search(/`\/admin` 의 "사용자 추가 \(토스증권\)" 칸에서[^\n]*새로 만듭니다[^\n]*매수와 매도도 체크합니다[^\n]*바꾸지 않습니다[^\n]*"초대 링크 만들기"/);
  const keys = s.indexOf('토스증권 WTS 의 설정 > Open API 에서 client_id 와 client_secret 을 받고');
  assert.ok(make >= 0 && keys >= 0 && make < keys, 'make a new Toss user (buy and sell checked) before the key step');
  assert.match(s, /^5\. 장중에 1주 체결/m, 'the fill check is done during market hours');
});

test('docs/deploy.md "토스를 켜는 빌드": the added live checks, turning Toss on by setting \'1\' and reading the startup log line, and no hand rollback past the broker-field build', () => {
  const s = docSection(repoFile('docs/deploy.md'), '### 토스를 켜는 빌드');
  const live = s.split('아직 실제 토스증권에서 확인하지 않은 것도 이때 봅니다.')[1]?.split('\n되돌리기:')[0] ?? '';
  for (const re of [
    // 실제 돈에 관한 사용법 문장을 지키는 확인: 다른 사람이 쓰기 전에
    /^- [^\n]*나머지가 아직 대기 중인 주문이 `order-status` 에서 "partial" 에 remainingQty 0 으로[^\n]*다른 사람이 이 서버로 토스증권을 쓰기 전에[^\n]*일부만 체결되는 지정가 주문[^\n]*토스증권 앱/m,
    /^- 정정\(modify\)의 수량[^\n]*`quantity`[^\n]*정정 후 주문 전체 수량인지, 새로 남길 수량인지[^\n]*체결이 없는 주문만 정정[^\n]*정정할 때 넣은 수량인지/m,
    /^- 토스가 취소·정정 요청을 거부했을 때 남는 기록[^\n]*체결이 적혀 오는지[^\n]*`rejected`, `filledQty: null`/m,
    /^- 키움증권: 분봉의 time 이 봉이 시작한 시각인지[^\n]*090000[^\n]*090100[^\n]*토스증권 종목 1분봉을 60초 앞당겨/m,
    /^- 키움증권: `balance` 의 손익\(profit\)이 수수료·세금을 뺀 값인지[^\n]*evaluation - purchase[^\n]*토스증권 손익을 수수료·세금을 뺀 값으로/m,
  ]) assert.match(live, re, String(re));
  assert.match(live, /키움증권 계정으로도 장중에 한 번 봅니다/, 'the Kiwoom checks are labelled as such');
  const on = s.split('\n').find((l) => l.startsWith('나중에 토스증권을 켜려면')) ?? '';
  assert.doesNotMatch(on, /지우/, 'deleting the line may leave TOSS_ENABLED=0 in the pm2 process');
  assert.match(on, /`TOSS_ENABLED: '1'` 로 바꾸고/);
  assert.match(on, /`pm2 logs kiwoom-gw --lines 30 --nostream`[^\n]*가장 최근의 `\[kiwoom-gw\] 등록한 증권사: …` 줄이 `등록한 증권사: 키움증권, 토스증권` 인지/);
  for (const f of ['docs/deploy.md', 'deploy/ecosystem.config.cjs.example']) assert.doesNotMatch(repoFile(f), /TOSS_ENABLED[^\n]*줄을 지우/, f);
  const back = s.slice(s.indexOf('\n되돌리기:'));
  assert.match(back, /토스증권 사용자가 생긴 뒤에는 "증권사 필드가 생긴 빌드" 보다 예전 빌드로 손으로 되돌리지 않습니다[^\n]*`broker` 를 버려[^\n]*토스증권 사용자가 키움증권 사용자로 바뀌[^\n]*`vm-install\.sh` 는 직전 묶음 하나로만 되돌리니 괜찮습니다/);
});

test('the guide tells agents not to look at or type the key, and what to do when it shows up anywhere', async () => {
  const s = section('AI 가 지킬 것');
  assert.match(s, /있는지는 me 의 종료 코드로만 확인합니다/);
  assert.match(s, /값을 명령줄에 직접 쓰지 마세요/);
  assert.match(s, /실행 결과나 로그에 키가 나타났을 때도 똑같이 알리고 권하세요/);
});

test('the smoke check keeps the keys out of the operator\'s shell, and the saved pm2 list is readable by its owner only', () => {
  for (const text of [docSection(repoFile('docs/deploy.md'), '## 6. 첫 사용자로 확인 (키움증권 모의투자)'), repoFile('scripts/smoke.mjs').split('*/')[0]]) {
    const lines = text.split(/\r?\n/).map((l) => l.replace(/^ \*\s*/, '').trim());
    const from = lines.indexOf('(');
    const to = lines.indexOf(')');
    assert.ok(from !== -1 && lines.findIndex((l) => l.startsWith('read -rsp')) > from && lines.findIndex((l) => l.startsWith('node scripts/smoke.mjs --mock-order')) < to, 'runs in a subshell');
  }
  const script = repoFile('deploy/vm-install.sh');
  assert.equal(script.match(/pm2 save/g)?.length, 1, 'one place saves the list');
  assert.match(script, /pm2 save >\/dev\/null\n\s*chmod 600 "\$HOME\/\.pm2\/dump\.pm2"/);
});

// ── 미국 주식 (2026-12-21): 키움증권은 국내, 토스증권은 국내·미국 ─────────────────────

test('README: Kiwoom does domestic stocks, Toss does domestic and US stocks, and it says what US stocks cannot do', () => {
  const readme = repoFile('README.md');
  const what = docSection(readme, '## 이런 걸 합니다');
  assert.match(what, /^- \*\*국내 주식과 미국 주식\.\*\* 키움증권은 국내 주식, 토스증권은 국내 주식과 미국 주식/m);
  const said = docSection(readme, '### 할 수 있는 말');
  assert.match(said, /^미국 주식은 토스증권에서만 됩니다 \(키움증권은 국내 주식만\)\./m);
  for (const word of ['stock NVDA', '달러', '1주 단위', '정정은 가격만', '소수점 주문', '미국 지수']) assert.ok(said.includes(word), `it says ${word}`);
  assert.match(readme, /미국 주식 기능은 토스증권 Open API 명세를 보고 만들었고[^\n]*실제 계좌로는 아직 확인하지 않았습니다/);
});
