/* 데모 실행(npm run demo) — MNT-IAAS(OpenStack 자원) 조회 API 의 예시 응답.
 * 화면(lib/iaas-api.ts)이 부르는 GET /api/iaas/* 를 실제 백엔드(MNT-IAAS/app/routers)와 같은 모양으로 돌려준다.
 * 예시 데이터와 계산은 iaas-data.ts 에 있다. 생성·변경·삭제는 index.ts 의 공통 응답(403 DEMO_READONLY)이 받는다.
 * 백엔드처럼 사용자 역할이면 소속 프로젝트 자원만(공개 이미지·공유망·외부망은 함께) 보이고, 관리자 전용 조회는 403 이다.
 * 기존 목업 화면이 쓰는 centers·zones·pools·networks-base·instances 는 다루지 않는다(mocks/handlers/iaas.ts 그대로). */
import { http, HttpResponse, delay, type HttpHandler, type JsonBodyType } from "msw";
import { DEMO_PROJECTS, currentDemoUser, isDemoAdmin, items, notFound, projectIdsOf, type DemoProject } from "./shared";
import {
  acceleratorDevices, deviceProfiles, diagnostics, fipTargets, flavors, imageDetail, images, ipCheck, keypairs, networkDetail,
  networkSummary, networks, placementPreview, projectImages, projectNetworks, projectSecurityGroups, projectSubnets, routerDetail,
  routerSummary, routers, securityGroups, serverDetail, serverSummary, servers, sgDetail, sgSummary, storagePools, tenant,
  volumeDetail, volumeTypes, volumes,
} from "./iaas-data";

type Ctx = { params: Record<string, string>; url: URL };
type Resolve = (c: Ctx) => Response;

/** GET /api/iaas<path> — 로딩 표시가 보이게 조금 늦게 응답한다 */
const get = (path: string, resolve: Resolve): HttpHandler =>
  http.get(`/api/iaas${path}`, async ({ params, request }) => {
    await delay(80);
    return resolve({ params: params as Ctx["params"], url: new URL(request.url) }) as HttpResponse<JsonBodyType>;
  });

const json = (body: JsonBodyType) => HttpResponse.json(body);
const forbidden = (detail = "소속 프로젝트의 자원이 아닙니다.") => HttpResponse.json({ detail, code: "FORBIDDEN" }, { status: 403 });

// ── 권한 범위(백엔드 auth.py 의 scoped · ensure_project · require_admin) ──
const can = (projectId: string) => isDemoAdmin() || projectIdsOf(currentDemoUser().username).includes(projectId);

/** 목록 — 관리자는 전체, 사용자는 소속 프로젝트 것(+ also 가 참인 공용 항목) */
const scoped = <T extends { tenantId: string }>(list: T[], also?: (x: T) => boolean) =>
  items(list.filter((x) => can(x.tenantId) || also?.(x)));

/** 상세 — 목록에 없는 ID 는 404, 소속 프로젝트 것이 아니면 403(open 이 참이면 누구나) */
const byId = <T extends { id: string; tenantId: string }>(what: string, list: T[], body: (x: T, c: Ctx) => Response, open?: (x: T) => boolean): Resolve =>
  (c) => {
    const x = list.find((v) => v.id === c.params.id);
    return !x ? notFound(what) : can(x.tenantId) || open?.(x) ? body(x, c) : forbidden();
  };

const adminOnly = (resolve: Resolve): Resolve => (c) => (isDemoAdmin() ? resolve(c) : forbidden("관리자만 할 수 있습니다."));

/** GET /api/iaas/projects/:id<path> — 프로젝트 멤버만 */
const inProject = (path: string, body: (p: DemoProject) => Response) =>
  get(`/projects/:id${path}`, ({ params }) => {
    const p = DEMO_PROJECTS.find((x) => x.id === params.id);
    return !p ? notFound("프로젝트") : can(p.id) ? body(p) : forbidden();
  });

const isPublic = (x: { visibility: string }) => x.visibility === "public";

export const iaasDemoHandlers: HttpHandler[] = [
  // ── 프로젝트(Keystone) — 쿼터는 ?detail=true 와 상세에서만 ──
  get("/projects", ({ url }) => items(DEMO_PROJECTS.filter((p) => can(p.id)).map((p) => tenant(p, url.searchParams.get("detail") === "true")))),
  inProject("", (p) => json(tenant(p, true))),
  // 자원 신청·승인 화면 — 프로젝트가 쓸 수 있는 자원(플레이버는 모두 공개)
  inProject("/flavors", () => items(flavors)),
  inProject("/images", (p) => items(projectImages(p.id))),
  inProject("/networks", (p) => items(projectNetworks(p.id))),
  inProject("/security-groups", (p) => items(projectSecurityGroups(p.id))),
  inProject("/subnets", (p) => items(projectSubnets(p.id))),
  inProject("/fip-targets", (p) => items(fipTargets(p.id))),

  // ── 가상서버(Nova) ──
  get("/servers", () => scoped(servers.map(serverSummary))),
  get("/servers/:id", byId("가상서버", servers, (s) => json(serverDetail(s)))),
  // 실행 중이 아니면 Nova 가 진단을 거절한다(화면은 ACTIVE 일 때만 부른다)
  get("/servers/:id/diagnostics", byId("가상서버", servers, (s) => (s.status === "ACTIVE" ? json(diagnostics(s)) : notFound("진단 값")))),
  // 웹 콘솔(noVNC) 주소는 주지 않는다 — 화면이 새 창을 닫고 안내 문구를 보여 준다
  get("/servers/:id/console", byId("가상서버", servers, () => notFound("웹 콘솔"))),

  // ── 플레이버 · 가속기(Nova · Cyborg · Placement) ──
  get("/flavors", () => items(flavors)),
  get("/device-profiles", () => items(deviceProfiles)),
  get("/accelerator-devices", adminOnly(() => items(acceleratorDevices))),
  get("/placement-preview", adminOnly(({ url }) => {
    const want = url.searchParams.get("flavorId");
    const f = flavors.find((x) => x.id === want || x.name === want);
    return f ? json(placementPreview(f, url.searchParams.get("projectId") ?? "")) : notFound("플레이버");
  })),

  // ── 이미지(Glance) — 공개 이미지는 누구나 ──
  get("/images", () => scoped(images, isPublic)),
  get("/images/:id", byId("이미지", images, (i) => json(imageDetail(i)), isPublic)),

  // ── 키페어(Nova) — 클러스터 노드·관리자용. 사용자 SSH 키(MNT-CORE)와 별개 ──
  get("/keypairs", () => items(keypairs)),

  // ── 네트워크 · 라우터 · 보안 그룹(Neutron) ──
  get("/networks", () => scoped(networks.map(networkSummary), (n) => n.type !== "tenant")),
  get("/networks/:id", byId("네트워크", networks, (n) => json(networkDetail(n)))),
  get("/networks/:id/ip-check", adminOnly(byId("네트워크", networks, (n, { url }) => json(ipCheck(n, url.searchParams.get("ip") ?? ""))))),
  get("/routers", adminOnly(() => items(routers.map(routerSummary)))),
  get("/routers/:id", adminOnly(byId("라우터", routers, (r) => json(routerDetail(r))))),
  get("/security-groups", () => scoped(securityGroups.map(sgSummary))),
  get("/security-groups/:id", byId("보안 그룹", securityGroups, (g) => json(sgDetail(g)))),

  // ── 볼륨 · 스토리지(Cinder) ──
  get("/volumes", () => scoped(volumes)),
  get("/volumes/:id", byId("볼륨", volumes, (v) => json(volumeDetail(v)))),
  get("/volume-types", () => items(volumeTypes)),
  get("/storage-capacity", () => items(storagePools)),
];
