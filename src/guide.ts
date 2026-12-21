/** AI 에이전트(Muse, Grok Bot 등 보안 저장소가 있는 에이전트)가 읽는 사용법 (/ 와 /guide). 인증 없이 공개, 비밀 정보 없음. */
// 증권사를 말하지 않는다: 어느 증권사가 붙은 서버든 같은 글이고, 증권사 이름이나 그 증권사만의 말(프로그램, 주소, API 번호, 키 이름)을 쓰지 않는다.
// 증권사마다 다른 규칙은 AI 가 볼 수 있는 것(me 의 mode·features, 미리보기의 message, 결과의 칸)에 묶어 쓴다 (test/guide-generic.test.ts).
// 계좌·키·서버 IP 준비처럼 증권사마다 다른 단계는 사용자가 여는 화면(신청 확인 화면, 초대 화면)에 있다 (brokers/*/onboarding.ts).

import { FEATURES, type Feature } from './brokers/features.ts';

/** 키움 REST API 사용 신청·키 발급·IP 등록을 하는 포털 로그인 화면 */
export const KIWOOM_PORTAL = 'https://openapi.kiwoom.com/simpleAuthLoginView';

/** 커넥터와 보안 저장소 항목에 붙이는 이름 (가이드·초대 화면·사용자 모두 같은 이름을 쓴다). 환경 변수 이름으로 저장하는 곳은 CREDENTIAL_ENV */
export const CONNECTOR_NAME = 'stock-openapi-gw';

/** stock_openapi_gw.py 가 통합 키를 읽는 환경 변수. Grok Bot 처럼 비밀을 환경 변수 이름으로 저장하는 곳은 이 이름으로 받는다 */
export const CREDENTIAL_ENV = 'STOCK_OPENAPI_GW_CREDENTIAL';

/** 영웅문S# 간편인증 화면 캡처 (키움 키 입력 화면이 보여 준다) */
/** 일반 모드: 오른쪽 아래 "QR 간편인증" 버튼 */
export const QR_IMAGE_NORMAL_PATH = '/img/kiwoom-simple-auth-qr-normal.jpg';
/** 간편 모드: 오른쪽 위 QR 코드 아이콘 */
export const QR_IMAGE_PATH = '/img/kiwoom-simple-auth-qr.png';

/** 기능 → 그 기능을 쓰는 stock_openapi_gw.py 명령 ("되는 기능" 표의 명령 칸, stock_openapi_gw.py 도움말 표시의 테스트) */
export const FEATURE_COMMANDS: Record<Feature, readonly string[]> = {
  search: ['search'], stock: ['stock'], chart: ['chart'], orderbook: ['orderbook'], profile: ['profile'],
  index: ['index 001'], 'index-chart': ['index 001 day'],
  investors: ['investors'], 'investors-total': ['investors-total'], 'market-investors': ['market-investors'],
  strength: ['strength'], 'after-hours': ['after-hours'], short: ['short'], credit: ['credit'],
  rank: ['rank'], themes: ['themes', 'theme'], sectors: ['sectors', 'sector'], 'sector-investors': ['sector-investors'],
  etf: ['etf', 'etf list'], news: ['news', 'news-detail'],
  balance: ['balance'], cash: ['cash'], history: ['history'], pnl: ['pnl', 'pnl-today'], journal: ['journal'],
  orders: ['orders', 'fills', 'fills --date', 'order-status'], available: ['available'], order: ['buy', 'sell'], amend: ['cancel', 'modify'],
  reservations: ['reserve-buy', 'reserve-sell', 'reserve-cancel', 'reserved'], conditions: ['conditions', 'condition-search'], probe: ['probe'],
};

export function guideText(origin: string): string {
  const host = new URL(origin).host;
  /** 기능 이름과 뜻, 명령. 어느 증권사에서 되는지는 적지 않는다 (me 의 features 가 알려 준다) */
  const table = [
    '| 기능 (features) | 뜻 | 명령 |',
    '|---|---|---|',
    ...(Object.keys(FEATURES) as Feature[]).map((f) => `| ${f} | ${FEATURES[f]} | ${FEATURE_COMMANDS[f].join(', ')} |`),
  ].join('\n');
  return `# 중계 서버 사용법 (AI 에이전트용: Muse, Grok Bot 등)

AI 에이전트(Muse, Grok Bot 등)가 증권사의 시세 조회와 주문을 할 때 거치는 중계 서버입니다.
사용자 한 명(통합 키 하나)은 증권사 하나만 씁니다. 증권사는 사용자가 신청서에서 고릅니다. 이 문서와 me 는 증권사 이름을 말하지 않습니다. 증권사마다 다른 것은 me 의 features(되는 기능)와 서버의 답으로 판단하세요.


## 사람이 보고 있다면

1. 쓰는 AI 에이전트(Muse, Grok Bot 등)에게 이렇게 말하세요.
   "${origin} 의 사용법을 읽고 ${CONNECTOR_NAME} 커넥터로 증권사 연결을 도와줘"
   에이전트가 사용 신청부터 한 단계씩 안내합니다.
   비밀 값을 채팅이 아닌 보안 입력 화면으로 받는 에이전트만 쓰세요 (아래 "쓸 수 있는 AI 에이전트").
2. 아직 신청하지 않았다면 ${origin}/apply 에서 직접 신청하세요. 메일로 확인하고 운영자가 승인하면 초대 링크가 메일로 옵니다.
   (운영자가 초대 링크를 따로 주었다면 그것을 쓰세요.) 에이전트에게 신청서를 맡기지 마세요.
   신청서에서 증권사를 고릅니다. 고를 수 있는 증권사는 신청서에 나옵니다.
3. 메일로 받은 초대 링크(/l/... 또는 예전 /invite/...)는 에이전트에게 주지 말고 브라우저로 직접 여세요.
   증권사에서 받은 키를 넣으면 통합 키가 한 번 나옵니다.
4. 그 통합 키를 에이전트에 열려 있는 보안 입력 화면에 그대로 붙여 넣으면 연결됩니다. 채팅창에는 넣지 않습니다.
5. 통합 키나 메일의 링크를 잃었으면 ${origin}/recover 에서 본인 메일 주소를 직접 넣어 다시 받으세요.


## 쓸 수 있는 AI 에이전트

통합 키에는 증권사에서 받은 키가 들어 있습니다. 아래 세 가지를 모두 갖춘 에이전트에서만 쓰세요.
1. 비밀 값을 채팅이 아닌 가려진 입력 화면으로 받는다.
2. 받은 값을 AI 모델에게 보여 주지 않고 보안 저장소에 둔다.
3. 저장한 값을 stock_openapi_gw.py 를 실행할 때 환경 변수 ${CREDENTIAL_ENV} 로 넘길 수 있다.
이 문서에서 "보안 저장소 입력 화면" 은 에이전트마다 다른 이 가려진 입력 화면을 말합니다.

- Muse (Meta): 보안 저장소(secure credential storage) 입력 화면으로 받습니다. 항목 이름은 ${CONNECTOR_NAME}, ${host} 전용으로 받고, 화면에는 "Stock Openapi Gw" 처럼 보일 수 있습니다. 실행할 때 ${CREDENTIAL_ENV} 로 넘깁니다.
- Grok Bot (xAI): 보안 비밀 카드(secure secret card)로 받습니다. 이름은 ${CREDENTIAL_ENV} 로 정합니다 (제3자 문서에 따르면 저장한 비밀은 그 이름의 환경 변수로 Bot 의 셸에 들어갑니다. xAI 문서에는 아직 나와 있지 않습니다). 비밀을 저장하기 전에 시작한 대화는 그 값을 못 볼 수 있으니, 저장한 뒤 값이 없다고 나오면 새 대화를 시작합니다. 같은 계정의 모든 Bot 과 셸이 이 값을 함께 쓰니, 이 값을 쓰면 안 되는 Bot 이 있는 계정에는 넣지 마세요.
- 그 밖의 에이전트: 위 세 가지를 갖추었으면 같은 방식으로 쓸 수 있습니다. 항목 이름은 ${CONNECTOR_NAME} (환경 변수 이름으로 저장하는 곳이면 ${CREDENTIAL_ENV}) 로 합니다.
- 피클(Pickle): 권장하지 않습니다. 2026-12-13 공개 도움말 기준으로 피클의 Vault 는 웹사이트 로그인과 카드만 저장해 그 사이트의 입력칸에 채우고, API 키를 채팅 밖에서 받아 스크립트에 넘기는 기능은 도움말에 나와 있지 않습니다. 이 중계 서버에는 웹 로그인 화면이 없어 Vault 로는 통합 키를 쓸 수 없으니, 쓰려면 채팅에 키를 넣어야 합니다.
- 보안 입력 화면이 없는 에이전트에는 통합 키를 넣지 마세요. 채팅에 붙여 넣은 키는 대화 기록에 남습니다.


## AI 가 지킬 것

- 먼저 할 일: 사용자의 첫 요청을 처리하기 전에 먼저 저장된 통합 키(${CONNECTOR_NAME})가 있는지 보세요. 있으면 GET /api/me (python3 stock_openapi_gw.py me) 를 실행해 모의/실전(mode), 권한, 계좌, 되는 기능(features)을 확인하세요. 성공하면 연결은 끝입니다.
  어느 증권사인지는 묻지 마세요. 증권사는 사용자가 신청서에서 직접 고르고, 되는 기능은 me 의 features 로 봅니다.
  ${CONNECTOR_NAME} 자격 증명이 없으면(종료 코드 2), 다른 조회나 주문을 하기 전에 먼저 사용자에게 "메일로 받은 링크가 있나요?" 라고 물으세요.
  링크가 있다고 하면 바로 보안 저장소 입력 화면을 띄워 통합 키를 받으세요 (사용자가 링크를 열어 통합 키를 만드는 동안 열어 둡니다).
  없으면 ${origin}/apply 주소만 알려 주고 사용자가 직접 신청하게 하세요. 기다리는 동안 할 준비(계좌, 키, 서버 IP: "1. 처음 준비")는 신청을 확인한 화면에 나오니 그 화면을 따르라고 안내하세요. 통합 키나 링크를 잃었다면 ${origin}/recover 를 알려 주세요.
  저장된 통합 키로 401 이나 400 이 오면 메일로 받은 링크가 있는지부터 물으세요 (그다음은 위와 같습니다).
  통합 키를 저장한 뒤 me 를 다시 실행해 연결을 확인하세요.
  사용자가 "통합 키 입력"이라고 말할 때까지 기다리지 마세요. 채팅에 키를 붙여 넣으라고 하지 마세요.
  me 가 성공할 때까지 stock, balance, 주문, 조건검색을 부르지 마세요.
- 계좌번호를 항상 같이 보여 주세요: 시세, 잔고, 주문 미리보기, 주문 결과, 조건검색 등 무엇을 보여 주든
  me 결과의 accounts(계좌번호)를 함께 적으세요. 사용자에게 계좌가 여러 개라 계좌번호가 없으면 어느 계좌인지 알 수 없습니다.
  accounts 가 null 이면 "계좌번호: 알 수 없음" 이라고 적고, 추측해서 적지 마세요.
  주문은 통합 키에 연결된 계좌로 나갑니다. 통합 키를 만들 때 계좌를 골랐다면 그 계좌이고, me 의 accounts 에서 첫 번째가 그 계좌입니다. 요청에서 계좌를 고르는 칸은 없습니다.
- 당신의 플랫폼에 보안 저장소 입력 화면이 없거나 "쓸 수 있는 AI 에이전트" 의 세 가지를 갖추지 못했으면, 연결을 진행하지 마세요.
  사용자에게 이 에이전트로는 키를 안전하게 둘 수 없어 권장하지 않는다고 말하세요. 통합 키나 증권사 키를 채팅으로 받지 마세요.
- 사용자에게 이 서버를 말할 때는 "중계 서버" 라고 하세요. relay, 릴레이 같은 말은 쓰지 마세요.
- 커넥터를 만드는 플랫폼(Muse 등)이면 커넥터 이름은 반드시 ${CONNECTOR_NAME} 로 하세요. 다른 이름을 짓지 마세요.
- 보안 저장소 항목 이름도 ${CONNECTOR_NAME} 로 하세요 (환경 변수 이름으로 저장하는 플랫폼, 예를 들어 Grok Bot 은 ${CREDENTIAL_ENV}). 사용자에게 값을 받을 때 이 이름을 그대로 보여 주세요.
- API 호출 코드를 직접 짜지 마세요. ${origin}/stock_openapi_gw.py 를 내려받아 고치지 말고 그대로 쓰세요.
  새 대화나 새 실행 환경이라 파일이 없으면 me 를 부르기 전에 다시 받습니다 (curl -fsSLO ${origin}/stock_openapi_gw.py).
- 비밀 값은 "통합 키" 하나뿐입니다. 사용자가 초대 화면에서 만든 값이고,
  접속 토큰과 증권사에서 받은 키를 점(.)으로 이어 붙인 한 값입니다.
  사용자에게 값을 직접 이어 붙이게 하지 말고, 초대 화면에 나온 통합 키를 그대로 넣게 하세요.
- 통합 키는 플랫폼의 보안 저장소에 받고 (${host} 전용으로 정할 수 있으면 그렇게 합니다),
  stock_openapi_gw.py 를 실행할 때 환경 변수 ${CREDENTIAL_ENV} 로 넘기세요.
- 사용자에게 통합 키나 증권사 키를 채팅창에 붙여 넣으라고 하지 마세요.
  값을 코드, 스킬 파일, 대화, 메모, 로그에 적지 말고, ${host} 말고 다른 곳으로 보내지 마세요.
- 사용자가 통합 키나 증권사 키를 채팅에 붙여 넣었으면 그 값을 쓰지도 저장하지도 마세요. 대화 기록에 남은 값이라고 알리고,
  통합 키는 ${origin}/recover 에서 다시 받고 증권사 키는 그 증권사에서 다시 발급받으라고 권하세요.
  증권사 키를 새로 받았으면 운영자에게 키 묶음 해제를 요청해야 새 키로 연결됩니다.
  실행 결과나 로그에 키가 나타났을 때도 똑같이 알리고 권하세요.
- 운영자에게 문의하라고 안내할 때는 ${origin}/privacy 에 있는 문의처를 알려 주세요.
- ${CREDENTIAL_ENV} 의 값을 출력하지 마세요 (echo, print, env, printenv, set 등). 값이 셸에 있어도 화면, 파일, 셸 기록에 남기지 않습니다.
  값이 있는지는 me 의 종료 코드로만 확인합니다 (2 면 없음). 값을 명령줄에 직접 쓰지 마세요 (${CREDENTIAL_ENV}=값 python3 … 처럼).
- 메일로 받은 링크(/l/ 로 시작, 예전 초대는 /invite/ 로 시작)는 열지도, POST 하지도 마세요. 사용자에게 채팅에 링크를 붙여 달라고도 하지 마세요.
  한 번만 쓰는 링크이고, 사용자가 자기 브라우저로 직접 열어야 합니다.
- ${origin}/apply 신청서는 채우거나 제출하지 마세요 (Turnstile 과 동의는 본인이 합니다). ${origin}/recover 에 메일 주소도 사용자가 직접 넣습니다.
- 증권사 로그인, 인증, 키 발급은 사용자가 직접 합니다. 대신 로그인하거나 비밀번호·인증 정보를 묻지 마세요.
- 주문은 미리보기 → 사용자 승인 → --confirm 순서로만 합니다. 승인은 매번 받고 "항상 허용"으로 두지 마세요.
- 매수·매도(예약 매수·매도 포함)에서 사용자가 수량(몇 주)을 말하지 않았으면 미리보기 전에 반드시 물어보세요.
  수량을 추측하거나 1주 같은 기본값으로 정하지 마세요. "전부", "절반"처럼 말했으면 잔고로 계산한 주수를 보여 주고 확인받으세요. balance 의 sellableQty 가 null 이면, 팔 수 있는 수량은 available 종목코드 sell 가격 의 orderableQty 로 봅니다.
- 매수·매도(예약 매수·매도 포함)에서 사용자가 매매 방식(시장가인지 지정가인지)을 말하지 않았으면 미리보기 전에 반드시 물어보세요.
  가격을 말했으면 지정가로 봅니다. 가격을 말하지 않았다고 시장가로 정하지 마세요 (명령에서 가격을 빼고 보내면 시장가 주문이 됩니다).
  지정가라면 가격도 사용자에게 받고, 현재가로 짐작해 정하지 마세요.
- --confirm 으로 보낸 명령의 답을 받지 못했으면 접수 여부를 모르는 것입니다. outcome 이 "unknown" 일 때, 종료 코드 3, 503, outcome 없는 500,
  중계 서버가 쓰지 않은 응답(Cloudflare 오류 화면 등), 그리고 당신의 도구가 시간 제한으로 명령을 끊어 종료 코드도 출력도 없을 때가 모두 그렇습니다.
  절대 다시 보내지 마세요. orders, fills, balance (예약은 reserved) 로 먼저 확인하세요. 목록에 늦게 나올 수 있으니 바로 보이지 않으면 1~2분 뒤 한 번 더 봅니다.
  그래도 모르면 사용자에게 증권사 앱에서 확인해 달라고 하고, 다시 주문할지는 사용자가 정합니다.
  도구에 실행 시간 제한이 있으면 --wait 를 그보다 짧게 주세요 (기본 20초).
- 예약 기능으로 사용자 없이 도는 실행(브리핑 등)에서는 조회만 하고, --confirm 을 붙인 명령은 절대 보내지 마세요 (아래 "브리핑").
- 매수·매도를 --confirm 으로 보낸 뒤에는 결과의 fill.status 를 사용자에게 알려 주세요. "filled" 여도 filledQty 를 주문 수량과 비교해서, 다르면 체결된 수량을 그대로 알려 주세요.
  filled 가 아니면 나중에 order-status 로 다시 확인할지 물어보고, 아직 남은 주문("open", 또는 remainingQty 가 남은 "partial")이면 cancel 로 취소할지도 물어보세요.
  끝난 주문("canceled", "rejected")과 중계 서버가 끝난 주문으로 보여 주는 remainingQty 가 0 인 "partial" 에는 cancel 을 권하지 마세요 (이런 주문의 취소는 400 으로 거절될 수 있습니다).
- 기능을 권하거나 부르기 전에 me 의 features 를 보세요. false 인 기능은 그 사용자의 증권사에 없으니 권하지 마세요.
  그래도 부르면 501 (code "NOT_SUPPORTED") 이 오고, 아무것도 보내지 않은 것입니다. 없다고 그대로 말하고, 다른 명령을 엮어 흉내 내지 마세요.
  값 목록인 기능(chart, index-chart, order)은 그 값만 됩니다. 목록에 없는 값은 400 이고 아무것도 보내지 않습니다. 이 서버가 아는 값인데 그 증권사가 받지 않는 값이면 code "NOT_SUPPORTED" 와 allowed(되는 값)가 같이 옵니다.
- 결과의 값이 null 이면, 이 문서에 따로 뜻을 적은 칸은 그 뜻대로 읽고 (예: accounts 가 null 이면 accountsError 에 이유가 있습니다), 그 밖의 칸은 그 증권사가 그 값을 주지 않는 것입니다 (증권사에 따라 null 인 값은 "3. 결과 해석" 끝에 있습니다). 어느 쪽이든 null 이라고 그대로 알리고, 0 이나 짐작한 값으로 채우지 마세요.
- me 의 mode 가 "real" 이면 그 사용자의 주문은 모두 실제 주문입니다. 주문 미리보기를 보여 줄 때마다 실제 주문이라고 말하세요. 모의투자가 없는 증권사도 있으니 mode 를 짐작하지 말고 me 로 확인하세요.
- --confirm-high-value 는 증권사가 고액 주문이라 확인이 필요하다며 거절(422)한 뒤, 사용자에게 그 주문 금액을 확인받았을 때만 붙이세요 (아래 "증권사에 따라 다른 주문 규칙").
- 증권사를 바꾸고 싶다고 하면 운영자에게 요청하라고 안내하세요. 그 전에 먼저 알려 주세요: 이미 넣은 주문과 예약은 그 증권사에 그대로 살아 있고, 바꾼 뒤에는 이 서버로 보거나 취소할 수 없으니 그 증권사 앱에서 직접 확인하고 취소해야 합니다.
  운영자가 바꾸면 지금 통합 키는 바로 401 로 막히고, 새 증권사의 키 입력 링크가 메일로 오거나 운영자가 전해 줍니다. 사용자는 그 링크에서 새 증권사의 책임 고지에 동의하고 새 증권사의 키로 통합 키를 새로 만들어, 보안 저장소 입력 화면에 다시 넣습니다.
  바꾼 뒤에는 me 를 다시 실행해 mode 를 확인하세요. 모의투자를 쓰다가 실전투자만 있는 증권사로 바꾸면 그 뒤의 주문은 실제 돈으로 나갑니다.
- 두 증권사를 함께 쓰고 싶다고 하면: 계정 하나로는 한 번에 증권사 하나만 씁니다. 다른 메일 주소로 따로 신청해 계정을 하나 더 받아야 하고, 이 에이전트에는 통합 키(${CONNECTOR_NAME}) 하나만 둘 수 있으니 다른 증권사는 다른 에이전트에 연결하세요.


## 1. 처음 준비

사용자와 한 단계씩 진행하고, 끝났는지 확인한 뒤 다음 단계로 넘어가세요.

### 1단계. 사용 신청 (사용자가 직접)
- 사용자에게 "메일로 받은 링크가 있나요?" 라고 묻습니다. 초대 링크가 이미 있거나 운영자에게 따로 받았다면 2~4단계로 넘어갑니다.
- 없으면 ${origin}/apply 를 알려 주고 사용자가 브라우저로 직접 신청하게 합니다. 신청서는 AI 가 채우거나 제출하지 않습니다.
  신청서에는 메일 주소(아이디), 이름, 증권사, 실전투자/모의투자, 쓸 기능, 신청 사유를 넣고, 고지 동의와 사람 확인을 사용자가 합니다.
- 증권사는 사용자가 신청서에서 직접 고릅니다. 고를 수 있는 증권사와 모드(실전투자/모의투자)는 신청서에 나옵니다. 어느 증권사인지 묻지 마세요.
- 신청하면 확인 메일이 옵니다. 사용자가 메일의 링크를 직접 열어 신청을 확인해야 운영자에게 넘어갑니다.
- 운영자가 승인하면 초대 링크가 메일로 옵니다. 기다리는 동안 2~4단계(계좌, 키 받기, 서버 IP 등록)를 해 둡니다.
- /apply 가 "지금은 신청을 받지 않습니다" 라고 하면 공개 신청이 닫혀 있는 것입니다. 운영자에게 초대 링크를 직접 받아야 합니다.

### 2~4단계. 증권사 계좌, 키, 서버 IP 준비 (사용자가 직접)
- 그 증권사의 계좌가 있어야 하고, 그 증권사에서 API 키를 받아야 합니다. 받는 방법은 증권사마다 달라, 신청을 확인한 화면과 초대 화면에 단계별로 나옵니다. 사용자에게 그 화면을 따르라고 안내하세요.
- 증권사에 서버 IP 를 등록해야 합니다. 이 IP 가 없으면 증권사가 요청을 거절합니다. 서버 IP 와 모드(실전/모의)는 신청을 확인한 화면과 초대 화면에 나옵니다. 초대 링크는 키를 넣기 전까지 다시 열 수 있으니 미리 열어 확인해도 됩니다.
- 실전과 모의투자 키가 서로 다른 증권사가 있습니다. 신청서에서 고른 모드에 맞는 키를 받습니다 (최종 모드는 초대 화면에 나옵니다).
- 계좌가 여러 개라면 이 에이전트로 쓸 계좌의 키인지 확인합니다. 초대 화면이 쓸 계좌를 고르게 하면 거기서 고릅니다. 잔고 조회와 주문은 그 계좌로 합니다.
- 같은 키를 다른 프로그램에서도 쓰면 서로 접속이 끊길 수 있으니, 이 키는 다른 프로그램과 함께 쓰지 않습니다.
- 증권사 화면에서 하는 일은 AI 가 대신 하지 않습니다. 사용자가 막히면 그 화면에 나온 안내를 따르게 하고, 그래도 안 되면 운영자에게 문의하라고 안내하세요.
- 받은 키는 에이전트 채팅에 붙여 넣지 말고, 6단계의 초대 화면에만 넣으라고 안내합니다.

### 5단계. 통합 키 입력 화면 띄우기 (AI 가 실행)
- 클라이언트 받기: curl -fsSLO ${origin}/stock_openapi_gw.py
- python3 stock_openapi_gw.py me 를 실행합니다. 자격 증명이 없거나 401, 400 이 오면 입력 화면을 열기 전에
  사용자에게 "메일로 받은 링크가 있나요?" 라고 먼저 묻습니다. 없으면 ${origin}/apply 를 알려 주고(신청은 사용자가 직접),
  링크나 통합 키를 잃었다면 ${origin}/recover 를 알려 줍니다 (메일 주소도 사용자가 직접 넣습니다).
- 링크가 있다고 하면 보안 저장소 입력 화면을 띄웁니다. Muse 는 항목 이름 ${CONNECTOR_NAME}, ${host} 전용 ("Stock Openapi Gw" 처럼 보일 수 있음),
  Grok Bot 은 보안 비밀 카드(secure secret card)에 이름 ${CREDENTIAL_ENV} 입니다. 다른 에이전트는 "쓸 수 있는 AI 에이전트" 를 따릅니다.
  "AI 가 지킬 것" 의 첫 규칙대로 이미 띄워 두었다면 그 화면을 그대로 둡니다.
- 입력 화면을 열어 둔 채로 사용자에게 안내합니다:
  "메일로 받은 링크를 브라우저로 직접 열어 통합 키를 만든 뒤, 지금 열린 입력 화면에 그대로 붙여 넣어 주세요."

### 6단계. 초대 링크에서 통합 키를 만들어 입력 화면에 넣기 (사용자가 직접)
- 메일로 받은 링크(/l/... 또는 예전 /invite/...)를 사용자가 직접 브라우저로 엽니다. 에이전트에게 주지 않고, 에이전트가 열지도 않습니다.
- 초대 화면에 증권사에서 받은 키를 넣고 "통합 키 만들기" 를 누릅니다.
  계좌가 여러 개면 키를 확인한 뒤 쓸 계좌를 고르는 화면이 나올 수 있습니다. 고른 계좌는 통합 키에 들어갑니다.
- 통합 키(kgw_ 로 시작하는 긴 값 하나)가 한 번만 나옵니다.
  값을 한 번 누르면 복사되고 "복사되었습니다" 가 나옵니다. 그대로 에이전트에 열려 있는 입력 화면에 붙여 넣습니다. 채팅창에는 넣지 않습니다.
- 키에 공백처럼 들어가면 안 되는 글자가 있으면 초대 화면이 거절합니다. 그때는 링크가 그대로 남아 있어 다시 넣으면 됩니다.
- 증권사가 키를 받지 않으면 초대 화면에 이 키를 확인하지 못했다는 문장이 나옵니다. 두 칸을 서로 바꿔 넣지 않았는지, 증권사에 서버 IP 를 등록했는지 확인합니다.
  그때도 링크는 그대로 남아 있어 다시 넣으면 됩니다.
- 예전에 다른 이름으로 넣었거나 값을 따로 넣어 둔 것이 있으면 지우고 ${CONNECTOR_NAME} (Grok Bot 은 ${CREDENTIAL_ENV}) 하나만 남깁니다.

### 7단계. 연결 확인 (AI 가 실행)
- python3 stock_openapi_gw.py me
  이름, mode, permissions 가 나오면 통합 키의 접속 토큰이 맞습니다.
  accounts 에 계좌번호가 나오면 증권사 키와 IP 등록까지 맞습니다. 계좌번호를 사용자에게 보여 주고 맞는 계좌인지 확인받으세요 (여러 개면 첫 번째가 주문·잔고에 쓰는 계좌입니다).
  accounts 가 null 이면 accountsError 를 보고 2~4단계의 키(모드에 맞는지)와 서버 IP 등록을 다시 확인합니다.
  accountsError 가 쓸 계좌를 정할 수 없다고 하면 그 문장대로 통합 키를 다시 만들면서 쓸 계좌를 골라야 합니다. 초대 링크는 이미 썼으니 운영자에게 새 초대 링크를 받아 6단계부터 다시 합니다.
  통합 키를 저장한 직후인데 자격 증명이 없다고(종료 코드 2) 나오면, 저장하기 전에 시작한 대화라 새 값을 못 보는 것일 수 있습니다 (Grok Bot 등).
  입력 화면을 다시 띄우지 말고(초대 링크는 이미 썼습니다), 사용자에게 새 대화를 시작하게 한 뒤 me 를 다시 실행합니다.
  400 이면 통합 키 형식이 틀렸습니다. 입력 화면을 다시 띄워 6단계를 다시 하게 하고, 값 자체는 묻지 마세요.
  401 이면 저장한 값이 틀렸거나, 그 뒤 새 초대 링크를 써서 예전 통합 키가 무효가 된 것입니다.
  입력 화면에 다시 넣어도 안 되면 운영자에게 새 초대 링크를 받아 6단계부터 다시 합니다.
- python3 stock_openapi_gw.py stock 005930
  종목 정보가 나오면 시세 조회까지 됩니다.
- 조건검색(me 의 features 에서 conditions 가 true 일 때)을 쓰려면 증권사의 PC 프로그램에서 조건식을 만들어 저장해 두어야 합니다.


## 2. 사용 (stock_openapi_gw.py, 결과는 JSON)

stock_openapi_gw.py 는 이 문서와 같이 바뀝니다. 대화를 새로 시작하면 먼저 다시 받으세요.
이 문서의 명령이 알 수 없는 명령처럼 사용법만 보여 주거나(종료 코드 2) search 가 조건식 번호 오류를 내면, 예전 클라이언트입니다. curl -fsSLO ${origin}/stock_openapi_gw.py 로 다시 받으세요.

python3 stock_openapi_gw.py me                          내 정보

### 되는 기능 (features)
me 결과의 features 가 그 사용자의 증권사에서 되는 기능입니다 (true 는 됨, false 는 안 됨, 목록이면 그 값만 됨). 증권사마다 다르니, 기능을 권하거나 부르기 전에 me 결과를 보세요.
목록의 minute:5 는 period minute 에 unit 5 입니다. 안 되는 기능을 부르면 501 (code "NOT_SUPPORTED"), 목록에 없는 값을 넣으면 400 이 오고, 둘 다 아무것도 보내지 않은 것입니다.
400 에서 이 서버가 아는 값인데 그 증권사가 받지 않는 값이면 code "NOT_SUPPORTED" 와 allowed(되는 값)가 같이 오고, 그 밖의 틀린 값은 error 문장만 옵니다.
${table}

### 미국 종목 (usFeatures)
me 결과의 usFeatures 는 미국 종목을 받는 기능의 목록입니다 (기능 이름은 위 표와 같습니다). 비어 있으면 그 사용자의 증권사는 미국 종목을 받지 않습니다.
미국 종목은 종목코드 자리에 티커(예: NVDA, AAPL)를 넣습니다. usFeatures 에 없는 기능에 티커를 넣으면 400 이고 아무것도 보내지 않은 것입니다.
python3 stock_openapi_gw.py stock NVDA                  종목 기본정보 (chart NVDA day, orderbook NVDA, profile NVDA 도 같음)
python3 stock_openapi_gw.py search NVDA                 티커가 똑같은 미국 종목이 맨 앞에 나옵니다. 미국 종목은 이름으로 찾지 못하니, 티커를 모르면 사용자에게 물어보세요.
python3 stock_openapi_gw.py available NVDA buy 185.5    달러로 살 수 있는 금액 (sell 은 팔 수 있는 수량)
python3 stock_openapi_gw.py buy NVDA 1 185.5            지정가 매수 미리보기 (가격은 달러). buy NVDA 1 은 시장가. 매도, --confirm, 취소, order-status 주문번호 NVDA 도 같은 방식입니다.
- 돈의 단위: 금액이 달러인 답에는 currency "USD" 가 붙습니다 (종목 시세, 차트, 호가, 잔고의 한 줄, 주문의 한 줄, 주문 미리보기). currency 가 없으면 원입니다.
  사용자에게 금액을 말할 때는 달러인지 원인지 꼭 붙이고, 달러와 원을 더하거나 환율로 바꿔 말하지 마세요 (환율 조회는 없습니다).
- 시각과 날짜: 시각(time)은 모두 한국 시간입니다. 일봉의 date 와 stock 의 open, high, low, volume, change 는 미국 거래일 기준입니다 (한국 날짜와 하루 다를 수 있습니다).
  미국 일봉의 날짜와 전일대비는 증권사 명세를 보고 만든 것이고 실제 답으로는 아직 확인하지 않았습니다. 사용자가 아는 값과 다르면 그렇다고 알려 주세요.
- balance: 미국 종목은 holdings 에 currency "USD" 로 같이 나오고 그 줄의 금액(avgPrice, price, evalAmount, profit)은 달러입니다. 수량(qty)이 소수일 수 있습니다.
  totals 는 원화 종목의 합계이고, 달러 합계는 usdTotals(purchase, evaluation, profit)에 따로 옵니다. 미국 종목이 있으면 totals.profitRate 는 null 입니다.
- orders, fills, order-status: 미국 종목의 주문도 같이 나오고 그 줄에 currency "USD" 가 붙습니다. fills 는 주문을 넣은 한국 날짜로 봅니다.
  밤 12시 전에 넣은 주문이 그 뒤에 체결됐으면 fills --date 로 주문한 날짜를 넣어야 나옵니다.
- 주문: 수량은 정수입니다 (1주 미만의 소수점 주문과 금액으로 사는 주문은 없습니다). 유형은 me 의 features.order 에 있는 값입니다.
  지정가의 가격은 달러이고 1달러 이상이면 소수 둘째 자리까지, 1달러 미만이면 넷째 자리까지입니다. 그보다 자세한 가격은 400 입니다.
  미국 장이 열리지 않은 시간에 넣은 주문을 증권사가 거절하는지 받아 두는지는 확인하지 않았습니다. 결과의 outcome, fill, error 로 판단하고 order-status 로 확인하세요.
- 정정(modify): 미국 종목은 가격만 바꿉니다. 수량에는 그 주문의 원래 주문 수량(orders 나 order-status 의 orderQty)을 그대로 넣으세요. 다른 수량은 400 입니다 (아무것도 보내지 않음).
  수량을 바꾸려면 취소한 뒤 새로 주문합니다. 취소(cancel)는 남은 수량 전부입니다.
- 미국 종목에 없는 것: 지수(index 는 001, 101 만 됩니다. 미국 지수는 없습니다), 환율, 순위. stock 의 상한가·하한가, 250일 고저, 시가총액, PER 같은 값은 null 입니다.

### 시세·종목 (권한 info)
python3 stock_openapi_gw.py stock 005930                종목 기본정보
python3 stock_openapi_gw.py search 삼성전자              종목 이름(일부)이나 6자리 코드로 종목코드 찾기 (최대 20개)
python3 stock_openapi_gw.py profile 005930              종목 상장 정보 (시장, 상태, 감리구분, 상장주식수 등)
python3 stock_openapi_gw.py chart 005930 day            일봉 (week, month, year 도 같음. --count N 최대 500, --date YYYYMMDD)
python3 stock_openapi_gw.py chart 005930 minute 5       5분봉 (minute 단위 1,3,5,10,15,30,45,60 / tick 단위 1,3,5,10,30)
python3 stock_openapi_gw.py orderbook 005930            호가 10단계
python3 stock_openapi_gw.py index 001                   업종 지수 (001 코스피, 101 코스닥)
python3 stock_openapi_gw.py index 001 day               업종 지수 차트 (day, 또는 minute 단위)
python3 stock_openapi_gw.py strength 005930 [day]       체결강도 추이 (기본 시간별, day 는 일별)
python3 stock_openapi_gw.py after-hours 005930          시간외단일가 시세와 호가
python3 stock_openapi_gw.py short 005930 [시작일] [종료일]   공매도 추이 (기본 최근 30일)
python3 stock_openapi_gw.py credit 005930               신용융자 매매 동향 (--date)
python3 stock_openapi_gw.py probe                       증권사 접속 상태 확인 (토큰 만료 시각, 같은 키로 두 접속. 주문 없음, 약 3초)

### 수급·순위·테마·업종·ETF (권한 info)
python3 stock_openapi_gw.py investors 005930            종목별 투자자 일별 순매수 (--date YYYYMMDD, --by qty 는 수량, --count N)
python3 stock_openapi_gw.py investors-total 005930 20261101 [20261211]   기간 합계 투자자별 순매수 (--by qty)
python3 stock_openapi_gw.py market-investors foreign    장중 투자자별 매매 종목 (foreign, institution, trust, insurance, bank, pension, government, corp. --market)
python3 stock_openapi_gw.py rank change                 순위 (--market all|kospi|kosdaq, --direction up|down, --count N 최대 100)
  종류: change(등락률), volume(거래량), amount(거래대금), surge(거래량 급증), expected(예상체결 등락률), credit(신용비율),
  after-hours(시간외단일가 등락률), after-market(애프터마켓 등락률), foreign·institution(외국인·기관 순매수, down 은 순매도),
  investor(투자자별 순매수, --investor pension 등), streak(기관·외국인 연속 순매수, 코스피·코스닥만).
  volume, amount, credit, streak 은 --direction 을 받지 않습니다.
python3 stock_openapi_gw.py themes [이름]               테마 목록 (--code 005930 은 그 종목의 테마, --days N 은 N일 수익률 순)
python3 stock_openapi_gw.py theme 319                   테마 구성 종목 (themes 결과의 code)
python3 stock_openapi_gw.py sectors [kospi|kosdaq]      업종 지수 전체
python3 stock_openapi_gw.py sector 013                  업종에 속한 종목 시세 (sectors 결과의 code)
python3 stock_openapi_gw.py sector-investors [kospi|kosdaq]   업종별 투자자 순매수 (--date, --by qty)
python3 stock_openapi_gw.py etf 069500 [보기]           ETF (info, returns, daily, intraday, trades, investors, intraday-investors, nav)
python3 stock_openapi_gw.py etf list                    전체 ETF 시세 (--count N)

### 뉴스 (권한 info)
python3 stock_openapi_gw.py news [검색어]               뉴스 목록 (--code, --date, --press 언론사 코드). 증권사 한도가 초당 1회라 연달아 부르면 기다립니다
python3 stock_openapi_gw.py news-detail ID              뉴스 본문 (news 결과의 id)

### 내 계좌·기록
계좌 (권한 balance)
python3 stock_openapi_gw.py balance                     잔고
python3 stock_openapi_gw.py cash                        예수금
python3 stock_openapi_gw.py history 20261101 [20261211] 위탁종합거래내역 (--type all|trade|buy|sell|cash|deposit|withdraw)
python3 stock_openapi_gw.py pnl 20261101 [20261211]     실현손익: 합계, 일별, 종목별 (--code 005930 은 그 종목만: 계좌 전체 합계 totals, days 는 빠지고 null)
python3 stock_openapi_gw.py pnl-today 005930            오늘 그 종목의 실현손익 상세
python3 stock_openapi_gw.py journal [20261120]          매매일지 (기본 오늘, 최근 2개월까지)
지난 거래(fills --date, history)를 얼마나 거슬러 볼 수 있는지는 증권사마다 다르고, 아직 확인하지 않았습니다.
history 는 결제(D+2) 기준이라 최근 거래가 늦게 나올 수 있다는 사용자 보고가 있습니다. 비어 있으면 그렇게 알려 주세요.

주문 내역 (권한 balance, buy, sell 중 하나)
python3 stock_openapi_gw.py orders                      미체결 주문
python3 stock_openapi_gw.py fills                       오늘 체결된 주문
python3 stock_openapi_gw.py fills --date 20261201       그날 체결 (증권사에 따라 체결 하나하나가 한 줄(체결번호 fillNo 포함)이거나, 체결이 있는 주문 하나가 한 줄)
python3 stock_openapi_gw.py order-status 0000123 005930 주문 하나가 체결됐는지 (주문번호, 종목코드)

### 주문 (매수는 권한 buy, 매도는 권한 sell)
python3 stock_openapi_gw.py available 005930 buy 75000  주문가능금액 (sell 로 보면 권한 sell)
python3 stock_openapi_gw.py buy 005930 10               시장가 매수 미리보기 (주문은 안 나감)
python3 stock_openapi_gw.py buy 005930 10 75000         지정가 매수 미리보기
python3 stock_openapi_gw.py buy 005930 10 75000 --type limit-ioc   지정가(IOC). --type best, best-ioc 는 최유리지정가 (가격 없이). 되는 유형은 me 의 features.order 에 있는 값입니다.
python3 stock_openapi_gw.py buy 005930 10 --confirm [--wait 20]   실제 주문: 사용자가 미리보기를 승인한 뒤에만 (체결을 최대 --wait 초 기다림)
python3 stock_openapi_gw.py sell 005930 10 [가격] [--confirm] [--wait 20]   매도 (매수와 같은 방식)
python3 stock_openapi_gw.py buy 005930 10 75000 --confirm --confirm-high-value   고액 주문 확인을 받고 다시 보낼 때 (매수·매도·정정. 아래 "증권사에 따라 다른 주문 규칙")
python3 stock_openapi_gw.py cancel 0000123 005930 [수량] [--confirm]      주문 취소 (권한 buy 나 sell. 수량 없으면 남은 수량 전부. 남은 수량 전부만 되는 증권사도 있습니다)
python3 stock_openapi_gw.py modify 0000123 005930 수량 가격 [--confirm]   주문 정정 (권한 buy 나 sell. 수량의 뜻은 증권사마다 다릅니다: 아래 "증권사에 따라 다른 주문 규칙")

주문은 반드시 두 단계로 합니다. 사용자가 수량을 말하지 않았으면 그 전에 몇 주인지 먼저 물어봅니다.
1. --confirm 없이 실행하면 미리보기만 돌아오고 주문은 나가지 않습니다 ("preview": true).
2. 미리보기 내용(계좌번호, 종목, 수량, 주문 유형 typeName, 가격, 모의/실전)을 사용자에게 보여 주고 승인을 받은 뒤에만
   같은 종목·수량·가격에 --confirm 을 붙여 다시 실행합니다.
취소(cancel)와 정정(modify), 예약(reserve-buy, reserve-sell, reserve-cancel)도 같습니다: --confirm 없이 미리보기 → 사용자 승인 → 같은 값에 --confirm.
같은 매수·매도(종목·수량·유형·가격)를 10초 안에 다시 --confirm 하면 중계 서버가 증권사에 보내지 않고 막습니다 (409). 예약 매수·매도도 같습니다.

주문 결과 "outcome":
- "accepted": 접수됨. orderNo 가 주문번호입니다. 예약은 orderNo 대신 seq(예약번호)와 registeredDate 가 옵니다.
- "rejected": 증권사가 거절. error 문장을 전해 주세요.
- "unknown": 응답을 못 받아 접수 여부를 모릅니다. 절대 바로 다시 주문하지 말고,
  잔고를 확인한 뒤 다시 주문할지 사용자에게 물어보세요.
  orders(미체결), fills(오늘 체결) 로도 들어갔는지 확인할 수 있습니다. 예약은 reserved 로 확인합니다.

체결 확인: 매수·매도를 --confirm 으로 보내면 중계 서버가 체결을 최대 --wait 초(기본 20, 0~45) 기다렸다가 "fill" 로 같이 답합니다.
다 체결되면 바로 답하므로 시장가는 보통 곧바로 끝납니다. 기다리는 동안 주문을 다시 보내지 않습니다.
이것은 요청 하나 안에서 기다리는 것일 뿐, 나중에 체결을 먼저 알려 주는 알림(push)이 아닙니다.
키 하나에 실시간 접속 하나만 허용하는 증권사가 있습니다. 같은 키로 다른 프로그램이 실시간 접속 중이면 체결을 기다리는 동안 그 접속이 끊기고, 반대로 그 프로그램이 접속하면 이쪽은 조회로 확인합니다.
--wait 0 이면 예전처럼 몇 초만 조회해서 확인합니다 (이때 source 는 없거나 "poll" 입니다).
- "filled": 체결됨. filledQty(주), filledPrice(원. 미국 종목은 달러)
- "partial": 일부만 체결. filledQty 만큼 체결, remainingQty 는 아직 대기
- "open": 아직 체결 안 됨 (호가에서 대기 중)
- "notFound": 미체결·체결 목록에서 아직 못 찾음. 증권사 목록에 늦게 나타날 수 있으니 잠시 뒤 order-status 나 fills 로 다시 확인하세요.
- "rejected": 접수된 뒤 증권사(거래소)가 거부했습니다. 체결되지 않았습니다. reason(거부 사유)을 그대로 전하세요. 취소할 주문이 남아 있지 않으니 cancel 을 권하지 마세요.
- "unknown": 확인하다 오류가 남 (error). 주문 자체는 접수된 것입니다. 위 outcome 의 "unknown"(접수 여부를 모름)과 다른 뜻입니다.
- "canceled": 취소된 주문입니다. filledQty 가 0 보다 크면 그만큼은 체결된 것입니다.
- "replaced": 정정되어 끝난 원래 주문입니다. 살아 있는 주문은 정정할 때 받은 새 주문번호입니다.
"partial" 인데 remainingQty 가 0 이면 중계 서버가 일부만 체결되고 끝난 주문으로 보여 주는 것입니다. 이 주문에는 cancel 을 권하지 마세요. 체결되지 않은 수량을 새로 주문하기 전에는, 남은 수량이 더 이상 대기 중이 아닌지 사용자에게 증권사 앱에서 먼저 확인받으세요.
"rejected" 에 reason 없이 brokerStatus(증권사 상태 글자)가 같이 오는 증권사가 있습니다. 그런 증권사는 order-status 에도 같은 상태 글자를 씁니다.
fill.source 는 어떻게 확인했는지입니다: "realtime" 은 증권사의 실시간 체결 통보로, "poll" 은 미체결·체결 목록 조회로 확인한 것입니다
(실시간 접속이 안 됐거나, 기다리는 동안 그 주문의 통보가 없었거나, 취소 통보라 수량을 목록으로 다시 본 경우). 어느 쪽이든 결과는 같은 뜻입니다.
"filled" 여도 filledQty 를 주문 수량과 비교해서 알려 주세요. 일부만 체결되고 나머지가 취소된 주문이 "filled" 로 나오는 증권사가 있습니다.
IOC 주문(limit-ioc, best-ioc)은 바로 체결되지 않은 수량이 자동으로 취소되어 미체결 목록에 남지 않습니다.
"notFound" 를 "체결 안 됨" 으로 단정하지 말고, 그대로 알린 뒤 order-status 나 fills 로 확인하세요. 확인되기 전에는 다시 주문하지 마세요.
"partial" 이나 "open" 처럼 filled 가 아니면 사용자에게 그대로 알리고, 나중에 order-status 주문번호 종목코드 로 다시 확인하거나 cancel 로 취소할지 물어보세요.
끝난 주문("canceled", "rejected")과 중계 서버가 끝난 주문으로 보여 주는 remainingQty 가 0 인 "partial" 은 cancel 이 400 으로 거절될 수 있으니 권하지 마세요. cancel 은 remainingQty 가 남은 "open", "partial" 에만 권합니다.
나중에 체결을 확인하는 방법은 order-status(주문 하나), orders(미체결), fills(오늘 체결) 입니다.
order-status 가 오늘 것만 봐서 지난 날 주문이 notFound 로 나오는 증권사가 있습니다. 지난 날 체결은 fills --date YYYYMMDD 로 봅니다.

### 증권사에 따라 다른 주문 규칙
아래는 일부 증권사에만 해당합니다. 어느 증권사인지 몰라도 되게, 서버의 답(me 결과, 미리보기의 message, error 문장, 결과의 칸)으로 판단하세요.
- 실제 주문: me 의 mode 가 "real" 이면 모든 주문이 실제 주문입니다. 미리보기를 보여 줄 때마다 실제 주문이라고 말하세요 (미리보기의 message 에 적혀 오기도 합니다).
- 주문 유형(order)은 me 의 features.order 에 있는 값만 됩니다. features 가 false 인 기능은 501 입니다 ("안 되는 것").
- 고액 주문: 증권사가 고액 주문이라 확인이 필요하다며 거절하면, 중계 서버는 422 "rejected" 로 답하고 접수된 것은 없습니다.
  error 문장을 전하고, 주문 금액을 사용자에게 확인받은 뒤에만 같은 내용에 --confirm-high-value 를 붙여 (본문 "confirmHighValue": true) 다시 보내세요.
  매수·매도·정정에 씁니다. 사용자가 금액을 확인하기 전에는 붙이지 마세요.
  매수·매도는 같은 주문을 10초 안에 다시 보내면 409 로 막힙니다 (증권사에 가지 않음). 이렇게 앞 요청이 422 로 거절되어 접수된 것이 없을 때에만, 10초 넘게 기다렸다가 한 번만 다시 보내세요. 되풀이해서 보내지 마세요.
  그 밖의 409 는 앞 주문이 들어갔는지부터 확인합니다 ("오류와 대처" 의 409).
- 취소(cancel): 수량을 빼거나 0 으로 보내면 어느 증권사든 남은 수량 전부를 취소합니다. 주문 전체만 취소할 수 있는 증권사가 있어, 일부 수량의 취소는 400 으로 거절될 수 있습니다 (아무것도 보내지 않음). 그때는 전부 취소할지 사용자에게 물어보세요.
- 정정(modify): 가격을 바꿀 때만 쓰고, 수량에는 그 주문의 남은 수량(orders 나 order-status 의 remainingQty)을 넣으세요. 수량의 뜻이 증권사마다 달라 (정정할 수량이거나, 정정 후 주문 수량) 다른 값을 넣으면 뜻하지 않은 수량이 될 수 있고, 0 은 받지 않는 증권사가 있습니다.
  수량도 바꾸려면, 미리보기의 message 가 정정 후 주문 수량을 숫자로 말할 때만 정정으로 하고, 아니면 남은 수량을 취소한 뒤 새로 주문하세요.
  remainingQty 가 null 이면 order-status 로 다시 확인하고, 그래도 null 이면 정정하지 말고 사용자에게 알린 뒤 취소하고 새로 주문할지 물어보세요.
  미리보기의 message 는 사용자에게 그대로 보여 주고 승인받으세요.
  일부라도 체결된 주문(또는 체결 수량을 확인하지 못한 주문)의 정정을 400 으로 거절하는 증권사가 있습니다. 아무것도 보내지 않은 것이니, 남은 수량을 취소한 뒤 새로 주문하세요.
- 취소·정정이 접수되면 orderNo(새 주문번호, 취소·정정 요청의 번호)가 오고, 증권사에 따라 originalOrderNo(원래 주문번호)가 같이 옵니다. 온 번호는 모두 사용자에게 보여 주세요.
  originalOrderNo 가 같이 왔으면 이렇게 확인합니다.
  취소: 결과는 원래 주문번호(originalOrderNo)로 order-status 에서 확인합니다.
  정정: 받아들여졌는지는 원래 주문번호로 order-status 에서 확인합니다 (받아들여지면 원래 주문이 "replaced" 가 됩니다). 받아들여진 뒤의 체결 확인, order-status, 취소는 새 주문번호(orderNo)로 합니다.
  결과 message 에 증권사가 거부하면 원래 상태로 돌아간다고 적혀 와도, 원래 주문이 지금 어떤 상태인지는 원래 주문번호의 order-status 결과로만 판단하세요.
- order-status 에서 "rejected" 이고 filledQty 가 null 이면 증권사가 거부한 취소·정정 요청의 기록입니다. 원래 주문이 지금 어떤 상태인지는 원래 주문번호로 order-status 를 다시 보고 그 결과로만 판단하세요.
- error 가 주문(또는 취소 요청, 정정 요청)을 "보내지 않았습니다" 라고 말하는 422 는 중계 서버가 토큰을 받지 못했거나, 주문할 계좌를 정하지 못했거나, 앞선 주문 요청이 밀려 제때 보내지 못한 것입니다.
  접수된 것은 없으니 (취소·정정이면 원래 주문은 그대로), 원인을 사용자에게 알리고 다시 확인받고 보내도 됩니다.
  매수·매도는 같은 주문을 10초 안에 다시 보내면 409 로 막히니 (증권사에 가지 않음), 다시 보낼 때는 10초 넘게 기다렸다가 보내세요. 접수된 것이 없다는 이 422 를 받았을 때에만 그렇게 합니다.

### 예약주문 (예약 매수·매도는 권한 buy·sell)
python3 stock_openapi_gw.py reserve-buy 005930 10 [가격] [--confirm]    예약 매수 (가격 없으면 시장가, 있으면 지정가)
python3 stock_openapi_gw.py reserve-sell 005930 10 [가격] [--confirm]   예약 매도
python3 stock_openapi_gw.py reserve-cancel 예약번호 등록일 주문일 [구분] [--confirm]   예약 취소 (권한 buy 나 sell. reserved 결과의 seq, registeredDate, orderDate, kind)
python3 stock_openapi_gw.py reserved [주문일]           예약주문 내역 (권한 balance, buy, sell 중 하나. 주문일 없으면 오늘 등록한 예약, 있으면 그 주문일의 예약)
python3 stock_openapi_gw.py reserved --registered 20261209   그 등록일에 등록한 예약 (이전에 등록한 예약을 취소하려고 seq, registeredDate 를 볼 때. 주문일과 같이는 못 씀)
증권사는 예약을 16:00~다음 거래일 07:30 에 받고, 받은 뒤 처음 열리는 장 시작 전(08:20 무렵)에 주문으로 보냅니다. 거래일 07:30 전에 넣으면 그날 아침에 나갑니다.
예약의 "accepted" 는 예약이 등록됐다는 뜻일 뿐입니다. 잔고·주문가능금액은 주문이 나갈 때 확인돼 거부될 수 있으니, 주문이 나간 뒤 reserved 주문일 로 결과를 확인하세요.
예약을 넣은 직후 들어갔는지는 reserved (주문일 없이) 로 봅니다. 오늘 등록한 예약만 나옵니다.
reserve-cancel 에 필요한 값(seq, 등록일, 주문일)은 reserved 결과에서 가져옵니다. 이전 날 등록한 예약이면 reserved --registered 등록일 결과에서 가져옵니다.
등록일을 모르면 사용자에게 물어보고, 그래도 모르면 이전 날을 하루씩 reserved --registered 로 찾아보세요. 증권사 한도가 초당 1회라 연달아 부르면 1초 남짓씩 기다립니다.
reserved 주문일 결과의 줄은 registeredDate 가 null 이라 그 값으로는 예약 취소를 못 합니다 (보기만).
reserve-cancel 미리보기에는 취소할 예약(reservation: 종목, 수량, 가격, 상태)이 같이 옵니다. 사용자에게 보여 주고 승인받으세요. reservation 이 null 이면 번호와 등록일을 다시 확인하게 하세요.
미리보기에 lookupError 가 있으면 예약 목록을 못 본 것입니다. 사용자에게 번호와 등록일을 직접 확인받은 뒤 진행하세요.

### 조건검색 (권한 condition)
python3 stock_openapi_gw.py conditions                  내 조건식 목록
python3 stock_openapi_gw.py condition-search 0          조건식 seq 로 지금 시점 종목 검색 (search 는 종목 이름 검색입니다)
결과의 changes 는 이 중계 서버가 마지막으로 같은 조건을 검색한 때와 비교한 것입니다 (since: 그때 시각, entered: 새로 들어온 종목, exited: 빠진 종목). 서버가 다시 시작되면 null 입니다. 실시간 알림이 아니라 물어볼 때 비교합니다.
결과가 잘려(truncated) 있으면 비교하지 않고 changes 는 null, changesNote 에 이유가 옵니다.

### 브리핑 (예약 기능이 있는 에이전트)
사용자가 "매일 아침 8시 43분에 브리핑해 줘" 처럼 시각을 정하면, 당신 플랫폼의 예약 기능으로 그 시각에 조회해서 알려 줍니다.
이 서버는 정해진 시각에 먼저 알려 주지 않습니다 (실시간 알림 없음). 예약 기능이 없는 플랫폼이면 할 수 없다고 말하세요.
- 시각은 한국 시간으로 확인받고, 무엇을 넣을지와 관심 종목은 사용자에게 물어 정합니다. 짐작해서 정하지 마세요.
- 예약으로 도는 실행에서는 조회만 합니다. --confirm 을 붙인 명령(매수, 매도, 취소, 정정, 예약주문)은 절대 보내지 마세요.
  주문은 사용자가 대화에서 미리보기를 보고 승인했을 때만 넣습니다. 브리핑에서 주문을 권하게 되어도 미리보기까지만 보여 줍니다.
- 실행할 때마다 me 부터 부르고 (stock_openapi_gw.py 가 없으면 먼저 다시 받습니다), 브리핑에도 계좌번호를 적습니다.
- 흔히 넣는 조회: index 001, index 101 (코스피, 코스닥), 관심 종목마다 stock 종목코드, balance (잔고), orders (미체결).
  me 의 features 가 true 인 것만 넣습니다. 수급(investors, market-investors), 순위(rank), 뉴스(news), 예수금(cash)이 false 면 브리핑에 넣지 말고, 물으면 없다고 말하세요.
- 값이 null 이거나 조회가 실패한 항목은 그렇다고 그대로 적고, 지난 브리핑의 값이나 짐작한 값으로 채우지 마세요.

### 종료 코드
종료 코드: 0 성공, 1 서버가 거절(출력된 error 를 사용자에게 그대로 전함), 2 사용법·비밀 값 문제, 3 접속 실패, 또는 --confirm 명령에 outcome 없는 5xx 응답 (--confirm 명령에서 3 이면 접수 여부를 모르는 것이니 다시 보내지 말고 orders, fills, balance 로 먼저 확인. 예약은 reserved 로 확인). code 가 "NOT_SUPPORTED" 인 답은 501 이어도 1 입니다: 그 증권사에 없는 기능이나 값이라 중계 서버가 아무것도 보내지 않은 답입니다.


## 안 되는 것

아래는 이 서버로 할 수 없습니다. 사용자가 요청하면 안 된다고 말하고, 우회해서 시도하지 마세요.
- 증권사에 없는 기능: me 의 features 가 false 인 기능은 그 사용자의 증권사에 없습니다. 부르면 501 (code "NOT_SUPPORTED") 이고 아무것도 보내지 않습니다. 다른 명령으로 흉내 내지 마세요.
- 실시간 알림(push): 체결, 조건 편입, 시세 변화를 먼저 알려 주지 못합니다. 사용자가 물어볼 때 orders, fills, order-status, condition-search 로 그 시점을 조회할 뿐입니다.
- 기간 예약주문, 조건부지정가 예약: 예약은 일반 예약(지정가, 시장가)만 새로 넣을 수 있습니다.
- 거래소 고르기: 주문이 나갈 거래소를 정하는 값은 없습니다. 어느 거래소로 나가는지는 증권사와 그 계좌의 설정을 따릅니다.
- 신용·대주 주문: 현금 매수·매도만 됩니다. 신용매수, 신용매도, 대주 주문은 없습니다.
- 해외주식, 선물옵션: 주식만 됩니다. 해외주식은 me 의 usFeatures 에 있는 기능의 미국 종목만 되고 ("2. 사용" 의 "미국 종목"), 그 밖의 나라는 안 됩니다.
- 증권사 API 직접 부르기: 증권사의 API 번호나 주소를 직접 부르지 말고 이 문서의 명령만 쓰세요.
- 이 문서의 명령에 없는 기능은 없다고 말하세요. 없는 명령이나 API 주소를 짐작해서 부르지 마세요.


## 오류와 대처

실패하면 stock_openapi_gw.py 가 종료 코드와 error 문장을 줍니다. error 문장은 사용자에게 그대로 전하세요.
- 종료 코드 2, 알 수 없는 명령: 예전 클라이언트이거나 사용법이 틀린 것입니다. curl -fsSLO ${origin}/stock_openapi_gw.py 로 다시 받고 사용법을 확인하세요.
- 400: 입력이 틀렸습니다 (날짜는 YYYYMMDD, 종목코드 6자리나 usFeatures 에 있는 기능의 미국 티커, 수량 등). error 가 어느 값인지 알려 주니 고쳐서 다시 부르세요.
  me 가 400 이면 통합 키 형식이 틀린 것이니 입력 화면을 다시 띄웁니다.
- 401: 통합 키가 틀렸거나 무효입니다. 입력 화면을 다시 띄워 넣게 하고, 그래도 안 되면 운영자에게 새 초대 링크를 받습니다.
  운영자가 증권사를 바꿨다면 예전 통합 키는 401 입니다. 메일로 오거나 운영자가 전해 준 새 증권사의 키 입력 링크에서 통합 키를 새로 만들어야 합니다.
- 403: error 문장을 사용자에게 그대로 전하고, 이유에 맞게 안내하세요. 다른 명령으로 돌려 하지 마세요.
  - "이 계정에는 ... 권한이 없습니다": 그 기능의 권한이 없습니다. me 의 permissions 를 보여 주고 운영자에게 권한을 요청하라고 안내하세요.
  - 고지 동의가 필요함 ("책임 고지 동의가 필요합니다", "매수가 막혔습니다"): 메일로 받은 동의 링크에서 사용자가 직접 동의해야 합니다.
    고지가 바뀐 뒤 14일이 지나면 매수·예약 매수만 막히고 조회·매도·취소는 계속 됩니다. 동의 링크를 잃었다면 운영자에게 동의 메일을 다시 요청하라고 하세요.
  - 사용 정지 ("사용이 정지된 계정입니다"): 운영자에게 문의하라고 안내하세요.
  - "등록된 ... 와 다릅니다": 이 통합 키에 묶인 증권사 키와 다른 키입니다. 키를 바꿨다면 운영자에게 키 묶음 해제를 요청하라고 안내하세요.
  - "이미 다른 사용자에게 등록되어 있습니다": 이 증권사 키가 다른 사용자에게 묶여 있습니다. 다른 키로 다시 해 보지 말고, 본인 키가 맞다면 운영자에게 문의하라고 안내하세요.
  - "이 계정의 증권사는 이 서버에서 쓸 수 없습니다": 운영자에게 문의하라고 안내하세요.
- 주문 요청(buy, sell, cancel, modify, reserve-*)에 401 이나 403 이 오면 그 요청은 증권사에 보내지 않았습니다 (통합 키가 무효이거나, 사용이 정지됐거나, 증권사가 바뀐 경우 등). 이미 넣은 다른 주문이 멈추거나 취소된다는 뜻은 아닙니다.
- notice 필드: 어떤 응답에든 notice 가 있으면 그 문장을 사용자에게 그대로 전하세요 (책임 고지가 바뀌었으니 메일의 동의 링크에서 다시 동의하라는 안내입니다). 하던 일은 그대로 이어서 합니다.
- 종료 코드 1, 422: 증권사가 거절했습니다. error 를 그대로 전합니다. 주문이면 "rejected" 이니 접수되지 않은 것입니다.
- 503: 증권사가 답하지 않았습니다 (시간 초과, 접속 실패, 거절이 아닌 증권사 서버 오류). 조회는 조금 뒤 다시 해 보세요. 주문 중이었다면 다시 보내지 말고 먼저 확인하세요.
- 409: 같은 주문·예약을 10초 안에 다시 보내 막혔습니다. 증권사에는 가지 않았습니다. 앞 주문이 들어갔는지 order-status, orders, fills (예약은 reserved) 로 먼저 확인하세요.
- 501, code "NOT_SUPPORTED": 그 사용자의 증권사에 없는 기능입니다 (error 에 기능 이름이 나옵니다). 중계 서버가 아무것도 보내지 않았습니다. 없다고 그대로 말하고, 다른 명령을 엮어 흉내 내지 마세요. 400 에 code "NOT_SUPPORTED" 와 allowed 가 오면 이 서버가 아는 값이지만 그 증권사가 받지 않는 값입니다 (allowed 가 되는 값. 주문이면 미리보기부터 다시 하고 사용자에게 확인받으세요).
- "outcome": "unknown" (HTTP 500, 또는 종료 코드 3): 접수 여부를 모릅니다. 절대 다시 보내지 마세요. orders, fills, balance (예약은 reserved) 로 먼저 확인하고, 다시 주문할지 사용자에게 물어보세요.
- 중계 서버가 쓰지 않은 응답 (Cloudflare 의 오류 "cloudflare_error": true, HTTP 502, 504, 520~527, HTML 페이지, "Bad gateway"·"retryable" 같은 글): 중계 서버의 답이 아닙니다. 중계 서버는 502, 504 로 답하지 않습니다.
  --confirm 으로 보낸 주문(buy, sell, cancel, modify, reserve-*)이었다면 "접수 여부를 모릅니다" 와 같습니다. 다시 시도해도 된다(retryable)고 적혀 있어도 절대 다시 보내지 마세요. 위처럼 먼저 확인하고 사용자에게 물어보세요. 조회였다면 잠시 뒤 다시 해 보세요.
- "notFound": 체결 안 된 것이 아니라 아직 못 찾은 것일 수 있습니다. 잠시 뒤 order-status 나 fills 로 다시 확인하고, 그 전에는 다시 주문하지 마세요.
- 결과가 비어 있음: 비었다고 그대로 알리고 날짜와 기간이 맞는지 확인하세요. history 는 결제(D+2) 기준이라 최근 거래가 늦게 나올 수 있습니다.
- truncated: true: 많아서 일부만 가져온 것입니다. 목록이 잘렸다고 알려 주세요.
- outcome 이 없는 500: 중계 서버 오류입니다. 조회는 잠시 뒤 한 번 다시 해 보고, 계속되면 운영자에게 알리세요. 주문 중이었다면 다시 보내지 말고 먼저 확인하세요.
- 느림: news, reserved 는 증권사 한도가 초당 1회라 연달아 부르면 1초 남짓 기다립니다. 오류가 아닙니다.


## 3. 결과 해석 (참고용. 직접 호출하지 말고 stock_openapi_gw.py 를 쓰세요)

기본 주소: ${origin}/api
인증: Authorization: Bearer <통합 키>  (접속 토큰과 증권사에서 받은 키를 점으로 이어 붙인 한 값. 접속 토큰은 kgw_ 로 시작)
응답은 JSON 입니다. 실패하면 {"error": "..."} 가 오고, 권한이 없는 기능은 403 이 옵니다. 그 증권사에 없는 기능은 권한이 있든 없든 501 (code "NOT_SUPPORTED") 입니다.
책임 고지가 바뀌어 다시 동의해야 하는 사용자의 응답에는 "notice" 문장이 같이 옵니다 (성공·오류 모두). 사용자에게 그대로 전하세요.

GET /api/me
→ {"name", "mode": "mock"(모의투자)|"real"(실전), "permissions": [...], "accounts": ["계좌번호", ...] 또는 null, "features": {...}, "usFeatures": [...]}
  accounts 는 이 통합 키에 연결된 계좌번호입니다. 여러 개면 첫 번째가 주문·잔고에 쓰는 계좌입니다. 쓸 계좌를 정할 수 없거나 증권사가 거절하면 null 이고 "accountsError" 에 이유가 옵니다.
  features 는 그 사용자의 증권사에서 되는 기능입니다 (위 "되는 기능" 표의 기능 이름). 증권사 이름은 me 에 없습니다.
  usFeatures 는 그 가운데 미국 종목(티커)을 받는 기능입니다. 비어 있으면 미국 종목은 안 됩니다.

아래 주소의 {종목코드}와 code 는 6자리 종목코드이고, usFeatures 에 있는 기능에서는 미국 티커(예: NVDA)도 됩니다.
미국 종목(티커)의 답은 금액이 달러이고 currency "USD" 가 같이 옵니다 (한 줄씩 오는 목록은 그 줄에). currency 가 없는 금액은 원입니다. 자세한 것은 2. 사용의 "미국 종목".

GET /api/stocks/{종목코드}
→ name, price(현재가, 원), change(전일대비), changeRate(%), volume, open/high/low,
  upperLimit/lowerLimit, high250/low250, marketCap(억원), per, pbr, eps, roe,
  sales(매출액), operatingProfit(영업이익), netIncome(당기순이익) (억원)

GET /api/stocks/search?q=이름
→ {"query", "items": [{code, name, market: "코스피"|"코스닥"|"ETF"}], "truncated"}
  이름 일부(대소문자 무시)나 6자리 코드. 똑같은 이름·코드가 앞에 오고 최대 20개, 더 있으면 truncated: true.
  usFeatures 에 search 가 있으면 q 가 미국 티커와 똑같을 때 그 종목이 맨 앞에 옵니다 (market 은 "NASDAQ", "NYSE", "AMEX" 또는 "US").

GET /api/stocks/{종목코드}/profile
→ code, name, market(시장 이름), state(종목 상태), auditInfo(감리구분), listedShares(상장주식수),
  listedDate(상장일 YYYYMMDD), lastPrice(전일종가), orderWarning(투자유의 구분, 증권사 값 그대로)

GET /api/stocks/{종목코드}/chart?period=tick|minute|day|week|month|year&unit=N&count=N&date=YYYYMMDD
→ {"code", "period", "unit", "rows": [...], "truncated"}  rows 는 최신 것부터, 수정주가 기준
  일·주·월·년: {date(YYYYMMDD), open, high, low, close, volume, amount(거래대금, 백만원)}
  틱·분: {time(YYYYMMDDHHMMSS), open, high, low, close, volume}
  unit 은 틱(1,3,5,10,30)·분(1,3,5,10,15,30,45,60) 에만, 기본 1. count 기본 60, 최대 500.
  date 는 기준일 (일·주·월·년은 없으면 오늘, 틱은 받지 않음). truncated: true 면 count 를 다 채우지 못하고 멈춘 것입니다.

GET /api/stocks/{종목코드}/orderbook
→ {"code", "time", "asks": [{price, qty}], "bids": [{price, qty}], "totalAskQty", "totalBidQty"}
  asks 는 매도호가(1호가 = 가장 싼 것부터), bids 는 매수호가(1호가 = 가장 비싼 것부터), 최대 10단계

GET /api/index/{001|101}   (001 코스피, 101 코스닥)
→ code, name, price(지수), change, changeRate(%), open/high/low, volume(천주), amount(백만원),
  rising, unchanged, falling, upperLimit, lowerLimit (종목 수)
GET /api/index/{001|101}/chart?period=day|minute&unit=N&count=N&date=YYYYMMDD
→ 주식 차트와 같은 모양 (값은 지수)

아래 시세 주소는 모두 권한 info 이고, me 의 features 가 true 인 것만 됩니다. count 는 기본 20, 최대 100. 목록은 최신 것부터, truncated 는 위와 같은 뜻입니다.
투자자 칸: individual(개인), foreign(외국인), institution(기관계), financialInvestment(금융투자), insurance(보험), investmentTrust(투신),
  otherFinance(기타금융), bank(은행), pensionFund(연기금 등), privateFund(사모펀드), government(국가), otherCorp(기타법인), domesticForeign(내외국인). 순매수, 음수 = 순매도
GET /api/stocks/{종목코드}/investors?date=YYYYMMDD&by=amount|qty&count=N
→ {"code", "by", "unit"(백만원 또는 주), "rows": [{date, price, change, changeRate, volume, amount(백만원), 투자자 칸}], "truncated"}
GET /api/stocks/{종목코드}/investors/total?from=YYYYMMDD&to=YYYYMMDD&by=amount|qty
→ {code, from, to, by, unit, 투자자 칸}  기간 합계
GET /api/market/investors?investor=foreign&market=all|kospi|kosdaq&count=N   (장중)
→ {"investor", "market", "rows": [{code, name, price, change, changeRate, volume, netAmount, buyAmount, sellAmount(백만원), netQty, buyQty, sellQty(주)}], "truncated"}
  sellAmount, sellQty 는 크기만(양수)이고, netAmount, netQty 는 부호 그대로입니다 (음수 = 순매도).
GET /api/stocks/{종목코드}/strength?period=time|day&count=N   (시간별 또는 일별)
→ {"code", "period", "rows": [{time 또는 date, price, change, changeRate, volume, accVolume, accAmount(백만원), strength(체결강도 %), strength5, strength20, strength60}], "truncated"}
GET /api/stocks/{종목코드}/after-hours
→ {code, time, price, change, changeRate, volume, asks: [{price, qty}], bids: [{price, qty}], totalAskQty, totalBidQty}  시간외단일가, 호가 최대 5단계
GET /api/stocks/{종목코드}/short?from=YYYYMMDD&to=YYYYMMDD
→ {"code", "from", "to", "rows": [{date, close, change, changeRate, volume, shortQty, shortQtyTotal(기간 누적), shortWeight(매매비중 %), shortAmount(천원), shortAvgPrice}], "truncated"}
GET /api/stocks/{종목코드}/credit?date=YYYYMMDD&count=N   (신용융자)
→ {"code", "date", "rows": [{date, price, change, volume, loanNew, loanRepaid, loanBalance, loanAmount, loanBalanceChange, supplyRate(공여율 %), balanceRate(잔고율 %)}], "truncated"}
  신규·상환·잔고·금액·대비는 증권사 명세상 백만원입니다.
GET /api/rankings/{종류}?market=all|kospi|kosdaq&direction=up|down&count=N
→ {"kind", "market", "direction", "rows": [{rank, code, name, ...}], "truncated"}  "unit" 이 있으면 금액 단위
  change: price, change, changeRate, volume, strength
  volume, amount: price, change, changeRate, volume, amount(백만원)
  surge(전일 대비): price, change, changeRate, prevVolume, volume, surgeQty, surgeRate(%)
  expected: price(예상체결가), basePrice, change, changeRate, volume(예상체결량)
  credit: price, change, changeRate, creditRate(%), volume
  after-hours: price, change, changeRate, volume, amount(백만원), dayClose(당일 종가), dayCloseChangeRate
  after-market: price, change, changeRate, volume, strength, volumeVsPrevDay, amount(백만원)
  foreign, institution: netAmount(천만원), netQty(천주). up = 순매수 상위, down = 순매도 상위
  investor(&investor=foreign|foreign-firms|financial|trust|other-finance|bank|insurance|pension|government|corp|institution):
    sellAmount(크기만, 양수), buyAmount, netAmount(백만원, 부호 그대로)
  streak(최근일, market 은 kospi 기본 또는 kosdaq): periodChangeRate, institutionStreakDays, institutionStreakAmount,
    foreignStreakDays, foreignStreakAmount, totalStreakDays, totalStreakAmount(백만원)
GET /api/themes?q=이름&code=005930&days=N&direction=up|down&count=N   (q 와 code 는 하나만)
→ {"days", "sort", "direction", "rows": [{code, name, stockCount, changeRate, rising, falling, periodReturn(%), mainStocks}], "truncated"}
  days 가 없으면 오늘 등락률 순, 있으면 days 동안의 수익률 순
GET /api/themes/{테마코드}?days=N
→ {code, days, changeRate, periodReturn, stocks: [{code, name, price, change, changeRate, volume, periodReturn}]}
GET /api/sectors?market=kospi|kosdaq
→ {"market", "rows": [{code, name, price(지수), change, changeRate, volume(천주), amount(백만원), rising, unchanged, falling, upperLimit, lowerLimit, listed}]}
GET /api/sectors/{업종코드}/stocks?count=N   (0·1·2 로 시작하는 3자리)
→ {"code", "rows": [{code, name, price, change, changeRate, volume, open, high, low}], "truncated"}
GET /api/sectors/investors?market=kospi|kosdaq&by=amount|qty&date=YYYYMMDD
→ {"market", "by", "unit"(억원 또는 천주), "date", "rows": [{code, name, price(지수), change, changeRate, volume, 투자자 칸}], "truncated"}
GET /api/etf/{종목코드}?view=...&count=N
  info(기본): {name, indexName(대상지수), etfTaxType, etnTaxType}
  returns: {indexCode, indexName, rows: [{period: 1w|1m|6m|1y, etfReturn(%), tradeReturn(%)}]}
  daily: rows [{date, price, change, changeRate, volume, nav, gapRate(괴리율 %), indexGapRate, trackingErrorRate, indexPrice, indexChange}]
  intraday: rows [{time, price, change, changeRate, volume, nav, amount, gapRate, trackingErrorRate, index, indexChange}]
  trades: rows [{time, price, change, volume, exchange}]
  investors: rows [{date, price, change, volume, foreignNetQty, institutionNetQty}]
  intraday-investors: rows [{price, change, volume, foreignNetQty}]
  nav: rows [{nav, navChange, navChangeRate, trackingErrorRate, gapRate, shares, basePrice, foreignQty}]
GET /api/etfs?count=N
→ {"rows": [{code, name, close, change, changeRate, volume, nav, trackingErrorRate, indexName, indexChangeRate}], "truncated"}
GET /api/news?q=검색어&code=005930&date=YYYYMMDD&press=N&count=N
→ {"rows": [{id, date, time, title, press, category, code, stockName, ad(광고 기사면 true)}], "truncated"}
  q 는 제목+내용 검색 (영문 40자, 한글 20자까지). press 는 언론사 코드 (예: 6 연합뉴스, 15 매일경제)
GET /api/news/{id}
→ {id, title, press, code, stockName, body(증권사가 준 본문 그대로, HTML 일 수 있음)}
  뉴스는 증권사 한도가 초당 1회라 같은 사용자의 호출을 1초 남짓 간격으로 차례로 보냅니다.
GET /api/probe/realtime   증권사 접속 상태 확인 (주문·조건검색 없음, 연 접속은 모두 닫음, 약 3초)
→ {"token": {issuedAt, expiresAt, expiresDt(증권사가 준 값 그대로)}, "register": {ok, returnCode, message, removed},
   "twoSessions": {firstLogin, secondLogin, firstClosed, firstError, firstMessages, waitedMs, explanation}, "explanation"}
  같은 키로 웹소켓을 하나 더 열므로 조건검색과 동시에 실행하지 마세요.

GET /api/balance
→ totals {purchase, evaluation, profit, profitRate, estimatedAssets}
  holdings [{code, name, qty, sellableQty, avgPrice, price, evalAmount, profit, profitRate}]
  truncated: true 이면 보유 종목이 많아 일부만 가져온 것입니다. 사용자에게 목록이 잘렸다고 알려 주세요.

GET /api/cash   (권한 balance)
→ {deposit(예수금), d1Deposit(D+1 추정예수금), d2Deposit(D+2 추정예수금), orderableCash(주문가능금액), withdrawable(출금가능금액)}

아래 내역 주소는 모두 권한 balance 이고, me 의 features 가 true 인 것만 됩니다. 금액은 원.
GET /api/history?from=YYYYMMDD&to=YYYYMMDD&type=all|trade|buy|sell|cash|deposit|withdraw
→ {"from", "to", "type", "rows": [{date, tradeNo, description(적요), kind, code, name, qty, unitPrice, amount, fee, tax, settlement(정산금액),
   cashBalance(예수금 잔고), fillDate(체결일), time}], "truncated"}  최근 거래부터
GET /api/pnl?from=YYYYMMDD&to=YYYYMMDD&code=005930   (합계·일별·종목별. 하루면 from = to)
→ {from, to, totals: {buyAmount, sellAmount, realizedPnl, fees, taxes}, days: [{date, 같은 칸}],
   stocks: [{date, code, name, qty, buyPrice(매입단가), sellPrice(체결가), realizedPnl, pnlRate(%), fees, taxes}], truncated}
  code 를 주면 그 종목의 stocks 만 오고 totals, days 는 null 이며 note 가 그렇게 알려 줍니다.
GET /api/pnl/today?code=005930 → {code, realizedPnl, rows: [stocks 와 같은 칸, date 없음]}
GET /api/journal?date=YYYYMMDD   (없으면 오늘, 최근 2개월까지)
→ {date, totals: {sellAmount, buyAmount, feesAndTaxes, settlement, pnl, pnlRate}, rows: [{code, name, buyAvgPrice, buyQty, sellAvgPrice, sellQty,
   feesAndTaxes, pnl, sellAmount, buyAmount, pnlRate}], truncated}
GET /api/reservations 오늘 등록한 예약 중 아직 주문으로 안 나간 것 (권한 balance, buy, sell 중 하나)
GET /api/reservations?registered=YYYYMMDD 그 등록일에 등록한 예약 중 아직 주문으로 안 나간 것 (예전 예약을 취소하려고 볼 때, date 와 같이 쓰면 400)
GET /api/reservations?date=YYYYMMDD 그날을 주문일로 한 예약 전체 (주문으로 나갔으면 orderNo)
→ {"date", "reservations": [{seq(예약번호), registeredDate(등록일, date 로 본 내역에서는 null), orderDate(주문일), requestedDate(신청일),
   kind(1 일반), kindName, side, code, name, qty, price(시장가면 null), typeName, filledQty, status(처리 내용), orderNo(주문으로 안 나갔거나 취소면 null)}], "truncated"}
  증권사 한도가 초당 1회라 연달아 부르면 1초 남짓 기다립니다.

GET /api/orders/open     → {"orders": [주문], "truncated"}   미체결
GET /api/orders/filled   → {"orders": [주문], "truncated"}   오늘 체결
  주문: {orderNo, code, name, side: "buy"|"sell", status(증권사 주문상태 글자 그대로), orderQty, orderPrice,
         filledQty, filledPrice, remainingQty, time(HHMMSS), originalOrderNo(정정·취소의 원주문, 없으면 null)}
GET /api/orders/filled?date=YYYYMMDD   지난 날짜 (date 가 오늘이면 위와 같음)
→ {"date", "totals": {buyAmount, sellAmount, amount}(약정금액, 원), "orders": [{orderNo, fillNo(체결번호), code, name, side, orderType,
   orderQty, orderPrice, filledQty, filledPrice, time(HHMMSS), originalOrderNo, exchange}], "truncated"}
  체결 하나가 한 줄인 증권사가 있습니다 (나눠 체결되면 여러 줄).
GET /api/orders/{주문번호}?code=005930
→ {orderNo, code, status: "open"|"partial"|"filled"|"notFound", orderQty, filledQty, remainingQty, filledPrice}
  status 가 이 넷뿐인 증권사가 있고, 더 많은 값과 brokerStatus 를 주는 증권사가 있습니다 (아래 "증권사에 따라 다른 값").
  세 주소 모두 권한 balance, buy, sell 중 하나.
GET /api/orders/available?code=005930&side=buy|sell&price=75000   (side=buy 는 권한 buy, sell 은 권한 sell)
→ {code, side, price, orderableCash(주문가능현금), deposit(예수금), d2Deposit, orderableQty(증거금 100% 기준 주문가능수량), withdrawable}
  미국 티커면 price 는 달러(소수)이고 답에 currency "USD" 가 옵니다.

POST /api/orders/buy, POST /api/orders/sell
본문: {"code": "005930", "qty": 10, "type": "market"}                 시장가
      {"code": "005930", "qty": 10, "type": "limit", "price": 75000}  지정가
      {"code": "NVDA", "qty": 1, "type": "limit", "price": 185.5}     미국 종목 (usFeatures 에 order 가 있을 때. price 는 달러, qty 는 정수). 미리보기와 결과의 order 에 currency "USD"
      type 은 그 밖에 "limit-ioc"(지정가 IOC, price 필요), "best"(최유리지정가), "best-ioc"(최유리지정가 IOC). me 의 features.order 에 있는 값만 됩니다
      실제 주문은 같은 본문에 "confirm": true
      "confirmHighValue": true = 고액 주문 확인 (증권사가 고액 주문이라 확인이 필요하다며 거절한 뒤, 사용자에게 금액을 확인받았을 때만. true, false 가 아니면 400)
      "waitSec": 0~45 정수 = 체결을 기다릴 최대 초 (없으면 0 = 몇 초만 조회. stock_openapi_gw.py 는 기본 20)
미리보기에는 "typeName"(주문 유형 한글 이름)도 옵니다.
접수되면 "fill": {status, filledQty, remainingQty, filledPrice, source} 가 같이 옵니다. source("realtime" 또는 "poll")는 waitSec 가 1 이상일 때 옵니다. 조회가 된 fill 이면 언제나 "poll" 이고 brokerStatus 를 같이 주는 증권사도 있습니다.
status 가 "rejected"(접수 뒤 거부)면 reason 이 같이 올 수 있습니다 (주지 않는 증권사도 있습니다). 확인하다 오류가 나면 {"status": "unknown", "error"}.
같은 주문을 10초 안에 다시 confirm 하면 409 와 error 가 옵니다 (증권사에 보내지 않음).

POST /api/orders/cancel   본문: {"orderNo": "0000123", "code": "005930", "qty": 0}                  (qty 0 이나 생략 = 남은 수량 전부)
POST /api/orders/modify   본문: {"orderNo": "0000123", "code": "005930", "qty": 0, "price": 74000}  (price = 새 가격)
  권한 buy 나 sell. "confirm" 없이는 미리보기만, "confirm": true 로 실제 전송. outcome 은 매수·매도와 같고, orderNo 는 새 주문번호입니다.
  증권사에 따라 취소는 남은 수량 전부만 되고 (qty 는 빼거나 0, 또는 남은 수량과 같게), 정정은 체결이 없는 주문만 되며 qty 가 정정 후 주문 수량(1 이상)이고 "confirmHighValue": true 도 받습니다.
  미국 종목의 정정은 가격만 바꿉니다: price 는 달러, qty 는 원래 주문 수량과 같아야 합니다.
  접수되면 orderNo(새 주문번호)가 오고, 증권사에 따라 originalOrderNo(원래 주문번호)가 같이 옵니다. 어느 번호로 확인하는지는 2. 사용의 "증권사에 따라 다른 주문 규칙" 을 보세요.

POST /api/reservations/buy (권한 buy), POST /api/reservations/sell (권한 sell)   (일반 예약만)
본문: {"code": "005930", "qty": 10, "type": "limit", "price": 75000} 또는 {"code": "005930", "qty": 10, "type": "market"}
  "confirm" 없이는 미리보기만. 접수되면 {"outcome": "accepted", "seq"(예약번호), "registeredDate", "message"} (orderNo 와 fill 없음).
  outcome 은 매수·매도와 같고, 같은 예약을 10초 안에 다시 confirm 하면 409.
POST /api/reservations/cancel   본문: {"seq": "0000003", "registeredDate": "20261211", "orderDate": "20261211", "kind": "1"}   (권한 buy 나 sell)
  값은 reserved(주문일 없이) 또는 reserved --registered 결과를 그대로 씁니다. "confirm" 없이는 미리보기만이고, 미리보기에는 "reservation": {code, name, side, qty, price, status}
  (그 등록일 목록에서 찾은 취소할 예약, 못 찾으면 null)가 같이 옵니다.

GET  /api/conditions                → {"conditions": [{"seq": "0", "name": "급등주"}, ...]}
POST /api/conditions/{seq}/search   → {"seq", "items": [{code, name, price, change, changeRate(%), volume}], "truncated", "changes"}
조건검색은 증권사의 PC 프로그램에 저장한 조건식으로 지금 시점을 한 번 검색합니다 (실시간 감시는 하지 않음).
truncated: true 이면 결과가 많아 일부만 가져온 것입니다.
changes: 첫 검색이거나 결과가 잘려 비교하지 않았으면 null (잘린 경우 changesNote 에 이유), 아니면 {"since": "2026-12-11 09:30:00 KST", "entered": [{code, name}], "exited": [{code, name}]} (마지막으로 같은 조건을 검색한 때와 비교).

증권사에 따라 다른 값 (증권사가 같은 뜻으로 주지 않는 값은 null 이고 중계 서버가 지어내지 않습니다. null 을 0 이나 다른 값으로 채우지 마세요. 아래는 일부 증권사에만 해당합니다)
- GET /api/stocks/{종목코드}: upperLimit, lowerLimit, high250, low250, marketCap, per, pbr, eps, roe, sales, operatingProfit, netIncome 이 언제나 null 인 증권사가 있습니다.
  그런 증권사는 open, high, low, volume 도 오늘(한국 날짜) 일봉이 아직 없으면 null 입니다 (장이 열리지 않은 날 등). change, changeRate 는 현재가 시각의 날짜로 고른 전일 종가와 비교한 값이라
  장이 열리지 않은 날에는 마지막 거래일의 전일대비이고, 전일 종가를 정할 수 없으면 null 입니다. 증권사의 종목 정보에 그 종목이 없으면 name 이 null 입니다.
- GET /api/stocks/{종목코드}/profile: state, auditInfo, listedShares, lastPrice, orderWarning 이 null 일 수 있습니다. market 은 코스피, 코스닥이나 미국 시장(NASDAQ, NYSE, AMEX)이 아니면 null 일 수 있습니다.
- GET /api/stocks/{종목코드}/chart: me 의 features.chart 에 있는 값만 됩니다 (minute:N 은 period=minute&unit=N). 증권사에 따라 분봉의 time 은 봉이 시작한 시각이고, 일봉의 amount(거래대금)는 null 입니다.
- GET /api/stocks/{종목코드}/orderbook: totalAskQty, totalBidQty 가 null 일 수 있습니다.
- GET /api/index/{001|101}: volume, amount, rising, unchanged, falling, upperLimit, lowerLimit 이 null 일 수 있습니다. open, high, low, change, changeRate 는 종목 시세와 같은 규칙입니다.
- GET /api/index/{001|101}/chart: me 의 features 의 index-chart 에 있는 값만 되고, volume 이 null 일 수 있습니다 (일봉의 amount 도).
- GET /api/balance: 증권사에 따라 profit, profitRate 는 수수료·세금을 뺀 값이고 evaluation, evalAmount 는 빼기 전 값이라, profit 이 evaluation - purchase 와 다를 수 있습니다.
  원화 종목과, usFeatures 에 balance 가 있으면 미국 종목이 holdings 에 나옵니다. 미국 종목의 줄은 currency "USD" 이고 그 줄의 금액은 달러입니다.
  totals 는 원화 금액이고 달러 합계는 usdTotals 에 따로 옵니다. 미국 종목이나 달러 금액이 있으면 totals.profitRate 가 null 일 수 있습니다. estimatedAssets 와 holdings 의 sellableQty 가 null 일 수 있습니다.
- GET /api/orders/available: 증권사에 따라 side=buy 는 orderableCash(현금 매수 가능 금액)만 오고 orderableQty 를 비롯한 나머지는 null, side=sell 은 orderableQty(판매 가능 수량)만 오고 나머지는 null 입니다.
- GET /api/orders/open, GET /api/orders/filled: status 는 증권사 상태 글자 그대로입니다. 증권사에 따라 name, originalOrderNo 는 null, time 은 주문 시각이고, 남은 수량을 정할 수 없으면 remainingQty 는 null 입니다. 오늘 체결이 체결이 있는 주문 하나가 한 줄이고, 아직 진행 중인 주문의 일부 체결도 나오는 증권사가 있습니다.
- GET /api/orders/filled?date= (지난 날짜): 체결이 있는 주문 하나가 한 줄인 증권사가 있습니다 (filledQty 는 그 주문의 체결 합계, filledPrice 는 평균, time 은 마지막 체결 시각). 그때 fillNo, name, orderType, originalOrderNo, exchange 와 totals 의 금액은 null 이고, 증권사가 거부한 취소·정정 요청의 기록은 나오지 않습니다.
- GET /api/orders/{주문번호}: status 가 "open", "partial", "filled", "rejected", "canceled", "replaced", "notFound", "unknown" 중 하나이고 brokerStatus(증권사 상태 글자)가 같이 오는 증권사가 있습니다. remainingQty 를 정할 수 없으면 null 입니다.
- POST /api/orders/buy, POST /api/orders/sell 의 fill: 조회가 된 fill 이면 source 가 언제나 "poll" 이고 brokerStatus 가 같이 오는 증권사가 있습니다. 그때 reason 은 없습니다. 조회가 한 번도 되지 않았으면 source 없이 {"status": "unknown", "error"} 입니다.


## 최근 추가 (2026-12-21)

미국 종목이 생겼습니다 (그 사용자의 증권사가 받을 때만: me 의 usFeatures). 사용법은 2. 사용의 "미국 종목" 을 보세요.
stock_openapi_gw.py 를 다시 받아야 쓸 수 있는 것입니다 (curl -fsSLO ${origin}/stock_openapi_gw.py).
- 달러 가격을 소수로 넣는 명령: available NVDA buy 185.5, buy·sell NVDA 1 185.5, modify 의 가격. 다시 받기 전의 클라이언트는 소수 가격을 사용법 오류(종료 코드 2)로 거절하고 서버에 보내지 않습니다.

서버가 하는 일이라 stock_openapi_gw.py 를 다시 받지 않아도 되는 것:
- me 의 usFeatures, 티커로 하는 조회(stock, chart, orderbook, profile, search), balance·orders·fills·order-status 에 나오는 미국 종목과 currency, 가격이 없는 주문(시장가 buy NVDA 1)과 취소.

## 최근 추가 (2026-12-15)

stock_openapi_gw.py 를 다시 받아야 쓸 수 있는 것입니다 (curl -fsSLO ${origin}/stock_openapi_gw.py).
- 2026-12-16 보안 수정: 파일이 이미 있어도 한 번 다시 받으세요. 예전 클라이언트는 통합 키 중간에 줄바꿈이 있으면 그 값을 오류 글에 그대로 보여 주고, 서버가 다른 주소로 가라고 답하면 통합 키를 그 주소로도 보냅니다. 이제는 값을 보여 주지 않고 종료 코드 2 로 끝나고, 다른 주소로 가라는 답은 따라가지 않습니다. 답에 통합 키가 섞여 오면 *** 로 가리고, --confirm 주문의 답을 읽을 수 없으면 종료 코드 1 이 아니라 3 과 "다시 보내지 마세요" 경고로 끝납니다.
- --confirm-high-value (buy, sell, modify 에만. 파이썬에서는 buy, sell, modify 의 confirm_high_value=True): 증권사가 고액 주문이라 확인이 필요하다며 거절(422)한 주문을, 사용자에게 금액을 확인받은 뒤 다시 보낼 때 씁니다 (위 "증권사에 따라 다른 주문 규칙"). 그런 확인이 없는 증권사에서는 붙여도 달라지는 것이 없습니다.
- code 가 "NOT_SUPPORTED" 인 답(그 증권사에 없는 기능이나 값)을 받으면 종료 코드 1 로 끝나고 서버의 error 문장과, 있으면 allowed 를 stderr 로 보여 줍니다. 아무것도 보내지 않은 답이라 "접수됐는지 모릅니다" 경고는 내지 않습니다. 다시 받기 전의 클라이언트는 --confirm 명령에서 501 을 받으면 종료 코드 3 과 그 경고로 끝나니, 출력된 JSON 의 code 가 "NOT_SUPPORTED" 이면 보내지 않은 것으로 다루세요.
- 도움말(사용법): 서비스 이름을 "중계 서버" 로 쓰고, me 가 보여 주는 되는 기능과 증권사마다 다른 취소·정정 수량 설명을 넣었습니다. 통합 키가 없을 때의 안내 문장도 증권사에 상관없는 말로 바꿨습니다.

서버가 하는 일이라 stock_openapi_gw.py 를 다시 받지 않아도 되는 것:
- me 의 features (그 사용자의 증권사에서 되는 기능). 다시 받기 전의 클라이언트도 me 결과에 그대로 보여 줍니다.
- 2026-12-18 부터 me 는 증권사 이름을 주지 않습니다 (features 는 그대로). me 의 오류 문장(error, accountsError)도 증권사 이름 대신 "증권사" 라고 쓰고, 증권사 오류 코드는 "brokerCode" 로 옵니다.
- 2026-12-18 부터 이 문서는 증권사 이름을 말하지 않습니다. 증권사마다 다른 것은 me 의 features 와 서버의 답(미리보기의 message, error 문장, 결과의 칸)으로 판단하세요. 어느 증권사인지 사용자에게 묻지 마세요.
- 그 증권사에 없는 기능은 501, 이 서버가 아는 값인데 그 증권사가 받지 않는 값은 400 으로 답합니다 (둘 다 code "NOT_SUPPORTED", 400 에는 allowed).
- 취소·정정 결과의 orderNo, originalOrderNo 는 다시 받기 전의 클라이언트도 JSON 에 그대로 보여 줍니다.


## 최근 추가 (2026-12-11)

stock_openapi_gw.py 를 다시 받아야 쓸 수 있는 것은 아래 명령과 옵션입니다 (curl -fsSLO ${origin}/stock_openapi_gw.py). 사용법은 위 "2. 사용" 을 보세요.
- 시세·종목: strength(체결강도), after-hours(시간외단일가), short(공매도), credit(신용융자), probe(증권사 접속 확인)
- 수급·순위·테마·업종·ETF: investors, investors-total, market-investors, rank(순위), themes, theme, sectors, sector, sector-investors, etf, etf list
- 뉴스: news, news-detail
- 내 계좌·기록: history(위탁종합거래내역), pnl, pnl-today(실현손익), journal(매매일지), fills --date(지난 날짜 체결)
- 예약주문: reserve-buy, reserve-sell, reserve-cancel, reserved
- 주문: buy·sell --confirm 은 체결을 최대 --wait 초(기본 20) 기다렸다가 답합니다. fill.source, fill.status "rejected" 가 생겼습니다. --wait 0 은 예전처럼.
- 403·503 의 error 문장과 notice 를 stderr 로 그대로 보여 줍니다 (다시 받기 전의 클라이언트는 JSON 에만 담아 줍니다).
- --confirm 주문에 중계 서버가 쓰지 않은 응답(Cloudflare 오류 등)이 오면 "다시 보내지 마세요" 경고를 내고 종료 코드 3 으로 끝납니다 (다시 받기 전의 클라이언트는 종료 코드 1 로 끝나니 거절로 읽지 말고, 위 "오류와 대처" 의 규칙대로 접수 여부를 모르는 것으로 다루세요).

서버가 하는 일이라 stock_openapi_gw.py 를 다시 받지 않아도 되는 것:
- 조건검색: condition-search 결과에 changes(지난 검색 대비 편입·이탈)가 서버에서 붙습니다.
- 메일 신청(/apply), 책임 고지 동의, 응답의 notice 필드.
`;
}
