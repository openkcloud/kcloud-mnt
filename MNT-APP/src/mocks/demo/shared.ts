/* 데모 실행(npm run demo) 예시 데이터의 공통 값.
 * 모듈별 핸들러(core·iaas·paas·obs·ainb)가 같은 사용자·프로젝트·클러스터·노드를 가리키게 한다.
 * 모두 지어낸 값이며 실제 운영 환경의 이름·주소·계정과 무관하다. */
import { HttpResponse } from "msw";
import { demoRole } from "@/lib/demo";

// ── 시각 ──────────────────────────────────────────────────────────
// 예시 데이터가 늘 최근으로 보이게 페이지를 연 시각 기준으로 계산한다.
const T0 = Date.now();
export const minutesAgo = (n: number) => new Date(T0 - n * 60_000).toISOString();
export const hoursAgo = (n: number) => minutesAgo(n * 60);
export const daysAgo = (n: number) => minutesAgo(n * 1440);

// ── 사용자 ────────────────────────────────────────────────────────
export interface DemoUser {
  id: string;
  username: string;
  name: string;
  email: string;
  org: string;
  role: "admin" | "user";
}

export const DEMO_USERS: DemoUser[] = [
  { id: "1", username: "admin", name: "데모 관리자", email: "admin@example.com", org: "openKcloud", role: "admin" },
  { id: "2", username: "user", name: "데모 사용자", email: "user@example.com", org: "예시 연구소", role: "user" },
  { id: "3", username: "researcher-a", name: "연구원 A", email: "researcher-a@example.com", org: "예시 연구소", role: "user" },
  { id: "4", username: "researcher-b", name: "연구원 B", email: "researcher-b@example.com", org: "예시 대학교", role: "user" },
];

/** 지금 데모에서 보고 있는 계정(화면 위 띠에서 고른 역할). 핸들러는 페이지 쪽에서 실행되므로 localStorage 를 읽을 수 있다. */
export const currentDemoUser = (): DemoUser => (demoRole() === "user" ? DEMO_USERS[1] : DEMO_USERS[0]);
export const isDemoAdmin = () => demoRole() === "admin";

// ── 프로젝트(OpenStack 프로젝트 = 포털 프로젝트) ───────────────────
export const P_VISION = "0a1b2c3d4e5f40718293a4b5c6d7e801";
export const P_LLM = "0a1b2c3d4e5f40718293a4b5c6d7e802";
export const P_NPU = "0a1b2c3d4e5f40718293a4b5c6d7e803";

export interface DemoProject {
  id: string;
  name: string;
  description: string;
  /** 포털 멤버(username)와 프로젝트 안 역할 */
  members: { username: string; role: "owner" | "member" }[];
  createdAt: string;
}

export const DEMO_PROJECTS: DemoProject[] = [
  {
    id: P_VISION,
    name: "vision-lab",
    description: "영상 인식 모델 학습(GPU)",
    members: [
      { username: "user", role: "owner" },
      { username: "researcher-a", role: "member" },
    ],
    createdAt: daysAgo(62),
  },
  {
    id: P_LLM,
    name: "llm-serving",
    description: "언어 모델 추론 서비스(GPU·NPU)",
    members: [
      { username: "researcher-a", role: "owner" },
      { username: "user", role: "member" },
      { username: "researcher-b", role: "member" },
    ],
    createdAt: daysAgo(41),
  },
  {
    id: P_NPU,
    name: "npu-eval",
    description: "국산 NPU 성능 평가",
    members: [{ username: "researcher-b", role: "owner" }],
    createdAt: daysAgo(18),
  },
];

/** 그 사용자가 멤버인 프로젝트 ID */
export const projectIdsOf = (username: string) =>
  DEMO_PROJECTS.filter((p) => p.members.some((m) => m.username === username)).map((p) => p.id);
export const projectName = (id: string) => DEMO_PROJECTS.find((p) => p.id === id)?.name ?? id;

// ── 가속기 모델 ───────────────────────────────────────────────────
export const ACCEL = {
  l40s: { vendor: "NVIDIA", model: "L40S", kind: "GPU", memoryGb: 48 },
  a100: { vendor: "NVIDIA", model: "A100", kind: "GPU", memoryGb: 80 },
  rngd: { vendor: "Furiosa", model: "RNGD", kind: "NPU", memoryGb: 48 },
  atom: { vendor: "Rebellions", model: "ATOM", kind: "NPU", memoryGb: 16 },
} as const;
export type AccelKey = keyof typeof ACCEL;

// ── 서비스 클러스터(Magnum·Kubernetes)와 노드 ─────────────────────
export const C_GPU = "3f6f1c1e-7a10-4b6e-9c11-000000000001";
export const C_NPU = "3f6f1c1e-7a10-4b6e-9c11-000000000002";

export interface DemoNode {
  name: string;
  role: "control-plane" | "worker";
  ip: string;
  cpu: number;
  memoryGb: number;
  accel?: AccelKey;
  accelCount?: number;
}

export interface DemoCluster {
  id: string;
  name: string;
  projectId: string;
  k8sVersion: string;
  nodes: DemoNode[];
  createdAt: string;
}

export const DEMO_CLUSTERS: DemoCluster[] = [
  {
    id: C_GPU,
    name: "svc-gpu-01",
    projectId: P_VISION,
    k8sVersion: "v1.31.4",
    createdAt: daysAgo(55),
    nodes: [
      { name: "svc-gpu-01-master-0", role: "control-plane", ip: "10.20.1.10", cpu: 8, memoryGb: 32 },
      { name: "svc-gpu-01-gpu-0", role: "worker", ip: "10.20.1.21", cpu: 32, memoryGb: 256, accel: "l40s", accelCount: 2 },
      { name: "svc-gpu-01-gpu-1", role: "worker", ip: "10.20.1.22", cpu: 32, memoryGb: 256, accel: "a100", accelCount: 2 },
    ],
  },
  {
    id: C_NPU,
    name: "svc-npu-01",
    projectId: P_NPU,
    k8sVersion: "v1.31.4",
    createdAt: daysAgo(16),
    nodes: [
      { name: "svc-npu-01-master-0", role: "control-plane", ip: "10.20.2.10", cpu: 8, memoryGb: 32 },
      { name: "svc-npu-01-npu-0", role: "worker", ip: "10.20.2.21", cpu: 32, memoryGb: 128, accel: "rngd", accelCount: 2 },
      { name: "svc-npu-01-npu-1", role: "worker", ip: "10.20.2.22", cpu: 32, memoryGb: 128, accel: "atom", accelCount: 4 },
    ],
  },
];

// ── AI 노트북 워크스페이스(Kubeflow Profile = 네임스페이스, 프로젝트와 1:1) ──
export interface DemoWorkspace {
  /** 네임스페이스 이름 */
  name: string;
  projectId: string;
  clusterId: string;
  owner: string;
}

export const DEMO_WORKSPACES: DemoWorkspace[] = [
  { name: "vision-lab", projectId: P_VISION, clusterId: C_GPU, owner: "user" },
  { name: "llm-serving", projectId: P_LLM, clusterId: C_GPU, owner: "researcher-a" },
  { name: "npu-eval", projectId: P_NPU, clusterId: C_NPU, owner: "researcher-b" },
];

// ── 응답 도우미 ───────────────────────────────────────────────────
/** {"items": [...]} 형태 응답 */
export const items = <T>(list: T[]) => HttpResponse.json({ items: list });

/** 예시 데이터에 없는 대상 — 서버 오류 형식({detail, code})을 따른다 */
export const notFound = (what = "대상") =>
  HttpResponse.json({ detail: `${what}의 예시 데이터가 없습니다(데모 실행).`, code: "DEMO_NO_DATA" }, { status: 404 });

export const DEMO_READONLY_MESSAGE = "데모 실행에서는 생성·변경·삭제가 반영되지 않습니다.";

/** 생성·변경·삭제 요청 — 반영하지 않고 안내 문구로 응답한다 */
export const readOnly = () => HttpResponse.json({ detail: DEMO_READONLY_MESSAGE, code: "DEMO_READONLY" }, { status: 403 });

/** 값이 조금씩 움직이는 시계열 — 그래프용. seed 가 같으면 모양이 같다. */
export function series(points: number, base: number, swing: number, seed = 1): number[] {
  return Array.from({ length: points }, (_, i) => {
    const wave = Math.sin((i + seed * 7) / 5) * 0.6 + Math.sin((i + seed * 3) / 2.3) * 0.4;
    return +(base + wave * swing).toFixed(2);
  });
}
