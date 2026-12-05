/**
 * 포털에 노출하지 않는 화면 경로.
 *
 * 백엔드 연동을 마치지 않은 화면은 사이드바와 주소 접근을 함께 닫는다. 연동을 마친 화면은 이 목록에서 빼면
 * 메뉴(정적 nav.ts, MNT-CORE 메뉴 API)와 주소 접근이 함께 열린다.
 */
const HIDDEN_PREFIXES = [
  "/monitoring/insights", // AI 모델 분석
  "/monitoring/traces", // 분산 트레이스
  "/catalog", // 서비스 마켓플레이스
  "/resource-map", // 리소스 현황
  "/infrastructure", // 인프라 관리
  "/topology", // 기술인벤토리 관리
  "/iam", // IAM·접근제어(사용자, 역할·권한, API Key, 감사 로그)
  "/iaas/providers", // 제공자(센터·존·풀)
];

// 워크로드 상세의 이전 경로(/paas/workloads/<id>). 현재 워크로드 화면(/paas/workloads)은 열어 둔다.
const HIDDEN_PATTERNS = [/^\/paas\/workloads\/[^/]+$/];

function normalize(path: string): string {
  const p = path.split(/[?#]/)[0].replace(/\/+$/, "");
  return p || "/";
}

/** 노출하지 않는 화면이면 true. 끝 슬래시와 쿼리 문자열은 무시한다. */
export function isHiddenRoute(path: string | null | undefined): boolean {
  if (!path) return false;
  const p = normalize(path);
  return (
    HIDDEN_PREFIXES.some((h) => p === h || p.startsWith(`${h}/`)) || HIDDEN_PATTERNS.some((re) => re.test(p))
  );
}
