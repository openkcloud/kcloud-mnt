/* 데모 실행 예시 응답 — MNT-CORE(/api/core): 메뉴·사용자·프로젝트 멤버·클러스터 접근 권한·SSH 키·자원 신청.
 * 응답 형태는 lib/menu-api.ts · member-api.ts · sshkey-api.ts · ticket-api.ts 가 읽는 그대로다. */
import { http, HttpResponse, delay } from "msw";
import type { AdminMenu } from "@/lib/menu-api";
import type { ClusterAccess, PortalUser, ProjectMember } from "@/lib/member-api";
import type { SshKey } from "@/lib/sshkey-api";
import type { TicketProject } from "@/lib/ticket-api";
import type { AccelModel } from "@/lib/iaas-api";
import type { Org, ProvisionStep, ProvisionStepsResp, ProvStepStatus, ResourceRequest } from "@/lib/types";
import {
  C_GPU, C_NPU, DEMO_PROJECTS, DEMO_USERS, DEMO_WORKSPACES, P_LLM, P_NPU, P_VISION,
  currentDemoUser, daysAgo, hoursAgo, isDemoAdmin, items, minutesAgo, notFound, projectIdsOf, projectName,
} from "./shared";

// ── 메뉴 (mnu_menu · mnu_role_menu — db/seed.sql 과 같은 구성) ─────────
interface MenuDef {
  code: string;
  label: string;
  path?: string;
  icon?: string;
  /** 사용자 역할에도 보이는 메뉴 */
  user?: boolean;
  /** 사용자 역할에서 쓰는 이름(다를 때만) */
  userLabel?: string;
  children?: MenuDef[];
}

const MENUS: MenuDef[] = [
  { code: "sec.overview", label: "개요", user: true, children: [
    { code: "dashboard", label: "통합 대시보드", path: "/dashboard", icon: "LayoutDashboard", user: true },
  ] },
  { code: "sec.observability", label: "옵저버빌리티", user: true, children: [
    { code: "obs.monitoring", label: "인프라 모니터링", path: "/monitoring", icon: "Activity", user: true },
    { code: "obs.logs", label: "로그·이벤트", path: "/monitoring/logs", icon: "ScrollText", user: true },
    { code: "obs.alerts", label: "알람", path: "/monitoring/alerts", icon: "Bell", user: true },
  ] },
  { code: "sec.cloud", label: "클라우드 자원", user: true, children: [
    { code: "cloud.ticket", label: "자원 신청 관리", userLabel: "자원 요청 관리", path: "/ticket/requests", icon: "ClipboardList", user: true },
    { code: "cloud.iaas", label: "IaaS (OpenStack)", path: "/iaas", icon: "Server", user: true, children: [
      { code: "iaas.projects", label: "프로젝트", path: "/iaas/projects", icon: "Server", user: true },
      { code: "iaas.instances", label: "가상서버", path: "/iaas/instances", icon: "Server", user: true },
      { code: "iaas.networks", label: "네트워크", path: "/iaas/networks", icon: "Network", user: true },
      { code: "iaas.keypairs", label: "키페어", path: "/iaas/keypairs", icon: "KeyRound", user: true },
      { code: "iaas.volumes", label: "볼륨·스토리지", path: "/iaas/volumes", icon: "HardDrive", user: true },
      { code: "iaas.images", label: "이미지", path: "/iaas/images", icon: "Disc" },
      { code: "iaas.flavors", label: "플레이버", path: "/iaas/flavors", icon: "Cpu" },
      { code: "iaas.deviceprofiles", label: "디바이스 프로파일", path: "/iaas/device-profiles", icon: "Cpu" },
      { code: "iaas.acceldevices", label: "가속기 장치 현황", path: "/iaas/accelerator-devices", icon: "Cpu" },
    ] },
    { code: "cloud.paas", label: "PaaS (Kubernetes)", path: "/paas", icon: "Boxes", user: true, children: [
      { code: "paas.clusters", label: "클러스터", path: "/paas/clusters", icon: "Boxes", user: true },
      { code: "paas.templates", label: "클러스터 템플릿", path: "/paas/templates", icon: "Boxes" },
      { code: "paas.workloads", label: "워크로드", path: "/paas/workloads", icon: "Boxes", user: true },
      { code: "paas.services", label: "서비스·인그레스", path: "/paas/services", icon: "Globe", user: true },
      { code: "paas.storage", label: "스토리지", path: "/paas/storage", icon: "Database", user: true },
      { code: "paas.config", label: "설정 관리", path: "/paas/config", icon: "Boxes", user: true },
    ] },
  ] },
  { code: "sec.marketplace", label: "서비스 마켓플레이스", user: true, children: [
    { code: "market.catalog", label: "서비스 마켓플레이스", path: "/catalog", icon: "ShoppingBag", user: true },
  ] },
  { code: "sec.aidev", label: "AI 개발환경", user: true, children: [
    { code: "aidev.notebook", label: "AI 노트북", path: "/ai-development", icon: "BrainCircuit", user: true, children: [
      { code: "aidev.workspace", label: "워크스페이스", path: "/ai-development/profiles", icon: "BrainCircuit", user: true },
      { code: "aidev.env", label: "개발환경", path: "/ai-development/notebooks", icon: "BrainCircuit", user: true },
      { code: "aidev.training", label: "학습", path: "/ai-development/pipelines", icon: "BrainCircuit", user: true },
      { code: "aidev.serving", label: "모델 배포", path: "/ai-development/serving", icon: "BrainCircuit", user: true },
      { code: "aidev.perf", label: "성능 분석", path: "/ai-development/model-insights", icon: "BrainCircuit", user: true },
    ] },
  ] },
  { code: "sec.aiinfra", label: "AI 인프라", user: true, children: [
    { code: "aiinfra.resourcemap", label: "리소스 현황", path: "/resource-map", icon: "Database", user: true },
    { code: "aiinfra.infra", label: "인프라 관리", path: "/infrastructure/servers", icon: "Server", user: true },
    { code: "aiinfra.topology", label: "기술인벤토리 관리", path: "/topology", icon: "Layers", user: true },
  ] },
  { code: "sec.ops", label: "운영", children: [
    { code: "ops.iam", label: "IAM·접근제어", path: "/iam", icon: "ShieldCheck", children: [
      { code: "iam.users", label: "사용자", path: "/iam/users", icon: "ShieldCheck" },
      { code: "iam.roles", label: "역할·권한", path: "/iam/roles", icon: "ShieldCheck" },
      { code: "iam.apikeys", label: "API Key", path: "/iam/api-keys", icon: "ShieldCheck" },
      { code: "iam.audit", label: "감사 로그", path: "/iam/audit", icon: "ShieldCheck" },
    ] },
    { code: "ops.settings", label: "시스템 설정", path: "/settings", icon: "Settings", children: [
      { code: "settings.menus", label: "메뉴 관리", path: "/settings/menus", icon: "Settings" },
    ] },
  ] },
];

const menuType = (depth: number) => (depth === 0 ? "section" : depth === 1 ? "menu" : "submenu") as AdminMenu["menu_type"];

/** 사이드바용 트리 — 사용자는 user 표시가 있는 메뉴만 */
function menuTree(defs: MenuDef[], admin: boolean, depth = 0): object[] {
  return defs
    .filter((m) => admin || m.user)
    .map((m) => ({
      code: m.code,
      label: admin ? m.label : (m.userLabel ?? m.label),
      path: m.path ?? null,
      icon: m.icon ?? null,
      menu_type: menuType(depth),
      ...(m.children ? { children: menuTree(m.children, admin, depth + 1) } : {}),
    }));
}

/** 메뉴 관리 화면용 원장(평탄화) */
function menuLedger(): AdminMenu[] {
  const out: AdminMenu[] = [];
  const walk = (defs: MenuDef[], parent: number | null, depth: number) =>
    defs.forEach((m, i) => {
      const id = out.length + 1;
      out.push({
        id, parent_id: parent, menu_type: menuType(depth), code: m.code, label: m.label, path: m.path ?? null,
        icon: m.icon ?? null, sort_order: (i + 1) * 10, is_active: true, roles: m.user ? ["admin", "user"] : ["admin"],
      });
      if (m.children) walk(m.children, id, depth + 1);
    });
  walk(MENUS, null, 0);
  return out;
}

// ── 사용자·프로젝트 멤버·클러스터 접근 권한 ───────────────────────────
const portalUsers: PortalUser[] = DEMO_USERS.map((u) => ({ id: u.id, username: u.username, name: u.name, org: u.org, status: "active" }));

function membersOf(projectId: string): ProjectMember[] | undefined {
  const p = DEMO_PROJECTS.find((x) => x.id === projectId);
  return p?.members.map((m) => {
    const u = DEMO_USERS.find((x) => x.username === m.username)!;
    return { userId: u.id, username: u.username, name: u.name, org: u.org, email: u.email, role: m.role, createdAt: p.createdAt };
  });
}

// 클러스터 ↔ 프로젝트(네임스페이스) — 워크스페이스가 놓인 클러스터에 그 프로젝트가 접근한다
const clusterAccess = (clusterId: string): ClusterAccess[] =>
  DEMO_WORKSPACES.filter((w) => w.clusterId === clusterId).map((w) => ({ projectId: w.projectId, namespace: w.name, createdAt: daysAgo(14) }));

const clusterIdsOf = (username: string) => {
  const mine = new Set(projectIdsOf(username));
  return [C_GPU, C_NPU].filter((c) => clusterAccess(c).some((a) => mine.has(a.projectId)));
};

const orgs: Org[] = [
  { id: "1", name: "openKcloud" },
  { id: "2", name: "예시 연구소" },
  { id: "3", name: "예시 대학교" },
];

// 가속기 product_id → 모델명 (Cyborg 가 모델명을 주지 않는 장치용)
const accelModels: AccelModel[] = [
  { productId: "26b9", vendor: "10de", model: "L40S" },
  { productId: "20b5", vendor: "10de", model: "A100" },
  { productId: "0001", vendor: "1ed2", model: "RNGD" },
  { productId: "1220", vendor: "1eff", model: "ATOM" },
];

// 공개키는 형식만 갖춘 예시 값이다(대응하는 개인키 없음)
const sshKeys: Record<string, SshKey[]> = {
  admin: [
    { id: "1", name: "admin-laptop", publicKey: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLE0 admin@example", fingerprint: "SHA256:EXAMPLEadminEXAMPLEadminEXAMPLEadminEXAMPLE0", createdAt: daysAgo(60), vmCount: 1 },
  ],
  user: [
    { id: "2", name: "user-workstation", publicKey: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLE1 user@example", fingerprint: "SHA256:EXAMPLEuserEXAMPLEuserEXAMPLEuserEXAMPLEuser01", createdAt: daysAgo(45), vmCount: 2 },
    { id: "3", name: "user-notebook", publicKey: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLE2 user@example", fingerprint: "SHA256:EXAMPLEuserEXAMPLEuserEXAMPLEuserEXAMPLEuser02", createdAt: daysAgo(9), vmCount: 0 },
  ],
};

// ── 자원 신청(티켓) ──────────────────────────────────────────────────
const ADMIN = { by: "admin", name: "데모 관리자", org: "openKcloud" };
const who = (username: string) => {
  const u = DEMO_USERS.find((x) => x.username === username)!;
  return { requestedBy: u.username, requestedByName: u.name, requesterOrgName: u.org };
};
const proj = (id: string) => ({ projectId: id, projectName: projectName(id), orgId: null, orgName: null });
const approved = (at: string) => ({ approvedBy: ADMIN.by, approvedByName: ADMIN.name, approvedByOrgName: ADMIN.org, approvedAt: at });
const started = (at: string) => ({ provisioningBy: ADMIN.by, provisioningByName: ADMIN.name, provisioningByOrgName: ADMIN.org, provisioningAt: at });
const finished = (at: string) => ({ finishedBy: ADMIN.by, finishedByName: ADMIN.name, finishedByOrgName: ADMIN.org, finishedAt: at });

const tickets: ResourceRequest[] = [
  {
    id: "TKT-2026-0007", type: "vm", status: "pending", ...who("user"), requestedAt: minutesAgo(35), ...proj(P_LLM),
    title: "추론 시험용 NPU 서버", vmName: "llm-npu-test", purpose: "언어 모델 NPU 추론 지연 시간 측정",
    networkType: "internal", floatingIp: false, flavorId: "demo-flavor-npu-rngd", flavorName: "n1.rngd.xlarge", vcpu: 16, ramGb: 64, diskGb: 100,
    imageId: "demo-image-ubuntu-2204", imageName: "ubuntu-22.04-server", cloudInit: true, keypairId: "2", keypairName: "user-workstation",
    deviceProfile: "rngd-x1", accelerators: [{ kind: "NPU", count: 1 }],
  },
  {
    id: "TKT-2026-0006", type: "cluster", status: "approved", ...who("researcher-a"), requestedAt: hoursAgo(20), ...proj(P_LLM),
    title: "추론 서비스용 클러스터", clusterName: "svc-llm-01", purpose: "언어 모델 추론 서비스 운영",
    templateId: "demo-template-k8s-131", templateName: "k8s-v1.31-gpu", kubeVersion: "v1.31.4",
    masterCount: 1, masterFlavorId: "demo-flavor-m1-large", masterFlavorName: "m1.large", masterVcpu: 4, masterRamGb: 8,
    nodeCount: 2, flavorId: "demo-flavor-gpu-l40s", flavorName: "g1.l40s.xlarge", vcpu: 16, ramGb: 64,
    deviceProfile: "l40s-x1", accelerators: [{ kind: "GPU", count: 1 }], namespace: "llm-serving",
    ...approved(hoursAgo(18)),
  },
  {
    id: "TKT-2026-0005", type: "vm", status: "failed", ...who("researcher-b"), requestedAt: daysAgo(2), ...proj(P_NPU),
    title: "ATOM 평가 서버", vmName: "npu-atom-bench", purpose: "NPU 벤치마크 실행",
    networkType: "internal", floatingIp: true, flavorId: "demo-flavor-npu-atom", flavorName: "n1.atom.large", vcpu: 8, ramGb: 32, diskGb: 100,
    imageId: "demo-image-ubuntu-2204", imageName: "ubuntu-22.04-server", cloudInit: true, novaKeypair: "researcher-b-key",
    deviceProfile: "atom-x2", accelerators: [{ kind: "NPU", count: 2 }],
    provisionSpec: { networkId: "demo-net-npu", networkName: "npu-eval-net", networkKind: "project", floatingNetworkId: "demo-net-public", floatingNetworkName: "public", securityGroups: ["default"] },
    ...approved(daysAgo(2)), ...started(hoursAgo(40)), ...finished(hoursAgo(40)),
    errorMessage: "가속기 바인딩 실패: 요청한 디바이스 프로파일(atom-x2)에 맞는 여유 장치가 없습니다.",
  },
  {
    id: "TKT-2026-0004", type: "ai-workspace", status: "completed", ...who("user"), requestedAt: daysAgo(15), ...proj(P_VISION),
    workspaceName: "vision-lab", clusterId: C_GPU, clusterName: "svc-gpu-01", purpose: "영상 인식 모델 학습용 노트북·파이프라인",
    cpu: 32, memoryGi: 128, acceleratorCount: 2, storageGi: 500,
    ...approved(daysAgo(15)), ...started(daysAgo(14)), ...finished(daysAgo(14)), result: { namespace: "vision-lab" },
  },
  {
    id: "TKT-2026-0003", type: "vm", status: "rejected", ...who("researcher-a"), requestedAt: daysAgo(21), ...proj(P_LLM),
    title: "대형 학습 서버", vmName: "llm-train-big", purpose: "언어 모델 미세 조정",
    networkType: "external", floatingIp: false, flavorId: "demo-flavor-gpu-a100", flavorName: "g1.a100.4xlarge", vcpu: 64, ramGb: 256, diskGb: 200,
    imageId: "demo-image-ubuntu-2204", imageName: "ubuntu-22.04-server", cloudInit: true,
    deviceProfile: "a100-x2", accelerators: [{ kind: "GPU", count: 2 }],
    approvedRejectBy: ADMIN.by, approvedRejectByName: ADMIN.name, approvedRejectByOrgName: ADMIN.org, approvedRejectAt: daysAgo(20),
    approvedRejectReason: "프로젝트 쿼터(GPU 2장)를 넘는 신청입니다. 쿼터 조정 후 다시 신청해 주세요.",
  },
  {
    id: "TKT-2026-0002", type: "cluster", status: "completed", ...who("user"), requestedAt: daysAgo(56), ...proj(P_VISION),
    title: "학습용 GPU 클러스터", clusterName: "svc-gpu-01", purpose: "영상 인식 모델 분산 학습",
    templateId: "demo-template-k8s-131", templateName: "k8s-v1.31-gpu", kubeVersion: "v1.31.4",
    // 노드 구성은 shared.ts 의 svc-gpu-01 과 같다(L40S 노드로 신청, A100 노드 그룹은 나중에 추가)
    masterCount: 1, masterFlavorId: "demo-flavor-m1-xlarge", masterFlavorName: "m1.xlarge", masterVcpu: 8, masterRamGb: 32,
    nodeCount: 1, flavorId: "demo-flavor-gpu-l40s-2x", flavorName: "g1.l40s.2xlarge", vcpu: 32, ramGb: 256,
    deviceProfile: "l40s-x2", accelerators: [{ kind: "GPU", count: 2 }], namespace: "vision-lab",
    ...approved(daysAgo(56)), ...started(daysAgo(55)), ...finished(daysAgo(55)), result: { clusterId: C_GPU, namespace: "vision-lab" },
  },
  {
    id: "TKT-2026-0001", type: "vm", status: "completed", ...who("user"), requestedAt: daysAgo(61), ...proj(P_VISION),
    title: "데이터 전처리 서버", vmName: "vision-prep-01", purpose: "학습 데이터 전처리",
    networkType: "internal", floatingIp: true, flavorId: "demo-flavor-gpu-l40s", flavorName: "g1.l40s.xlarge", vcpu: 16, ramGb: 64, diskGb: 100,
    imageId: "demo-image-ubuntu-2204", imageName: "ubuntu-22.04-server", cloudInit: true, keypairId: "2", keypairName: "user-workstation",
    deviceProfile: "l40s-x1", accelerators: [{ kind: "GPU", count: 1 }],
    provisionSpec: { networkId: "demo-net-vision", networkName: "vision-lab-net", networkKind: "project", floatingNetworkId: "demo-net-public", floatingNetworkName: "public", securityGroups: ["default"] },
    ...approved(daysAgo(61)), ...started(daysAgo(60)), ...finished(daysAgo(60)),
    result: { serverId: "demo-server-vision-prep-01", fixedIp: "10.10.1.21", floatingIp: "192.0.2.21" },
  },
];

// 진행 단계 — 이름은 cmn_code(TKT_PROVISION_STEP_IAAS·PAAS·AINB) 와 같다
const STEP_NAMES: Record<ResourceRequest["type"], [string, string][]> = {
  vm: [["create_server", "가상머신 생성"], ["attach_network", "네트워크 연결"], ["attach_volume", "스토리지 연결"], ["bind_accelerator", "가속기 바인딩"], ["wait_active", "부팅 완료"]],
  cluster: [["check_creatable", "클러스터 생성 가능 여부 확인중"], ["create_cluster", "클러스터 생성"], ["setup_cluster", "네임스페이스 및 접근 권한"]],
  "ai-workspace": [["check_request", "신청 확인"], ["create_workspace", "워크스페이스 생성"], ["check_ready", "사용 준비 확인"]],
};

function stepsOf(t: ResourceRequest): ProvisionStepsResp {
  const names = STEP_NAMES[t.type];
  const began = t.provisioningAt ? Date.parse(t.provisioningAt) : 0;
  // 실패한 신청은 가속기 바인딩(4번째 단계)에서 멈춘 것으로 보여 준다
  const failAt = t.status === "failed" ? Math.min(3, names.length - 1) : -1;
  const stepItems: ProvisionStep[] = names.map(([code, message], i) => {
    let status: ProvStepStatus = "waiting";
    if (began) status = failAt < 0 || i < failAt ? "done" : i === failAt ? "failed" : "waiting";
    const at = (sec: number) => new Date(began + sec * 1000).toISOString();
    return {
      seq: i + 1, code, message, status, details: [],
      ...(status === "done" || status === "failed" ? { startedAt: at(i * 40), endedAt: at(i * 40 + 35) } : {}),
      ...(status === "failed" ? { error: t.errorMessage } : {}),
    };
  });
  return { status: t.status, now: new Date().toISOString(), attempt: began ? 1 : 0, errorMessage: t.errorMessage, result: t.result, queue: null, items: stepItems };
}

const nameCheck = () => HttpResponse.json({ available: true, reason: null });

export const coreDemoHandlers = [
  // 로그인 — 데모는 Keycloak 을 거치지 않는다(lib/auth.ts). 다른 모듈이 물어볼 때를 위한 응답
  http.get("/api/core/auth/me", () => {
    const u = currentDemoUser();
    return HttpResponse.json({ id: u.id, username: u.username, name: u.name, email: u.email, org: u.org, role: u.role, projectIds: projectIdsOf(u.username) });
  }),
  http.get("/api/core/auth/session", () => HttpResponse.json({ active: true })),
  http.post("/api/core/auth/logout", () => new HttpResponse(null, { status: 204 })),

  http.get("/api/core/menus", () => {
    const admin = isDemoAdmin();
    return HttpResponse.json({ role: admin ? "admin" : "user", sections: menuTree(MENUS, admin) });
  }),
  http.get("/api/core/menus/all", () => items(menuLedger())),

  http.get("/api/core/users", () => items(portalUsers)),
  http.get("/api/core/orgs", () => items(orgs)),
  http.get("/api/core/my-projects", () => HttpResponse.json({ projectIds: projectIdsOf(currentDemoUser().username) })),
  http.get("/api/core/my-cluster-ids", () => HttpResponse.json({ clusterIds: clusterIdsOf(currentDemoUser().username) })),
  http.get("/api/core/projects/member-counts", () =>
    HttpResponse.json({ counts: Object.fromEntries(DEMO_PROJECTS.map((p) => [p.id, p.members.length])) })),
  http.get("/api/core/projects/:projectId/members", ({ params }) => {
    const list = membersOf(String(params.projectId));
    return list ? items(list) : items([]);
  }),
  http.get("/api/core/clusters/:clusterId/access", ({ params }) => items(clusterAccess(String(params.clusterId)))),
  // 관리자 클러스터 화면이 열릴 때 자동으로 부르는 정리 요청 — 정리할 것이 없다고 답한다
  http.post("/api/core/clusters/access/reconcile", () => HttpResponse.json({ purged: 0 })),
  http.get("/api/core/accel-models", () => items(accelModels)),
  http.get("/api/core/ssh-keys", () => items(sshKeys[currentDemoUser().username] ?? [])),

  // 자원 신청
  http.get("/api/core/tickets/projects", async () => {
    await delay(100);
    const u = currentDemoUser();
    const list: TicketProject[] = DEMO_PROJECTS
      .filter((p) => isDemoAdmin() || p.members.some((m) => m.username === u.username))
      .map((p) => ({
        id: p.id, name: p.name, orgId: null, orgName: null,
        role: isDemoAdmin() ? "admin" : p.members.find((m) => m.username === u.username)!.role,
      }));
    return items(list);
  }),
  http.get("/api/core/tickets/vm-name-check", nameCheck),
  http.get("/api/core/tickets/cluster-name-check", nameCheck),
  http.get("/api/core/tickets", async ({ request }) => {
    await delay(120);
    const q = new URL(request.url).searchParams;
    // 사용자는 서버가 본인 신청만 준다. 관리자는 requestedBy 가 없으면 전체
    const requestedBy = isDemoAdmin() ? q.get("requestedBy") : currentDemoUser().username;
    const list = tickets.filter((t) =>
      (!requestedBy || t.requestedBy === requestedBy) &&
      (!q.get("status") || q.get("status") === "all" || t.status === q.get("status")) &&
      (!q.get("type") || q.get("type") === "all" || t.type === q.get("type")));
    return HttpResponse.json({ items: list, total: list.length });
  }),
  http.get("/api/core/tickets/:id/steps", ({ params }) => {
    const t = tickets.find((x) => x.id === params.id);
    return t ? HttpResponse.json(stepsOf(t)) : notFound("신청");
  }),
];
