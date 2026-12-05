/* 데모 실행(npm run demo)의 예시 응답 — 실 데이터 연동 화면이 부르는 백엔드 API 를 백엔드 없이 흉내 낸다.
 * mocks/handlers.ts 가 데모일 때만 맨 앞에 넣는다(같은 경로의 기존 핸들러보다 먼저 적용).
 *   core  — MNT-CORE (메뉴·사용자·프로젝트 멤버·자원 신청·SSH 키)
 *   iaas  — MNT-IAAS (OpenStack 자원)
 *   paas  — MNT-PAAS (서비스 클러스터·워크로드)
 *   obs   — MNT-OBS  (모니터링·로그·알림)
 *   ainb  — MNT-AINB (AI 노트북)
 * 조회는 예시 데이터를, 생성·변경·삭제는 안내 문구(403 DEMO_READONLY)를 돌려준다. */
import { http, type HttpHandler } from "msw";
import { coreDemoHandlers } from "./core";
import { iaasDemoHandlers } from "./iaas";
import { paasDemoHandlers } from "./paas";
import { obsDemoHandlers } from "./obs";
import { ainbDemoHandlers } from "./ainb";
import { notFound, readOnly } from "./shared";

export const demoHandlers: HttpHandler[] = [
  ...coreDemoHandlers,
  ...iaasDemoHandlers,
  ...paasDemoHandlers,
  ...obsDemoHandlers,
  ...ainbDemoHandlers,
];

const BACKENDS = ["core", "iaas", "paas", "obs", "ainb"] as const;

/** 위와 기존 핸들러 어디에도 없는 백엔드 요청 — 개발 서버의 404 HTML 대신 서버 오류 형식으로 응답한다. 목록 맨 뒤에 둔다. */
export const demoFallbackHandlers: HttpHandler[] = BACKENDS.flatMap((b) => [
  http.get(`/api/${b}/*`, () => notFound("이 조회")),
  http.all(`/api/${b}/*`, () => readOnly()),
]);
