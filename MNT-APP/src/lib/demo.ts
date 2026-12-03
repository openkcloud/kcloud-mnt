/* 데모 실행 — 로그인(Keycloak)과 백엔드 없이 예시 데이터(MSW)만으로 포털 화면을 연다.
 *
 * 켜는 법: `npm run demo`(개발 서버) 또는 `npm run build:demo`(정적 결과물 out/).
 *   두 명령은 scripts/demo.mjs 를 거쳐 NEXT_PUBLIC_DEMO_MODE=true 와 same-origin API 주소를 넣는다.
 * 켜지면
 *   - 인증: Keycloak 을 부르지 않고 예시 계정으로 바로 들어간다(lib/auth.ts ensureAuth).
 *   - 데이터: 실 데이터 연동 화면의 조회도 mocks/demo 의 예시 응답을 받는다(mocks/handlers.ts).
 *   - 변경: 생성·변경·삭제 요청은 반영하지 않고 안내 문구로 응답한다.
 * 운영·게이트웨이 빌드에서는 꺼져 있으며 동작이 바뀌지 않는다. */
export const DEMO = process.env.NEXT_PUBLIC_DEMO_MODE === "true";

export type DemoRole = "admin" | "user";

const ROLE_KEY = "okc-demo-role";

/** 데모에서 보고 있는 역할 — 기본은 관리자. 화면 위 띠에서 바꾼다. */
export function demoRole(): DemoRole {
  try {
    return localStorage.getItem(ROLE_KEY) === "user" ? "user" : "admin";
  } catch {
    return "admin";
  }
}

/** 역할을 바꾸고 첫 화면부터 다시 연다(메뉴·권한·목록이 역할에 따라 달라진다). */
export function setDemoRole(role: DemoRole) {
  try {
    localStorage.setItem(ROLE_KEY, role);
  } catch {}
  window.location.assign("/dashboard/");
}
