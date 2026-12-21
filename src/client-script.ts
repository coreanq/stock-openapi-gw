/**
 * /stock_openapi_gw.py: AI 에이전트(Muse, Grok Bot 등)가 그대로 내려받아 쓰는 파이썬 클라이언트.
 * 에이전트가 API 호출 코드를 직접 짜지 않게 한다. 표준 라이브러리만 쓰고, 비밀 정보는 없다.
 */

export function clientScript(origin: string): string {
  return String.raw`#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""중계 서버 클라이언트 (AI 에이전트용: Muse, Grok Bot 등). 이 파일은 고치지 말고 그대로 쓰세요.

비밀 값은 환경 변수 STOCK_OPENAPI_GW_CREDENTIAL 하나로만 받습니다.
  값: 초대 화면에서 만든 통합 키 한 값 (접속 토큰과 증권사 키를 점으로 이어 붙인 것.
      키움증권은 "<접속 토큰>.<키움 앱 키>.<키움 시크릿 키>")
  에이전트 보안 저장소의 값을 이 변수로 넘기세요 (Muse 는 항목 stock-openapi-gw, Grok Bot 은 이 이름의 비밀).
  명령줄, 코드, 파일, 대화에 값을 적지 말고, 변수 값을 출력(echo, print, env)하지 마세요.
  이 스크립트는 그 값을 화면이나 파일에 쓰지 않습니다.

명령 (결과는 JSON 으로 출력):
  [키움증권만] 표시는 키움증권 계정에서만 되는 명령과 값입니다. 다른 증권사 계정에서 그 명령은 501 (code NOT_SUPPORTED),
  그 값은 400 이 옵니다. 내 계정에서 되는 기능과 값(차트 단위, 주문 유형)은 me 의 features 에 있습니다. 목록에 없는 값은 400 이고,
  중계 서버가 아는 값인데 내 증권사가 받지 않는 값이면 code NOT_SUPPORTED 와 allowed(되는 값)가 같이 옵니다.
  모두 중계 서버가 아무것도 보내지 않은 답입니다.
  python3 stock_openapi_gw.py me                          내 이름, 모의/실전, 권한, 되는 기능(features)
  python3 stock_openapi_gw.py stock 005930                종목 기본정보
  python3 stock_openapi_gw.py stock NVDA                  미국 종목은 티커로 (me 의 usFeatures 에 있는 기능만 티커를 받음. 금액은 달러이고 답에 currency "USD")
  python3 stock_openapi_gw.py chart 005930 day [--count 60] [--date 20261210]
                                                   차트 (tick, minute, day, week, month, year)
  python3 stock_openapi_gw.py chart 005930 minute 5       5분봉 (minute: 1,3,5,10,15,30,45,60 / tick: 1,3,5,10,30)
  python3 stock_openapi_gw.py orderbook 005930            호가 10단계
  python3 stock_openapi_gw.py search 삼성전자              종목 이름(일부)이나 6자리 코드로 종목 찾기 (미국 종목은 티커로: search NVDA)
  python3 stock_openapi_gw.py profile 005930              종목 상장 정보 (시장, 상태, 상장주식수 등)
  python3 stock_openapi_gw.py index 001                   업종 지수 (001 코스피, 101 코스닥)
  python3 stock_openapi_gw.py index 001 day [--count 60]  업종 지수 차트 (day, minute [단위])
  python3 stock_openapi_gw.py investors 005930 [--date 20261201] [--by qty] [--count 20]
                                                   [키움증권만] 종목별 투자자 일별 순매수 (by: amount 금액, qty 수량)
  python3 stock_openapi_gw.py investors-total 005930 20261101 [20261211] [--by qty]
                                                   [키움증권만] 기간 합계 투자자별 순매수
  python3 stock_openapi_gw.py market-investors [foreign] [--market kospi] [--count 20]
                                                   [키움증권만] 장중 투자자별 매매 종목 (foreign, institution, trust, insurance, bank, pension, government, corp)
  python3 stock_openapi_gw.py strength 005930 [day]       [키움증권만] 체결강도 추이 (기본 시간별, day 는 일별)
  python3 stock_openapi_gw.py after-hours 005930          [키움증권만] 시간외단일가 시세와 호가
  python3 stock_openapi_gw.py short 005930 [시작일] [종료일]  [키움증권만] 공매도 추이 (기본 최근 30일)
  python3 stock_openapi_gw.py credit 005930 [--date 20261201]  [키움증권만] 신용융자 매매 동향
  python3 stock_openapi_gw.py rank change [--market all|kospi|kosdaq] [--direction up|down] [--count 20]
                                                   [키움증권만] 순위 (change, volume, amount, surge, expected, credit, after-hours,
                                                   after-market, foreign, institution, investor [--investor foreign], streak)
  python3 stock_openapi_gw.py themes [이름] [--code 005930] [--days 5] [--direction down]
                                                   [키움증권만] 테마 목록
  python3 stock_openapi_gw.py theme 319 [--days 5]        [키움증권만] 테마 구성 종목
  python3 stock_openapi_gw.py sectors [kospi|kosdaq]      [키움증권만] 업종 지수 전체
  python3 stock_openapi_gw.py sector 013 [--count 20]     [키움증권만] 업종에 속한 종목 시세
  python3 stock_openapi_gw.py sector-investors [kospi|kosdaq] [--date 20261201] [--by qty]
                                                   [키움증권만] 업종별 투자자 순매수
  python3 stock_openapi_gw.py etf 069500 [보기]           [키움증권만] ETF (info, returns, daily, intraday, trades, investors, intraday-investors, nav)
  python3 stock_openapi_gw.py etf list [--count 20]       [키움증권만] 전체 ETF 시세
  python3 stock_openapi_gw.py news [검색어] [--code 005930] [--date 20261201] [--press 24]
                                                   [키움증권만] 뉴스 목록 (키움 한도 초당 1회)
  python3 stock_openapi_gw.py news-detail 20261117-00083000-24-02
                                                   [키움증권만] 뉴스 본문 (news 결과의 id)
  python3 stock_openapi_gw.py probe                       [키움증권만] 키움 접속 상태 확인 (주문 없음)
  python3 stock_openapi_gw.py balance                     잔고
  python3 stock_openapi_gw.py cash                        [키움증권만] 예수금
  python3 stock_openapi_gw.py history 20261101 [20261211] [--type all|trade|buy|sell|cash|deposit|withdraw]
                                                   [키움증권만] 위탁종합거래내역
  python3 stock_openapi_gw.py pnl 20261101 [20261211] [--code 005930]
                                                   [키움증권만] 실현손익 (합계, 일별, 종목별)
  python3 stock_openapi_gw.py pnl-today 005930            [키움증권만] 오늘 그 종목의 실현손익 상세
  python3 stock_openapi_gw.py journal [20261120]          [키움증권만] 매매일지 (기본 오늘)
  python3 stock_openapi_gw.py reserved [주문일]           [키움증권만] 예약주문 내역 (주문일 없으면 오늘 등록한 예약)
  python3 stock_openapi_gw.py reserved --registered 20261209
                                                   [키움증권만] 그 등록일에 등록한 예약 (예전에 넣은 예약을 취소하려고 seq, registeredDate 를 볼 때)
  python3 stock_openapi_gw.py available 005930 buy 75000  주문가능금액 (buy 또는 sell, 가격)
  python3 stock_openapi_gw.py buy 005930 10               시장가 매수 미리보기 (주문은 안 나감)
  python3 stock_openapi_gw.py buy 005930 10 75000         지정가 매수 미리보기
  python3 stock_openapi_gw.py buy NVDA 1 185.5            미국 종목 지정가 매수 미리보기 (가격은 달러: 1달러 이상은 소수 둘째 자리까지. 수량은 정수)
  python3 stock_openapi_gw.py buy 005930 10 [가격] --type limit-ioc|best|best-ioc
                                                   [키움증권만] 다른 주문 유형 (limit-ioc 는 가격 필요, best·best-ioc 는 가격 없음)
  python3 stock_openapi_gw.py buy 005930 10 --confirm [--wait 20]
                                                   실제 주문. 사용자가 미리보기를 승인한 뒤에만.
                                                   체결을 최대 --wait 초(기본 20, 0~45) 기다렸다가 답함. 0 이면 몇 초만 조회
  python3 stock_openapi_gw.py sell 005930 10 [가격] [--confirm] [--wait 20]   매도 (매수와 같은 방식)
  python3 stock_openapi_gw.py buy 005930 10 [가격] --confirm --confirm-high-value
                                                   고액 주문 확인 (buy, sell, modify 에만). 증권사가 고액 주문이라 확인이 필요하다며
                                                   거절(422)했을 때, 사용자에게 주문 금액을 확인받은 뒤에만 붙여 다시 보냄
  python3 stock_openapi_gw.py orders                      미체결 주문
  python3 stock_openapi_gw.py fills                       오늘 체결된 주문
  python3 stock_openapi_gw.py fills --date 20261201       그날 체결 (키움증권은 체결 하나하나가 한 줄)
  python3 stock_openapi_gw.py order-status 0000123 005930 주문 하나가 체결됐는지 (주문번호, 종목코드)
  python3 stock_openapi_gw.py cancel 0000123 005930 [수량] [--confirm]
                                                   주문 취소 미리보기 (수량 없거나 0 = 남은 수량 전부. 일부 수량 취소는 키움증권만)
  python3 stock_openapi_gw.py modify 0000123 005930 수량 가격 [--confirm] [--confirm-high-value]
                                                   주문 정정 미리보기 (키움증권은 수량 0 = 남은 수량 전부.
                                                   수량의 뜻과 정정할 수 있는 주문은 증권사마다 다름: 가이드.
                                                   미국 종목은 가격만 정정: 수량에는 원래 주문 수량을 그대로)
  python3 stock_openapi_gw.py reserve-buy 005930 10 [가격] [--confirm]
                                                   [키움증권만] 예약 매수 미리보기 (가격 없으면 시장가, 있으면 지정가)
  python3 stock_openapi_gw.py reserve-sell 005930 10 [가격] [--confirm]
                                                   [키움증권만] 예약 매도 미리보기
  python3 stock_openapi_gw.py reserve-cancel 예약번호 등록일 주문일 [구분] [--confirm]
                                                   [키움증권만] 예약 취소 미리보기 (값은 reserved 결과의 seq, registeredDate, orderDate, kind. 구분 기본 1)
  python3 stock_openapi_gw.py conditions                  [키움증권만] 내 조건식 목록 (영웅문4 에서 저장한 것)
  python3 stock_openapi_gw.py condition-search 0          [키움증권만] 조건식 seq 로 지금 시점 종목 검색

종료 코드: 0 성공 / 1 서버가 거절 (출력된 error 를 사용자에게 그대로 전함)
           2 사용법이나 비밀 값 문제 / 3 중계 서버 접속 실패
           (--confirm 명령은 outcome 없는 5xx 응답도 3: 접수 여부를 모르니 다시 보내지 말고 먼저 확인)
           (code 가 NOT_SUPPORTED 인 답은 501 이어도 1: 그 증권사에 없는 기능·값이라 아무것도 보내지 않음)
파이썬에서 불러 쓸 때: import stock_openapi_gw; stock_openapi_gw.balance()  (실패하면 stock_openapi_gw.GatewayError)
"""

import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request

BASE = "${origin}/api"
TIMEOUT = 60


class UsageError(Exception):
    pass


class GatewayError(Exception):
    def __init__(self, status, body):
        message = body.get("error") if isinstance(body, dict) and body.get("error") else "HTTP %s" % status
        Exception.__init__(self, message)
        self.status = status
        self.body = body


def _credential():
    value = os.environ.get("STOCK_OPENAPI_GW_CREDENTIAL", "").strip()
    if not value:
        raise UsageError("환경 변수 STOCK_OPENAPI_GW_CREDENTIAL 이 없습니다. 에이전트 보안 저장소의 통합 키(초대 화면에서 만든 값 하나)를 이 변수로 넘기세요.")
    # 헤더에 넣을 수 없는 값이면 파이썬이 값 전체를 오류 글에 적는다: 값을 보여 주지 않고 여기서 거절한다
    if re.fullmatch(r"[!-~]+", value):
        return value
    del value  # 지역 변수까지 적는 오류 보고 도구에 남지 않게
    raise UsageError("환경 변수 STOCK_OPENAPI_GW_CREDENTIAL 의 값 중간에 줄바꿈, 공백, 한글 같은 글자가 있습니다. 초대 화면의 통합 키를 한 줄 그대로 다시 넣으세요.")


def _hide(text):
    """글에 통합 키나 그 조각이 들어 있으면 가린다 (짧은 조각은 다른 글자와 겹칠 수 있어 그대로 둔다)"""
    key = _credential()
    for part in [key] + key.split("."):
        if len(part) >= 16:
            text = text.replace(part, "***")
    return text


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    """다른 주소로 가라는 답을 따라가지 않는다 (따라가면 통합 키가 든 헤더가 그 주소로도 간다)"""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


_opener = urllib.request.build_opener(_NoRedirect)


_notice_shown = False


def _show_notice(body):
    """서버가 notice (책임 고지 변경 안내)를 실어 보내면 stderr 로 그대로 한 번만 보여 준다"""
    global _notice_shown
    if not _notice_shown and isinstance(body, dict) and isinstance(body.get("notice"), str) and body["notice"]:
        _notice_shown = True
        sys.stderr.write("%s\n" % body["notice"])


def _send(req):
    """요청을 보내고 (HTTP 상태, 글) 을 돌려준다. 답을 끝까지 받지 못했으면 (0, 이유).
    파이썬 내부 오류에는 통합 키가 든 헤더가 딸려 있어, 오류를 밖으로 던지지 않고 글만 돌려준다"""
    try:
        try:
            res = _opener.open(req, timeout=TIMEOUT)
        except urllib.error.HTTPError as e:
            res = e
        with res:
            return res.getcode(), _hide(res.read().decode("utf-8", "replace"))
    except Exception as e:
        return 0, _hide("중계 서버에 접속하지 못했습니다: %s" % e)


def _parse(status, raw):
    try:
        return status, json.loads(raw)
    except ValueError:
        if status < 300:
            # 성공이라는데 읽을 수 없다: 주문이면 접수됐을 수 있으니 답을 받지 못한 것(0)으로 본다
            return 0, {"error": "중계 서버의 답을 읽지 못했습니다: %s" % raw[:200]}
        return status, {"error": "HTTP %d: %s" % (status, raw[:200])}


def _call(method, path, body=None):
    req = urllib.request.Request(BASE + path, method=method, headers={"Accept": "application/json", "User-Agent": "stock-openapi-gw-client/1"})
    if body is not None:
        req.data = json.dumps(body).encode("utf-8")
        req.add_header("Content-Type", "application/json")
    # 통합 키는 지역 변수에 두지 않는다 (지역 변수까지 적는 오류 보고 도구에 남지 않게)
    req.add_unredirected_header("Authorization", "Bearer " + _credential())
    status, raw = _send(req)
    if status == 0:
        raise GatewayError(0, {"error": raw})
    status, parsed = _parse(status, raw)
    _show_notice(parsed)
    if not 200 <= status < 300:
        raise GatewayError(status, parsed)
    return parsed


def _q(value):
    return urllib.parse.quote(str(value), safe="")


def _query(pairs):
    pairs = [(k, str(v)) for k, v in pairs if v is not None]
    return "?" + urllib.parse.urlencode(pairs) if pairs else ""


def me():
    """내 이름, mode(mock=모의투자, real=실전), permissions, features(되는 기능)"""
    return _call("GET", "/me")


def stock(code):
    """종목 기본정보. code 는 6자리 종목코드 (예: "005930") 또는 미국 티커 (예: "NVDA", me 의 usFeatures 에 stock 이 있을 때)"""
    return _call("GET", "/stocks/" + urllib.parse.quote(str(code), safe=""))


def chart(code, period, unit=None, count=None, date=None):
    """차트. period: tick, minute, day, week, month, year.
    unit 은 tick(1,3,5,10,30)·minute(1,3,5,10,15,30,45,60) 에만 (기본 1).
    count 는 1~500 (기본 60), date 는 기준일 YYYYMMDD (tick 은 안 받음). rows 는 최신 것부터"""
    return _call("GET", "/stocks/" + _q(code) + "/chart" + _query([("period", period), ("unit", unit), ("count", count), ("date", date)]))


def orderbook(code):
    """호가 10단계: asks(매도호가, 싼 것부터), bids(매수호가, 비싼 것부터)"""
    return _call("GET", "/stocks/" + _q(code) + "/orderbook")


def search_stocks(name):
    """종목 이름 일부(대소문자 무시)나 6자리 종목코드로 찾기 (최대 20개). 미국 종목은 티커로 (usFeatures 에 search 가 있을 때)"""
    return _call("GET", "/stocks/search" + _query([("q", name)]))


def profile(code):
    """종목 상장 정보: market, state, auditInfo, listedShares, listedDate, lastPrice, orderWarning"""
    return _call("GET", "/stocks/" + _q(code) + "/profile")


def index(code):
    """업종 지수 현재가. code: "001"(코스피), "101"(코스닥)"""
    return _call("GET", "/index/" + _q(code))


def index_chart(code, period, unit=None, count=None, date=None):
    """업종 지수 차트. period: day 또는 minute (minute 은 unit 1,3,5,10,15,30,45,60)"""
    return _call("GET", "/index/" + _q(code) + "/chart" + _query([("period", period), ("unit", unit), ("count", count), ("date", date)]))


def investors(code, date=None, count=None, by=None):
    """종목별 투자자 일별 순매수. by: "amount"(금액, 백만원) 또는 "qty"(수량, 주). 최신 날짜부터"""
    return _call("GET", "/stocks/" + _q(code) + "/investors" + _query([("date", date), ("count", count), ("by", by)]))


def investors_total(code, start, end=None, by=None):
    """기간(start~end, YYYYMMDD) 합계 투자자별 순매수"""
    return _call("GET", "/stocks/" + _q(code) + "/investors/total" + _query([("from", start), ("to", end), ("by", by)]))


def market_investors(investor=None, market=None, count=None):
    """장중 투자자별 매매 종목. investor: foreign, institution, trust, insurance, bank, pension, government, corp"""
    return _call("GET", "/market/investors" + _query([("investor", investor), ("market", market), ("count", count)]))


def strength(code, period=None, count=None):
    """체결강도 추이. period: "time"(시간별, 기본) 또는 "day"(일별)"""
    return _call("GET", "/stocks/" + _q(code) + "/strength" + _query([("period", period), ("count", count)]))


def after_hours(code):
    """시간외단일가 시세와 호가 (최대 5단계)"""
    return _call("GET", "/stocks/" + _q(code) + "/after-hours")


def short(code, start=None, end=None):
    """공매도 추이 (기본 최근 30일)"""
    return _call("GET", "/stocks/" + _q(code) + "/short" + _query([("from", start), ("to", end)]))


def credit(code, date=None, count=None):
    """신용융자 매매 동향 (date 부터 지난 날짜로)"""
    return _call("GET", "/stocks/" + _q(code) + "/credit" + _query([("date", date), ("count", count)]))


def rank(kind, market=None, count=None, direction=None, investor=None):
    """순위. kind: change, volume, amount, surge, expected, credit, after-hours, after-market,
    foreign, institution, investor, streak. market: all, kospi, kosdaq. direction: up, down"""
    return _call("GET", "/rankings/" + _q(kind) + _query([("market", market), ("count", count), ("direction", direction), ("investor", investor)]))


def themes(name=None, code=None, days=None, direction=None, count=None):
    """테마 목록. name(테마 이름) 또는 code(종목)로 찾기. days 를 주면 그 기간 수익률 순"""
    return _call("GET", "/themes" + _query([("q", name), ("code", code), ("days", days), ("direction", direction), ("count", count)]))


def theme(code, days=None):
    """테마 구성 종목 (code 는 themes 결과의 code)"""
    return _call("GET", "/themes/" + _q(code) + _query([("days", days)]))


def sectors(market=None):
    """업종 지수 전체. market: kospi(기본) 또는 kosdaq"""
    return _call("GET", "/sectors" + _query([("market", market)]))


def sector(code, count=None):
    """업종에 속한 종목 시세 (code 는 sectors 결과의 code)"""
    return _call("GET", "/sectors/" + _q(code) + "/stocks" + _query([("count", count)]))


def sector_investors(market=None, by=None, date=None):
    """업종별 투자자 순매수 (금액 억원, 수량 천주)"""
    return _call("GET", "/sectors/investors" + _query([("market", market), ("by", by), ("date", date)]))


def etf(code, view=None, count=None):
    """ETF. view: info(기본), returns, daily, intraday, trades, investors, intraday-investors, nav"""
    return _call("GET", "/etf/" + _q(code) + _query([("view", view), ("count", count)]))


def etf_list(count=None):
    """전체 ETF 시세"""
    return _call("GET", "/etfs" + _query([("count", count)]))


def news(keyword=None, code=None, date=None, press=None, count=None):
    """뉴스 목록. 각 항목의 id 로 news_detail 을 부른다 (키움 한도 초당 1회)"""
    return _call("GET", "/news" + _query([("q", keyword), ("code", code), ("date", date), ("press", press), ("count", count)]))


def news_detail(news_id):
    """뉴스 본문 (news 결과의 id)"""
    return _call("GET", "/news/" + _q(news_id))


def probe():
    """키움 접속 상태 확인 (토큰 만료 시각, 웹소켓 등록, 같은 키로 두 접속). 주문은 하지 않는다"""
    return _call("GET", "/probe/realtime")


def balance():
    """잔고. truncated 가 true 면 보유 종목 목록이 잘린 것"""
    return _call("GET", "/balance")


def cash():
    """예수금: deposit, d1Deposit, d2Deposit, orderableCash, withdrawable"""
    return _call("GET", "/cash")


def history(start, end=None, kind=None):
    """위탁종합거래내역 (최근 거래부터). kind: all, trade, buy, sell, cash, deposit, withdraw"""
    return _call("GET", "/history" + _query([("from", start), ("to", end), ("type", kind)]))


def pnl(start, end=None, code=None):
    """실현손익: totals, days(일별), stocks(종목별). code 를 주면 그 종목의 stocks 만 오고 totals, days 는 null"""
    return _call("GET", "/pnl" + _query([("from", start), ("to", end), ("code", code)]))


def pnl_today(code):
    """오늘 그 종목의 실현손익 상세"""
    return _call("GET", "/pnl/today" + _query([("code", code)]))


def journal(date=None):
    """매매일지 (date 없으면 오늘, 최근 2개월까지)"""
    return _call("GET", "/journal" + _query([("date", date)]))


def reserved(date=None, registered=None):
    """예약주문 내역. date(주문일) 없으면 오늘 등록한 예약 (아직 주문으로 안 나간 것). date 를 주면 그날 주문으로 나간 예약 전체.
    registered(등록일)를 주면 그날 등록한 예약 (예전에 넣은 예약을 취소할 때 seq, registeredDate 를 얻는다). date 와 같이는 못 쓴다"""
    return _call("GET", "/reservations" + _query([("date", date), ("registered", registered)]))


def _price(value):
    """가격: 정수(원)는 정수로, 소수(미국 종목의 달러 가격, 예: 185.5)는 소수로. 둘 다 아니면 ValueError.
    원화 종목에 소수를 넣었는지는 중계 서버가 본다 (400)"""
    s = str(value).strip()
    if not s.isascii():
        raise ValueError(s)
    if s.isdigit():
        return int(s)
    whole, dot, frac = s.partition(".")
    if dot and whole.isdigit() and frac.isdigit():
        return float(s)
    raise ValueError(s)


def available(code, side, price):
    """주문가능금액. side 는 "buy" 또는 "sell", price 는 원 (미국 종목은 달러, 소수도 됨)"""
    return _call("GET", "/orders/available" + _query([("code", code), ("side", side), ("price", _price(price))]))


def _order(side, code, qty, price=None, confirm=False, order_type=None, wait=20, confirm_high_value=False):
    if order_type is None:
        order_type = "market" if price is None else "limit"
    body = {"code": str(code), "qty": int(qty), "type": order_type, "waitSec": int(wait)}
    if price is not None:
        body["price"] = _price(price)
    if confirm:
        body["confirm"] = True
    if confirm_high_value:
        body["confirmHighValue"] = True
    return _call("POST", "/orders/" + side, body)


def buy(code, qty, price=None, confirm=False, order_type=None, wait=20, confirm_high_value=False):
    """매수. price 가 없으면 시장가, 있으면 지정가(원. 미국 종목은 달러이고 소수도 됨, 수량은 정수).
    order_type 으로 "limit-ioc"(가격 필요), "best", "best-ioc"(가격 없음)도 고를 수 있다 (키움증권만).
    confirm=False 면 미리보기만 돌아오고 주문은 나가지 않는다.
    미리보기를 사용자에게 보여 주고 승인을 받은 뒤에만 같은 값으로 confirm=True 를 보낸다.
    접수되면 중계 서버가 체결을 최대 wait 초(기본 20, 0~45) 기다렸다가 답한다. 다 체결되면 바로 답하고,
    기다리는 동안 주문을 다시 보내지 않는다. wait=0 이면 몇 초만 조회한다.
    fill.status: filled, partial, open, notFound, unknown, rejected(접수 뒤 거부, fill.reason 에 이유).
    fill.source: realtime(키움 실시간 체결 통보로 확인), poll(미체결·체결 조회로 확인). wait=0 이면 키움증권은 source 없음.
    (fill 의 상태와 값은 증권사마다 조금 다르다: 가이드)
    confirm_high_value=True 는 증권사가 고액 주문이라 확인이 필요하다며 거절(422)한 뒤, 사용자에게 금액을 확인받았을 때만."""
    return _order("buy", code, qty, price, confirm, order_type, wait, confirm_high_value)


def sell(code, qty, price=None, confirm=False, order_type=None, wait=20, confirm_high_value=False):
    """매도. buy() 와 같은 방식 (confirm=False 면 미리보기만, wait 초까지 체결을 기다림)"""
    return _order("sell", code, qty, price, confirm, order_type, wait, confirm_high_value)


def open_orders():
    """미체결 주문 전체: {"orders": [...], "truncated"}"""
    return _call("GET", "/orders/open")


def fills(date=None):
    """체결된 주문: date 가 없거나 오늘이면 오늘 체결 전체, 지난 날짜(YYYYMMDD)면 그날 체결 하나하나"""
    return _call("GET", "/orders/filled" + _query([("date", date)]))


def order_status(order_no, code):
    """주문 하나의 상태. status: open(미체결), partial(일부 체결), filled(체결), notFound(오늘 미체결·체결에 없음).
    키움증권은 이 넷만 온다. 다른 증권사는 canceled, rejected, replaced, unknown 도 올 수 있다 (가이드)"""
    return _call("GET", "/orders/" + _q(order_no) + _query([("code", code)]))


def cancel(order_no, code, qty=0, confirm=False):
    """주문 취소. qty 0 = 남은 수량 전부 (일부 수량 취소는 키움증권만). confirm=False 면 미리보기만.
    결과에 orderNo 와 originalOrderNo 가 둘 다 오면 어느 번호로 확인할지는 결과의 message 를 따른다"""
    body = {"orderNo": str(order_no), "code": str(code), "qty": int(qty)}
    if confirm:
        body["confirm"] = True
    return _call("POST", "/orders/cancel", body)


def modify(order_no, code, qty, price, confirm=False, confirm_high_value=False):
    """주문 정정 (새 가격 price). 키움증권은 qty 0 = 남은 수량 전부 (수량의 뜻은 증권사마다 다름: 가이드).
    미국 종목은 가격만 정정한다: price 는 달러, qty 에는 원래 주문 수량을 그대로 넣는다.
    confirm=False 면 미리보기만. confirm_high_value 는 buy() 와 같다.
    결과에 orderNo 와 originalOrderNo 가 둘 다 오면 어느 번호로 확인할지는 결과의 message 를 따른다"""
    body = {"orderNo": str(order_no), "code": str(code), "qty": int(qty), "price": _price(price)}
    if confirm:
        body["confirm"] = True
    if confirm_high_value:
        body["confirmHighValue"] = True
    return _call("POST", "/orders/modify", body)


def _reserve(side, code, qty, price=None, confirm=False):
    body = {"code": str(code), "qty": int(qty), "type": "market" if price is None else "limit"}
    if price is not None:
        body["price"] = int(price)
    if confirm:
        body["confirm"] = True
    return _call("POST", "/reservations/" + side, body)


def reserve_buy(code, qty, price=None, confirm=False):
    """예약 매수. 키움은 예약을 16:00~다음 거래일 07:30 에 받고, 받은 뒤 처음 열리는 장 시작 전(08:20 무렵)에 주문으로 보낸다.
    거래일 07:30 전에 넣으면 그날 아침에 나간다. price 가 없으면 시장가, 있으면 지정가.
    confirm=False 면 미리보기만. 접수되면 seq(예약번호)와 registeredDate 가 온다"""
    return _reserve("buy", code, qty, price, confirm)


def reserve_sell(code, qty, price=None, confirm=False):
    """예약 매도. reserve_buy() 와 같은 방식"""
    return _reserve("sell", code, qty, price, confirm)


def reserve_cancel(seq, registered_date, order_date, kind="1", confirm=False):
    """예약 취소. 값은 reserved() 결과의 seq, registeredDate, orderDate, kind 를 그대로.
    confirm=False 면 미리보기만 (reservation 에 취소할 예약의 종목·수량·가격·상태가 온다)"""
    body = {"seq": str(seq), "registeredDate": str(registered_date), "orderDate": str(order_date), "kind": str(kind)}
    if confirm:
        body["confirm"] = True
    return _call("POST", "/reservations/cancel", body)


def conditions():
    """영웅문4 에 저장된 내 조건식 목록: {"conditions": [{"seq", "name"}]}"""
    return _call("GET", "/conditions")


def condition_search(seq):
    """조건식 seq 로 지금 시점 종목을 한 번 검색 (실시간 감시 아님). changes 는 지난 검색 대비 편입·이탈 (첫 검색이면 null)"""
    return _call("POST", "/conditions/" + urllib.parse.quote(str(seq), safe="") + "/search")


def _print(obj):
    sys.stdout.write(json.dumps(obj, ensure_ascii=False, indent=2) + "\n")


def _check_with(cmd):
    """접수 여부를 모를 때 먼저 볼 곳"""
    return "reserved(예약 내역)" if cmd.startswith("reserve") else "orders(미체결), fills(체결), balance"


def _warn_if_unknown(body, cmd=""):
    if isinstance(body, dict) and body.get("outcome") == "unknown":
        sys.stderr.write("주의: 접수 여부를 모릅니다. 다시 보내지 말고 %s 로 먼저 확인한 뒤 사용자에게 물어보세요.\n" % _check_with(cmd))


def _not_supported(body):
    """중계 서버가 쓴 "그 증권사에 없는 기능·값" 답 (501, 또는 400 과 allowed): 아무것도 보내지 않았다"""
    return isinstance(body, dict) and body.get("code") == "NOT_SUPPORTED"


# 옵션 → 쓸 수 있는 명령
_OPTIONS = {
    "--confirm": ("buy", "sell", "cancel", "modify", "reserve-buy", "reserve-sell", "reserve-cancel"),
    "--confirm-high-value": ("buy", "sell", "modify"),
    "--type": ("buy", "sell", "history"),
    "--wait": ("buy", "sell"),
    "--count": ("chart", "index", "investors", "market-investors", "strength", "credit", "rank", "themes", "sector", "etf", "news"),
    "--date": ("chart", "index", "investors", "credit", "sector-investors", "fills", "news"),
    "--by": ("investors", "investors-total", "sector-investors"),
    "--market": ("market-investors", "rank"),
    "--direction": ("rank", "themes"),
    "--investor": ("rank",),
    "--code": ("themes", "news", "pnl"),
    "--days": ("themes", "theme"),
    "--press": ("news",),
    "--registered": ("reserved",),
}


def _split_options(argv):
    """--confirm, --confirm-high-value 와 "--이름 값" 옵션을 떼어 내고 나머지 인자를 돌려준다"""
    opts = {}
    rest = []
    i = 0
    while i < len(argv):
        a = argv[i]
        if a in ("--confirm", "--confirm-high-value"):
            opts[a] = True
        elif a in _OPTIONS:
            if i + 1 >= len(argv):
                raise UsageError("%s 다음에 값을 넣으세요." % a)
            opts[a] = argv[i + 1]
            i += 1
        elif a.startswith("--"):
            raise UsageError("모르는 옵션입니다: %s" % a)
        else:
            rest.append(a)
        i += 1
    return opts, rest


def _ints(values, example, price_from=None):
    """정수로 읽는다. price_from 번째부터는 가격이라 소수(미국 종목의 달러 가격)도 받는다"""
    try:
        return [int(v) if price_from is None or i < price_from else _price(v) for i, v in enumerate(values)]
    except ValueError:
        raise UsageError("수량과 가격은 정수로 넣으세요 (예: %s). 미국 종목의 가격만 소수(예: 185.5)도 됩니다." % example)


def _wait(opts):
    try:
        return int(opts.get("--wait", 20))
    except ValueError:
        raise UsageError("--wait 는 체결을 기다릴 초(0~45 정수)입니다 (예: --wait 20).")


def _run(cmd, rest, opts):
    confirm = opts.get("--confirm", False)
    count, date = opts.get("--count"), opts.get("--date")
    if cmd == "me" and not rest:
        return me()
    if cmd == "stock" and len(rest) == 1:
        return stock(rest[0])
    if cmd == "chart" and len(rest) in (2, 3):
        return chart(rest[0], rest[1], rest[2] if len(rest) == 3 else None, count, date)
    if cmd == "orderbook" and len(rest) == 1:
        return orderbook(rest[0])
    if cmd == "search" and rest:
        name = " ".join(rest)
        if name.isdigit() and len(name) <= 3:
            raise UsageError("search 는 종목 이름 검색입니다. 조건식 seq 로 검색하려면 condition-search %s 를 쓰세요." % name)
        return search_stocks(name)
    if cmd == "profile" and len(rest) == 1:
        return profile(rest[0])
    if cmd == "index" and len(rest) == 1:
        return index(rest[0])
    if cmd == "index" and len(rest) in (2, 3):
        return index_chart(rest[0], rest[1], rest[2] if len(rest) == 3 else None, count, date)
    if cmd == "investors" and len(rest) == 1:
        return investors(rest[0], date, count, opts.get("--by"))
    if cmd == "investors-total" and len(rest) in (2, 3):
        return investors_total(rest[0], rest[1], rest[2] if len(rest) == 3 else None, opts.get("--by"))
    if cmd == "market-investors" and len(rest) <= 1:
        return market_investors(rest[0] if rest else None, opts.get("--market"), count)
    if cmd == "strength" and len(rest) in (1, 2):
        return strength(rest[0], rest[1] if len(rest) == 2 else None, count)
    if cmd == "after-hours" and len(rest) == 1:
        return after_hours(rest[0])
    if cmd == "short" and 1 <= len(rest) <= 3:
        return short(rest[0], rest[1] if len(rest) > 1 else None, rest[2] if len(rest) > 2 else None)
    if cmd == "credit" and len(rest) == 1:
        return credit(rest[0], date, count)
    if cmd == "rank" and len(rest) == 1:
        return rank(rest[0], opts.get("--market"), count, opts.get("--direction"), opts.get("--investor"))
    if cmd == "themes":
        return themes(" ".join(rest) or None, opts.get("--code"), opts.get("--days"), opts.get("--direction"), count)
    if cmd == "theme" and len(rest) == 1:
        return theme(rest[0], opts.get("--days"))
    if cmd == "sectors" and len(rest) <= 1:
        return sectors(rest[0] if rest else None)
    if cmd == "sector" and len(rest) == 1:
        return sector(rest[0], count)
    if cmd == "sector-investors" and len(rest) <= 1:
        return sector_investors(rest[0] if rest else None, opts.get("--by"), date)
    if cmd == "etf" and rest == ["list"]:
        return etf_list(count)
    if cmd == "etf" and len(rest) in (1, 2):
        return etf(rest[0], rest[1] if len(rest) == 2 else None, count)
    if cmd == "news":
        return news(" ".join(rest) or None, opts.get("--code"), date, opts.get("--press"), count)
    if cmd == "news-detail" and len(rest) == 1:
        return news_detail(rest[0])
    if cmd == "probe" and not rest:
        return probe()
    if cmd == "balance" and not rest:
        return balance()
    if cmd == "cash" and not rest:
        return cash()
    if cmd == "history" and len(rest) in (1, 2):
        return history(rest[0], rest[1] if len(rest) == 2 else None, opts.get("--type"))
    if cmd == "pnl" and len(rest) in (1, 2):
        return pnl(rest[0], rest[1] if len(rest) == 2 else None, opts.get("--code"))
    if cmd == "pnl-today" and len(rest) == 1:
        return pnl_today(rest[0])
    if cmd == "journal" and len(rest) <= 1:
        return journal(rest[0] if rest else None)
    if cmd == "reserved" and len(rest) <= 1:
        if rest and "--registered" in opts:
            raise UsageError("reserved 는 주문일과 --registered 를 같이 못 씁니다. 하나만 넣으세요.")
        return reserved(rest[0] if rest else None, opts.get("--registered"))
    if cmd == "available" and len(rest) == 3:
        (price,) = _ints(rest[2:], "available 005930 buy 75000", 0)
        return available(rest[0], rest[1], price)
    if cmd in ("buy", "sell") and len(rest) in (2, 3):
        nums = _ints(rest[1:], "buy 005930 10 75000", 1)
        return _order(cmd, rest[0], nums[0], nums[1] if len(nums) == 2 else None, confirm, opts.get("--type"), _wait(opts),
                      opts.get("--confirm-high-value", False))
    if cmd == "orders" and not rest:
        return open_orders()
    if cmd == "fills" and not rest:
        return fills(date)
    if cmd == "order-status" and len(rest) == 2:
        return order_status(rest[0], rest[1])
    if cmd == "cancel" and len(rest) in (2, 3):
        (qty,) = _ints(rest[2:] or ["0"], "cancel 0000123 005930 5")
        return cancel(rest[0], rest[1], qty, confirm)
    if cmd == "modify" and len(rest) == 4:
        qty, price = _ints(rest[2:], "modify 0000123 005930 0 74000", 1)
        return modify(rest[0], rest[1], qty, price, confirm, opts.get("--confirm-high-value", False))
    if cmd in ("reserve-buy", "reserve-sell") and len(rest) in (2, 3):
        nums = _ints(rest[1:], "reserve-buy 005930 10 75000")
        return _reserve(cmd[len("reserve-"):], rest[0], nums[0], nums[1] if len(nums) == 2 else None, confirm)
    if cmd == "reserve-cancel" and len(rest) in (3, 4):
        return reserve_cancel(rest[0], rest[1], rest[2], rest[3] if len(rest) == 4 else "1", confirm)
    if cmd == "conditions" and not rest:
        return conditions()
    if cmd == "condition-search" and len(rest) == 1:
        return condition_search(rest[0])
    raise UsageError(__doc__)


def main(argv):
    cmd = ""
    try:
        opts, args = _split_options(argv)
        cmd, rest = (args[0], args[1:]) if args else ("", [])
        for name in opts:
            if cmd not in _OPTIONS[name]:
                raise UsageError("%s 은 %s 에만 씁니다." % (name, ", ".join(_OPTIONS[name])))
        result = _run(cmd, rest, opts)
    except UsageError as e:
        sys.stderr.write("%s\n" % e)
        return 2
    except GatewayError as e:
        _print(e.body)
        _warn_if_unknown(e.body, cmd)
        if e.status in (403, 503):
            # 권한·동의·정지·다른 사용자에게 등록된 키(403) 등: 서버가 준 안내를 그대로 보여 준다
            sys.stderr.write("%s\n" % e)
        if _not_supported(e.body):
            # 그 증권사에 없는 기능·값 (501, 또는 400): 중계 서버가 아무것도 보내지 않았다. 접수 여부를 모르는 답이 아니다
            allowed = e.body.get("allowed")
            sys.stderr.write("%s%s\n" % (e, " (allowed: %s)" % ", ".join(str(v) for v in allowed) if isinstance(allowed, list) and allowed else ""))
            return 1
        # 접속 실패(0), 또는 outcome 없는 5xx (Cloudflare 오류처럼 중계 서버의 주문 답이 아닌 응답): 보낸 뒤 답만 못 받았을 수 있다
        lost = e.status == 0 or (e.status >= 500 and not (isinstance(e.body, dict) and "outcome" in e.body))
        if lost and "--confirm" in opts:
            sys.stderr.write("주의: 중계 서버의 답을 받지 못해 접수됐는지 모릅니다. 다시 시도하라고 적혀 있어도 다시 보내지 마세요. %s 로 먼저 확인한 뒤 사용자에게 물어보세요.\n" % _check_with(cmd))
            return 3
        return 3 if e.status == 0 else 1
    _print(result)
    _warn_if_unknown(result, cmd)
    return 0


if __name__ == "__main__":
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")
    sys.exit(main(sys.argv[1:]))
`;
}
