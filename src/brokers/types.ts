/**
 * 증권사 포트: 라우트(app.ts)는 사용자의 증권사를 고르고 그 기능을 부를 뿐, 증권사의 형식을 모른다.
 * 사용자 한 명은 증권사 하나만 쓴다 (User.broker).
 */

import type { BrokerId, Mode, Permission, User } from '../store.ts';
import { FEATURES, type Feature, type FeatureTable } from './features.ts';
import type { Ops } from './ops.ts';

/** 책임 고지 한 판: 사용자의 동의 기록(version)은 그 사용자의 증권사 고지와 비교한다. changedAt 부터 14일이 유예 */
export interface Notice { version: string; changedAt: number; items: readonly { id: string; text: string }[] }

/**
 * 화면과 메일에서 증권사마다 다른 칸. 공통 화면·메일 코드는 사용자의 증권사의 이 칸만 부른다.
 * HTML 을 돌려주는 칸은 그대로 넣는 HTML 이다 (증권사 코드가 자기 값을 esc 한다). 넣을 것이 없으면 ''
 */
export interface KeyTexts {
  /** 키 입력 화면의 첫 안내: <p class="lead"> 안의 HTML */
  lead(mode: Mode): string;
  /** 키 칸 바로 아래의 안내 문단 (HTML, 두 칸을 바꿔 넣지 말라는 것) */
  fieldNote(): string;
  /** 버튼 위의 "서버에 저장하는 것" 문단 (HTML) */
  storage(): string;
  /** 키를 받는 단계: 제목부터 단계 목록까지 (HTML). key = 키 입력 화면, confirmed = 신청 확인 뒤 화면 */
  steps(page: 'key' | 'confirmed', mode: Mode, serverIp: string): string;
  /** 통합 키 화면: 통합 키가 무엇으로 이어져 있는지 (HTML 문단). account = 끝에 계좌가 붙었는가 */
  keyLayout(account: boolean): string;
  /** 통합 키 화면: 허용 IP 에 서버 IP 가 있는지 확인하는 단계 (HTML <li> 하나) */
  ipStep(serverIp: string): string;
  /** 통합 키 화면 "쓰는 동안" 목록의 증권사 항목 (HTML <li>, 하나 이상) */
  rules(): string;
  /** 키 입력 링크 메일에서 키를 넣으라는 문장 (글). invite = 초대·승인 메일, reissue = 재발급 메일 */
  mailKeyLine(kind: 'invite' | 'reissue'): string;
}

export interface KeyEntry<C> {
  /** 키 입력 칸 (폼 이름, 화면 이름) */
  fields: readonly { name: string; label: string }[];
  /** 폼 값 → 통합 키에서 접속 토큰 뒤에 올 조각들. 틀리면 { error } */
  read(form: Record<string, unknown>): { parts: string[] } | { error: string };
  /**
   * 키를 증명한 뒤 고를 수 있는 계좌 (id 는 withAccount 뒤 parseCreds 가 받는 모양만). 없으면 묻지 않는다.
   * 계좌가 있지만 하나도 고를 수 없으면 error: 키 화면에 그 문구로 거절한다
   */
  accounts?(user: User, creds: C): Promise<{ id: string; label: string }[] | { error: string }>;
  /** 고른 계좌를 조각에 더한다 */
  withAccount?(parts: readonly string[], accountId: string): string[];
  /** 화면과 메일의 증권사 칸 */
  texts: KeyTexts;
}

/** 키를 다룰 때 사용자·에이전트에게 보여 주는 증권사의 문구 */
export interface BrokerMessages { keyFormat: string; keyTaken: string; notPinnedKey: string; keyRefused: string; down: string; pinMismatch: string }

/** 증권사가 낸 오류. 응답 본문은 증권사가 정한다 (키움: { error, kiwoomCode }) */
export abstract class BrokerError extends Error {
  /** 증권사가 답을 했는가 (연결 실패·시간 초과면 false) */
  abstract readonly answered: boolean;
  /** 증권사가 요청을 거절한다고 답했는가 (주문에서 "거절" 과 "알 수 없음" 을 가른다) */
  abstract readonly refused: boolean;
  abstract body(): Record<string, unknown>;
}

/** 기능 하나를 부를 때 받는 것. creds 는 그 증권사의 parseCreds 가 돌려준 값 */
export interface OpCtx<C = unknown> { user: User; creds: C }

export interface Broker<C = unknown> {
  readonly id: BrokerId;
  /** "키움증권" */
  readonly name: string;
  /** 문장 속 짧은 이름 "키움" (주문 메시지: "키움 응답을 받지 못해 …", "키움에는 보내지 않았습니다") */
  readonly shortName: string;
  readonly modes: readonly Mode[];
  /** 통합 키에서 접속 토큰 뒤의 조각들 → 이 증권사의 키. 모양이 틀리면 AuthError(400) */
  parseCreds(parts: readonly string[]): C;
  /** 키 원문 대신 저장하는 지문 */
  fingerprint(creds: C): string;
  /** 이 키로 증권사 토큰을 받아 본다. 실패하면 BrokerError 를 그대로 던진다 */
  prove(user: User, creds: C): Promise<void>;
  /**
   * 이 오류는 증권사가 키 자체를 거절했다는 뜻인가 (prove·keyEntry.accounts 의 오류).
   * 참이면 링크 화면이 키 거절(400)로, 거짓이면 "증권사가 답하지 않음"(503)으로 안내한다
   */
  isKeyProblem(err: unknown): boolean;
  /** 사용자가 지워지거나 키가 바뀔 때 메모리의 토큰·접속을 지운다 */
  dropUser(userId: string): void;
  /** 기능마다 됨·안 됨·일부 값만 됨. 표에서 false 인 기능은 ops 에 없어도 된다 */
  readonly features: FeatureTable;
  /** 미국 종목(티커)을 받는 기능들. 없으면 어느 기능도 받지 않는다 (GET /api/me 의 usFeatures) */
  readonly usFeatures?: readonly Feature[];
  readonly ops: Partial<Ops<C>>;
  /** 이 증권사 사용자가 동의하는 책임 고지 */
  readonly notice: Notice;
  /** 이 증권사 사용자가 가질 수 있는 권한 */
  readonly permissions: readonly Permission[];
  readonly keyEntry: KeyEntry<C>;
  readonly messages: BrokerMessages;
}

export type Brokers = Partial<Record<BrokerId, Broker<any>>>;

/** 사용자의 증권사에 그 기능이 없다 (app.ts 가 501 NOT_SUPPORTED 로 답한다) */
export class UnsupportedError extends Error {
  readonly broker: Broker;
  readonly feature: Feature;
  constructor(broker: Broker, feature: Feature) {
    super(`${broker.name}에는 ${FEATURES[feature]} 기능이 없습니다.`);
    this.broker = broker;
    this.feature = feature;
  }
}

/** 기능은 있지만 이 값은 안 된다 (app.ts 가 400 NOT_SUPPORTED 로 답한다) */
export class UnsupportedValueError extends Error {
  readonly broker: Broker;
  readonly feature: Feature;
  readonly allowed: readonly string[];
  constructor(broker: Broker, feature: Feature, allowed: readonly string[]) {
    super(`${broker.name}의 ${FEATURES[feature]}에서는 ${allowed.join(', ')} 만 됩니다.`);
    this.broker = broker;
    this.feature = feature;
    this.allowed = allowed;
  }
}
