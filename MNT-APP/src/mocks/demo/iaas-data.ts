/* 데모 실행(npm run demo) — MNT-IAAS(OpenStack) 예시 데이터.
 * 프로젝트·클러스터 노드·가속기 모델은 shared.ts 값을 쓰고, 플레이버·이미지·네트워크·가상서버·볼륨은 여기서 정한다.
 * 포트·Floating IP·가속기 장치·쿼터 사용량·배치 미리보기는 그 표에서 계산한다(목록·상세가 서로 어긋나지 않게).
 * ID 는 "demo-<종류>-<이름>" 형식 — core.ts 의 자원 신청 예시가 같은 ID 를, paas.ts 의 클러스터 템플릿이 같은 이름
 * (플레이버·노드 이미지·외부망 public)을 가리킨다. 모두 지어낸 값이다. */
import type { IaasNetwork, ProvNetwork, SecurityGroup, Tenant } from "@/lib/types";
import type {
  AcceleratorDevice, DeviceProfile, FipTarget, FlavorSummary, ImageDetail, ImageSummary, NetworkDetail, NovaKeypair,
  PlacementPreview, ProjectImage, ProjectSubnet, RouterDetail, RouterSummary, SecurityGroupDetail, ServerDetail,
  ServerDiagnostics, ServerSummary, SgRule, SgSummary, StoragePool, VolumeDetail, VolumeSnapshot, VolumeSummary, VolumeTypeOpt,
} from "@/lib/iaas-api";
import {
  ACCEL, DEMO_CLUSTERS, DEMO_PROJECTS, P_LLM, P_NPU, P_VISION, daysAgo, hoursAgo, minutesAgo,
  type AccelKey, type DemoNode, type DemoProject,
} from "./shared";

const id = (kind: string, name: string) => `demo-${kind}-${name}`;
const sum = <T>(list: T[], of: (x: T) => number) => list.reduce((a, x) => a + of(x), 0);
const hash = (s: string) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);

// ── 가속기(Cyborg) ────────────────────────────────────────────────
// product_id 는 core.ts 의 모델명 매핑(accel-models)과 같은 값 — 트레잇 끝자리로도 쓴다(CUSTOM_NVIDIA_26B9)
const CYBORG: Record<AccelKey, { rc: string; type: string; vendorId: string; productId: string }> = {
  l40s: { rc: "PGPU", type: "GPU", vendorId: "10de", productId: "26b9" },
  a100: { rc: "PGPU", type: "GPU", vendorId: "10de", productId: "20b5" },
  rngd: { rc: "CUSTOM_AICHIP", type: "AICHIP", vendorId: "1ed2", productId: "0001" },
  atom: { rc: "CUSTOM_AICHIP", type: "AICHIP", vendorId: "1eff", productId: "1220" },
};
const traitOf = (k: AccelKey) => `CUSTOM_${ACCEL[k].vendor.toUpperCase()}_${CYBORG[k].productId.toUpperCase()}`;

// 디바이스 프로파일 — 이름은 "<모델>-x<장수>". Cyborg 는 장치 1장마다 group 하나를 둔다
const DP: Record<string, { key: AccelKey; count: number }> = Object.fromEntries(
  ([["l40s", 1], ["l40s", 2], ["a100", 2], ["rngd", 1], ["rngd", 2], ["atom", 2], ["atom", 4]] as [AccelKey, number][])
    .map(([key, count]) => [`${key}-x${count}`, { key, count }]),
);
export const deviceProfiles: DeviceProfile[] = Object.entries(DP).map(([name, { key, count }]) => ({
  name,
  uuid: id("dp", name),
  description: `${ACCEL[key].vendor} ${ACCEL[key].model} ${count}장`,
  accelerators: [{ kind: ACCEL[key].kind, count }],
  groups: Array.from({ length: count }, () => ({ [`resources:${CYBORG[key].rc}`]: "1", [`trait:${traitOf(key)}`]: "required" })),
}));

// ── 플레이버(Nova) ────────────────────────────────────────────────
const flavor = (slug: string, name: string, vcpus: number, ramGb: number, diskGb: number, dp?: string): FlavorSummary => ({
  id: id("flavor", slug), name, vcpus, ramMb: ramGb * 1024, diskGb, isPublic: true,
  accelerator: dp ?? null,
  accelerators: dp ? [{ kind: ACCEL[DP[dp].key].kind, count: DP[dp].count }] : [],
  deviceProfileMissing: false,
});
export const flavors: FlavorSummary[] = [
  flavor("m1-medium", "m1.medium", 2, 4, 0), // 디스크 0 — 신청할 때 부팅 볼륨 크기를 입력한다
  flavor("m1-large", "m1.large", 4, 8, 80),
  flavor("m1-xlarge", "m1.xlarge", 8, 32, 100),
  flavor("gpu-l40s", "g1.l40s.xlarge", 16, 64, 100, "l40s-x1"),
  flavor("gpu-l40s-2x", "g1.l40s.2xlarge", 32, 256, 100, "l40s-x2"),
  flavor("gpu-a100-2x", "g1.a100.2xlarge", 32, 256, 100, "a100-x2"),
  flavor("gpu-a100", "g1.a100.4xlarge", 64, 256, 200, "a100-x2"),
  flavor("npu-rngd", "n1.rngd.xlarge", 16, 64, 100, "rngd-x1"),
  flavor("npu-rngd-2x", "n1.rngd.2xlarge", 32, 128, 100, "rngd-x2"),
  flavor("npu-atom", "n1.atom.large", 8, 32, 100, "atom-x2"),
  flavor("npu-atom-4x", "n1.atom.2xlarge", 32, 128, 100, "atom-x4"),
];
const F = (slug: string) => flavors.find((f) => f.id === id("flavor", slug))!;
const accelOf = (f: FlavorSummary) => (f.accelerator ? DP[f.accelerator] : undefined);
// 클러스터 노드(shared)의 플레이버 — vCPU·메모리·가속기가 같은 것, 없으면 가속기만 같은 것
const nodeFlavor = (n: DemoNode) => {
  const same = flavors.filter((f) => f.accelerator === (n.accel ? `${n.accel}-x${n.accelCount ?? 1}` : null));
  return same.find((f) => f.vcpus === n.cpu && f.ramMb === n.memoryGb * 1024) ?? same[0] ?? F("m1-xlarge");
};

// ── 컴퓨트 노드(하이퍼바이저) — 가속기는 노드마다 한 모델 ─────────
interface Host { name: string; vcpu: number; ramGb: number; accel?: AccelKey; devices: number }
const HOSTS: Host[] = [
  { name: "compute-01", vcpu: 64, ramGb: 256, devices: 0 },
  { name: "gpu-node-01", vcpu: 96, ramGb: 512, accel: "l40s", devices: 4 },
  { name: "gpu-node-02", vcpu: 64, ramGb: 512, accel: "a100", devices: 2 },
  { name: "npu-node-01", vcpu: 96, ramGb: 384, accel: "rngd", devices: 4 },
  { name: "npu-node-02", vcpu: 64, ramGb: 256, accel: "atom", devices: 4 },
];

// ── 이미지(Glance) ────────────────────────────────────────────────
const image = (slug: string, name: string, os: string, osVersion: string, sizeGb: number, minDisk: number, days: number,
  o: Partial<ImageSummary> = {}): ImageSummary => ({
  id: id("image", slug), name, tenantId: "", os, osVersion, kubeVersion: "", diskFormat: "qcow2", containerFormat: "bare",
  sizeGb, visibility: "public", status: "active", protected: true, minDisk, minVolumeGb: Math.max(minDisk, Math.ceil(sizeGb)),
  minRam: 0, createdAt: daysAgo(days), ...o,
});
// 클러스터 노드 이미지 — 클러스터 템플릿(paas.ts)이 이름으로 가리키므로 ID 를 이름과 같게 둔다
const kubeImage = (kube: string, days: number) => {
  const name = `ubuntu-22.04-kube-v${kube}`;
  return image(name, name, "ubuntu", "22.04", 7.8, 20, days, { id: name, kubeVersion: kube, diskFormat: "raw" });
};
export const images: ImageSummary[] = [
  image("ubuntu-2204", "ubuntu-22.04-server", "ubuntu", "22.04", 0.62, 10, 120),
  image("rocky-9", "rocky-9.4-genericcloud", "rocky", "9.4", 1.02, 10, 96),
  image("cirros", "cirros-0.6.2", "cirros", "0.6.2", 0.02, 1, 120), // cloud-init 없음 — 키페어를 넣을 수 없다
  kubeImage("1.31.4", 64),
  kubeImage("1.30.8", 70),
  kubeImage("1.29.10", 75),
  image("vision-prep-base", "vision-prep-base", "ubuntu", "22.04", 6.3, 40, 21, { tenantId: P_VISION, visibility: "private", protected: false }),
  image("debian-12", "debian-12-genericcloud", "debian", "12", 0, 0, 0, { status: "importing", protected: false, createdAt: minutesAgo(12) }),
];
const UBUNTU = images[0];
const cloudInit = (i: ImageSummary) => i.os !== "cirros";

/** 이미지 상세 — 속성(메타데이터) 포함 */
export const imageDetail = (i: ImageSummary): ImageDetail => ({
  ...i,
  properties: {
    os_distro: i.os, os_version: i.osVersion ?? "", architecture: "x86_64", hw_disk_bus: "virtio",
    ...(i.kubeVersion ? { kube_version: i.kubeVersion } : {}),
    ...(cloudInit(i) ? {} : { okc_cloud_init: "false" }),
  },
});

// ── 네트워크(Neutron) — 네트워크마다 서브넷 하나 ──────────────────
export interface Net { slug: string; id: string; name: string; tenantId: string; type: IaasNetwork["type"]; vlan: number; cidr: string; dhcp: boolean }
const net = (slug: string, name: string, tenantId: string, type: Net["type"], vlan: number, cidr: string, dhcp = true): Net =>
  ({ slug, id: id("net", slug), name, tenantId, type, vlan, cidr, dhcp });
export const networks: Net[] = [
  net("public", "public", "", "external", 100, "192.0.2.0/24", false),
  net("shared", "shared-svc-net", "", "shared", 110, "10.20.0.0/24"), // 공용 서비스망 — DNS(.2)·NFS
  net("vision", "vision-lab-net", P_VISION, "tenant", 1001, "10.10.1.0/24"),
  net("llm", "llm-serving-net", P_LLM, "tenant", 1002, "10.10.2.0/24"),
  net("npu", "npu-eval-net", P_NPU, "tenant", 1003, "10.10.3.0/24"),
  // 서비스 클러스터 노드망 — 노드 IP(shared)가 속한 /24
  ...DEMO_CLUSTERS.map((c, i) => net(c.name, `${c.name}-net`, c.projectId, "tenant", 1011 + i, c.nodes[0].ip.replace(/\d+$/, "0/24"))),
];
const NET = (slug: string) => networks.find((n) => n.slug === slug)!;
const hostIp = (n: Net, host: number) => n.cidr.replace(/\d+\/\d+$/, String(host)); // 서브넷 안 주소 — .1 게이트웨이, .2 DHCP
const DNS = hostIp(NET("shared"), 2); // paas.ts 의 클러스터 템플릿 DNS 와 같은 주소
const subnetOf = (n: Net) => ({ id: id("subnet", n.slug), name: `${n.name.replace(/-net$/, "")}-subnet`, cidr: n.cidr });

// 라우터 — 외부 게이트웨이가 있는 라우터는 그 프로젝트의 망 전부에 붙어 있다(그 서브넷이 인터넷망)
export interface Rtr { id: string; name: string; tenantId: string; externalIp: string; nets: Net[]; routes: { destination: string; nexthop: string }[] }
const router = (slug: string, tenantId: string, externalIp: string, routes: Rtr["routes"] = []): Rtr => ({
  id: id("router", slug), name: `${slug}-router`, tenantId, externalIp, routes,
  nets: externalIp ? networks.filter((n) => n.type === "tenant" && n.tenantId === tenantId) : [],
});
export const routers: Rtr[] = [
  router("vision-lab", P_VISION, "192.0.2.101"),
  router("llm-serving", P_LLM, "192.0.2.102", [{ destination: "10.50.0.0/16", nexthop: "10.10.2.250" }]),
  router("npu-eval", P_NPU, "192.0.2.103"),
  router("llm-lab", P_LLM, ""), // 외부망 없이 꺼 둔 라우터
];
const internet = (n: Net) => routers.some((r) => r.nets.includes(n));

// ── 보안 그룹 ─────────────────────────────────────────────────────
export interface Sg { id: string; name: string; tenantId: string; desc: string; rules: SgRule[] }
type Ingress = [protocol: string | null, portMin: number | null, portMax: number | null, remote: string | null]; // remote: CIDR · null(전체) · "self"(같은 그룹)
const SELF: Ingress = [null, null, null, "self"];
function sg(slug: string, name: string, tenantId: string, desc: string, ingress: Ingress[]): Sg {
  const sgId = id("sg", slug);
  const rules: Omit<SgRule, "id">[] = [
    // Neutron 이 새 보안 그룹에 넣는 기본 규칙(나가는 트래픽 전부 허용)
    ...["IPv4", "IPv6"].map((ethertype) => ({ direction: "egress", ethertype, protocol: null, portMin: null, portMax: null, remoteCidr: null, remoteGroup: null })),
    ...ingress.map(([protocol, portMin, portMax, remote]) => ({
      direction: "ingress", ethertype: "IPv4", protocol, portMin, portMax,
      remoteCidr: remote === "self" ? null : remote, remoteGroup: remote === "self" ? sgId : null,
    })),
  ];
  return { id: sgId, name, tenantId, desc, rules: rules.map((r, i) => ({ id: `${sgId}-rule-${i + 1}`, ...r })) };
}
export const securityGroups: Sg[] = [
  ...DEMO_PROJECTS.map((p) => sg(`${p.name}-default`, "default", p.id, "Default security group", [SELF])),
  sg("vision-ssh-web", "ssh-web", P_VISION, "SSH·웹 접속 허용", [["tcp", 22, 22, "10.0.0.0/8"], ["tcp", 80, 80, null], ["tcp", 443, 443, null]]),
  sg("llm-api", "llm-api", P_LLM, "추론 API 포트", [["tcp", 443, 443, null], ["tcp", 8000, 8100, "10.10.0.0/16"], ["icmp", null, null, "10.0.0.0/8"]]),
  ...DEMO_CLUSTERS.map((c) => sg(`k8s-${c.name}`, `k8s-${c.name}`, c.projectId, `${c.name} 노드 간 통신·API`,
    [SELF, ["tcp", 6443, 6443, null], ["tcp", 30000, 32767, "10.0.0.0/8"]])),
];
export const sgSummary = (g: Sg): SgSummary => ({ id: g.id, name: g.name, tenantId: g.tenantId, desc: g.desc, rules: g.rules.length });
export const sgDetail = (g: Sg): SecurityGroupDetail => ({ id: g.id, name: g.name, desc: g.desc, rules: g.rules });

// ── 가상서버(Nova) ────────────────────────────────────────────────
export interface Srv {
  id: string; name: string; tenantId: string; status: string; flavor: FlavorSummary; host: string;
  nics: { net: Net; ip: string; fip?: string }[];
  keyName: string | null; image: ImageSummary; volumeBoot: boolean; // 자원 신청으로 만든 서버는 볼륨 부팅, 클러스터 노드는 이미지 부팅
  sgs: string[]; createdAt: string; taskState?: string; fault?: string;
}
const srv = (name: string, tenantId: string, status: string, f: FlavorSummary, o: Partial<Srv>): Srv => ({
  id: id("server", name), name, tenantId, status, flavor: f,
  host: status === "ERROR" ? "" : HOSTS.find((h) => h.accel === accelOf(f)?.key)!.name, // ERROR — 배치되지 못함
  nics: [], keyName: null, image: UBUNTU, volumeBoot: true, sgs: ["default"], createdAt: daysAgo(1), ...o,
});
export const servers: Srv[] = [
  // 서비스 클러스터 노드(shared 의 DEMO_CLUSTERS)
  ...DEMO_CLUSTERS.flatMap((c) => c.nodes.map((n) => srv(n.name, c.projectId, "ACTIVE", nodeFlavor(n), {
    nics: [{ net: NET(c.name), ip: n.ip }], volumeBoot: false, // 키페어 없음 — 예시 템플릿에 키페어가 없다
    image: images.find((i) => i.name.endsWith(`kube-${c.k8sVersion}`)) ?? UBUNTU,
    sgs: ["default", `k8s-${c.name}`], createdAt: c.createdAt,
  }))),
  // 자원 신청으로 만든 가상서버
  srv("vision-prep-01", P_VISION, "ACTIVE", F("gpu-l40s"), {
    nics: [{ net: NET("vision"), ip: "10.10.1.21", fip: "192.0.2.21" }], keyName: "user-workstation", createdAt: daysAgo(60),
  }),
  srv("vision-dev-01", P_VISION, "SHUTOFF", F("m1-large"), {
    nics: [{ net: NET("vision"), ip: "10.10.1.34" }], keyName: "user-workstation", sgs: ["default", "ssh-web"], createdAt: daysAgo(33),
  }),
  srv("llm-gateway-01", P_LLM, "ACTIVE", F("m1-large"), {
    nics: [{ net: NET("llm"), ip: "10.10.2.11", fip: "192.0.2.41" }], keyName: "admin-laptop", sgs: ["default", "llm-api"], createdAt: daysAgo(38),
  }),
  srv("llm-batch-02", P_LLM, "ERROR", F("gpu-a100"), { fault: "No valid host was found. There are not enough hosts available.", createdAt: hoursAgo(26) }),
  srv("npu-rngd-eval", P_NPU, "BUILD", F("npu-rngd"), {
    nics: [{ net: NET("npu"), ip: "10.10.3.15" }], taskState: "spawning", keyName: "researcher-b-key", createdAt: minutesAgo(6),
  }),
];

// ── 볼륨(Cinder) ──────────────────────────────────────────────────
const vol = (name: string, tenantId: string, size: number, type: string, createdAt: string,
  o: { server?: string; device?: string; bootable?: boolean; status?: string; description?: string } = {}): VolumeSummary => ({
  id: id("vol", name), name, tenantId, size, type, status: o.status ?? (o.server ? "in-use" : "available"), bootable: !!o.bootable,
  attachments: o.server ? [{ serverId: id("server", o.server), device: o.device ?? "/dev/vda" }] : [],
  description: o.description ?? "", createdAt,
});
export const volumes: VolumeSummary[] = [
  // 볼륨 부팅 서버의 부팅 볼륨(플레이버 디스크 크기)
  ...servers.filter((s) => s.volumeBoot && s.host).map((s) => vol(`${s.name}-boot`, s.tenantId, s.flavor.diskGb, "ceph-ssd", s.createdAt, { server: s.name, bootable: true })),
  vol("vision-dataset", P_VISION, 500, "ceph-hdd", daysAgo(58), { server: "vision-prep-01", device: "/dev/vdb", description: "학습용 영상 데이터셋" }),
  vol("vision-scratch", P_VISION, 200, "ceph-ssd", daysAgo(12), { description: "임시 작업 공간" }),
  vol("llm-model-store", P_LLM, 300, "ceph-hdd", daysAgo(30), { description: "모델 가중치 보관" }),
  vol("llm-restore-test", P_LLM, 50, "ceph-ssd", daysAgo(3), { status: "error", description: "스냅샷 복원 시험" }),
];
const snap = (volume: string, n: number, size: number, days: number): VolumeSnapshot =>
  ({ id: id("snap", `${volume}-${n}`), name: `${volume}-snap-${n}`, size, status: "available", createdAt: daysAgo(days) });
const SNAPSHOTS: Record<string, VolumeSnapshot[]> = {
  [id("vol", "vision-dataset")]: [snap("vision-dataset", 1, 500, 8), snap("vision-dataset", 2, 500, 1)],
  [id("vol", "llm-model-store")]: [snap("llm-model-store", 1, 300, 14)],
};
export const volumeDetail = (v: VolumeSummary): VolumeDetail => ({ ...v, snapshots: SNAPSHOTS[v.id] ?? [] });
export const volumeTypes: VolumeTypeOpt[] = ["ceph-ssd", "ceph-hdd"].map((name) => ({ id: id("voltype", name), name }));
export const storagePools: StoragePool[] = [
  { name: "cinder@ceph-ssd#volumes-ssd", backend: "ceph-ssd", protocol: "ceph", totalGb: 20480, freeGb: 13120.5 },
  { name: "cinder@ceph-hdd#volumes-hdd", backend: "ceph-hdd", protocol: "ceph", totalGb: 81920, freeGb: 61337.2 },
];

// ── Floating IP · 포트 — 서버·라우터에서 계산 ─────────────────────
const nicPortId = (s: Srv, i: number) => id("port", `${s.name}-eth${i}`);
const fipId = (ip: string) => id("fip", ip.split(".")[3]);
const FIPS: { id: string; ip: string; tenantId: string; portId: string | null; fixedIp: string | null }[] = [
  ...servers.flatMap((s) => s.nics.flatMap((n, i) => (n.fip ? [{ id: fipId(n.fip), ip: n.fip, tenantId: s.tenantId, portId: nicPortId(s, i), fixedIp: n.ip }] : []))),
  { id: fipId("192.0.2.22"), ip: "192.0.2.22", tenantId: P_VISION, portId: null, fixedIp: null }, // 확보만 하고 연결하지 않은 주소
];

interface Port { id: string; name: string; net: Net; ip: string; mac: string; deviceOwner: string; deviceId: string; status: string; tenantId: string }
const port = (name: string, n: Net, ip: string, deviceOwner: string, deviceId: string, tenantId: string, status = "ACTIVE"): Port => ({
  id: id("port", name), name, net: n, ip, deviceOwner, deviceId, status, tenantId,
  mac: `fa:16:3e:${[16, 8, 0].map((shift) => ((hash(name) >> shift) & 0xff).toString(16).padStart(2, "0")).join(":")}`,
});
const nicState = (s: Srv) => (s.status === "ACTIVE" ? "ACTIVE" : s.status === "BUILD" ? "BUILD" : "DOWN");
const PORTS: Port[] = [
  ...servers.flatMap((s) => s.nics.map((n, i) => port(`${s.name}-eth${i}`, n.net, n.ip, "compute:nova", s.id, s.tenantId, nicState(s)))),
  ...routers.flatMap((r) => [
    ...r.nets.map((n) => port(`${r.name}-${n.slug}`, n, hostIp(n, 1), "network:router_interface", r.id, r.tenantId)),
    ...(r.externalIp ? [port(`${r.name}-gateway`, NET("public"), r.externalIp, "network:router_gateway", r.id, "")] : []),
  ]),
  ...networks.filter((n) => n.dhcp).map((n) => port(`dhcp-${n.slug}`, n, hostIp(n, 2), "network:dhcp", "dhcp-agent-01", n.tenantId)),
  ...FIPS.map((f) => port(`fip-${f.ip.split(".")[3]}`, NET("public"), f.ip, "network:floatingip", f.id, "", "N/A")),
];

// ── 화면 형식으로 바꾸기 ──────────────────────────────────────────
const VM_STATE: Record<string, [vmState: string, powerState: number]> = {
  ACTIVE: ["active", 1], SHUTOFF: ["stopped", 4], ERROR: ["error", 0], BUILD: ["building", 0],
};
const volumesOf = (s: Srv) => volumes.filter((v) => v.attachments.some((a) => a.serverId === s.id));

/** 가상서버 목록 한 줄 — fault 는 화면 타입에 없지만 백엔드가 함께 준다(ERROR 사유) */
export function serverSummary(s: Srv): ServerSummary & { fault: string | null } {
  const [vmState, powerState] = VM_STATE[s.status];
  return {
    id: s.id, name: s.name, tenantId: s.tenantId, status: s.status, vmState, taskState: s.taskState ?? null, fault: s.fault ?? null, powerState,
    flavorName: s.flavor.name, vcpus: s.flavor.vcpus, ramMb: s.flavor.ramMb, accelerator: s.flavor.accelerator, host: s.host,
    keyName: s.keyName, imageId: s.volumeBoot ? null : s.image.id, // 볼륨 부팅 서버는 Nova 에 이미지 참조가 없다
    addresses: s.nics.flatMap((n) => [
      { network: n.net.name, ip: n.ip, type: "fixed" },
      ...(n.fip ? [{ network: n.net.name, ip: n.fip, type: "floating" }] : []),
    ]),
    volumeCount: volumesOf(s).length, createdAt: s.createdAt,
  };
}

/** 가상서버 상세 — 연결 볼륨·인터페이스·보안그룹, 볼륨 부팅이면 부팅 볼륨의 원본 이미지 */
export function serverDetail(s: Srv): ServerDetail {
  const vols = volumesOf(s);
  const boot = vols.find((v) => v.bootable);
  return {
    ...serverSummary(s),
    attachedVolumes: vols.map((v) => ({ volumeId: v.id, device: v.attachments[0].device })),
    interfaces: s.nics.map((n, i) => ({ portId: nicPortId(s, i), netId: n.net.id, state: nicState(s), ips: [n.ip] })),
    securityGroups: s.sgs,
    ...(boot ? { imageId: s.image.id, imageName: s.image.name, bootVolumeId: boot.id } : {}),
  };
}

/** 하이퍼바이저 진단 — 누적 카운터. 화면이 3초 간격의 차이로 CPU 사용률·전송 속도를 계산하므로 시간에 따라 늘어나게 한다 */
export function diagnostics(s: Srv): ServerDiagnostics {
  const up = Math.max(1, (Date.now() - Date.parse(s.createdAt)) / 1000);
  const load = 0.15 + (hash(s.id) % 50) / 100; // 서버마다 다른 평균 부하(15~64%)
  return {
    state: "running", uptime: Math.round(up), numCpus: s.flavor.vcpus,
    cpuTimeNs: Math.round(s.flavor.vcpus * 1e9 * (load * up + 3 * Math.sin(up / 30))), // 평균 부하 ± 10%
    memoryMb: s.flavor.ramMb, memoryUsedMb: Math.round(s.flavor.ramMb * (0.3 + load / 2)),
    diskReadBytes: Math.round(up * 2.5e6 * load), diskWriteBytes: Math.round(up * 1.2e6 * load),
    nicRxBytes: Math.round(up * 8e5 * load), nicTxBytes: Math.round(up * 3e5 * load),
  };
}

export const networkSummary = (n: Net): IaasNetwork => ({
  id: n.id, name: n.name, tenantId: n.tenantId, poolId: n.type === "tenant" ? "" : "physnet1", cidr: n.cidr, vlan: n.vlan,
  type: n.type, shared: n.type === "shared", subnets: 1, ports: PORTS.filter((p) => p.net === n).length, status: "ACTIVE",
});

/** 네트워크 상세 — 서브넷·포트(네트워크 기준) + 라우터·보안그룹·Floating IP·쿼터(소유 프로젝트 기준 — 외부망·공유망은 비어 있다) */
export function networkDetail(n: Net): NetworkDetail {
  const own = <T extends { tenantId: string }>(list: T[]) => (n.tenantId ? list.filter((x) => x.tenantId === n.tenantId) : []);
  const quota = (used: number, max: number) => (n.tenantId ? { used, max } : { used: 0, max: 0 });
  return {
    id: n.id, name: n.name, tenantId: n.tenantId, type: n.type, vlan: n.vlan, status: "ACTIVE",
    subnets: [{
      ...subnetOf(n), gateway: hostIp(n, 1), dhcp: n.dhcp, dns: n.dhcp ? [DNS] : [],
      allocationPool: `${hostIp(n, 10)} ~ ${hostIp(n, 250)}`, internet: internet(n),
    }],
    ports: PORTS.filter((p) => p.net === n).map((p) => ({ id: p.id, name: p.name, status: p.status, mac: p.mac, ip: p.ip, deviceOwner: p.deviceOwner, vm: p.deviceId })),
    securityGroups: own(securityGroups).map((g) => ({ id: g.id, name: g.name, rules: g.rules.length, desc: g.desc })),
    routers: own(routers).map((r) => ({ id: r.id, name: r.name, status: r.externalIp ? "ACTIVE" : "DOWN", gatewayIp: r.externalIp, routes: r.routes.length, ha: false })),
    floatingIps: own(FIPS).map((f) => ({ id: f.id, ip: f.ip, portId: f.portId, mappedTo: f.fixedIp ?? "(unmapped)", status: f.portId ? "ACTIVE" : "DOWN" })),
    quotas: {
      ports: quota(own(PORTS).length, 500),
      floatingIps: quota(own(FIPS).length, 10),
      subnets: quota(own(networks).length, 100),
    },
  };
}

/** Static IP 사용 가능 여부 — 서브넷 범위·네트워크/브로드캐스트·게이트웨이·사용 중 포트(백엔드 ip_check 와 같은 순서) */
export function ipCheck(n: Net, ip: string): { available: boolean; reason: string | null } {
  const num = (v: string) => {
    const p = v.split(".").map(Number);
    return p.length === 4 && p.every((x) => Number.isInteger(x) && x >= 0 && x <= 255) ? p.reduce((a, x) => a * 256 + x, 0) : null;
  };
  const no = (reason: string) => ({ available: false, reason });
  const addr = num(ip.trim());
  if (addr === null) return no("IP 주소 형식이 올바르지 않습니다.");
  const [base, bits] = n.cidr.split("/");
  const first = num(base)!;
  const last = first + 2 ** (32 - Number(bits)) - 1;
  if (addr < first || addr > last) return no("네트워크의 서브넷 범위를 벗어난 IP입니다.");
  if (addr === first || addr === last) return no("네트워크·브로드캐스트 주소는 쓸 수 없습니다.");
  if (addr === first + 1) return no("게이트웨이 주소입니다.");
  if (PORTS.some((p) => p.net === n && num(p.ip) === addr)) return no("이미 사용 중인 IP입니다.");
  return { available: true, reason: null };
}

const routerBase = (r: Rtr) => ({
  id: r.id, name: r.name, tenantId: r.tenantId, status: r.externalIp ? "ACTIVE" : "DOWN", adminStateUp: !!r.externalIp,
  externalNetwork: r.externalIp ? NET("public").name : "", externalIp: r.externalIp, ha: false,
});
export const routerSummary = (r: Rtr): RouterSummary => ({ ...routerBase(r), interfaces: r.nets.length, routes: r.routes.length });
export const routerDetail = (r: Rtr): RouterDetail => ({
  ...routerBase(r), routes: r.routes,
  interfaces: r.nets.map((n) => ({ portId: id("port", `${r.name}-${n.slug}`), subnetId: subnetOf(n).id, subnetName: subnetOf(n).name, cidr: n.cidr, ip: hostIp(n, 1) })),
});

// ── 프로젝트 하위 조회(자원 신청·승인 화면) ───────────────────────
/** 프로젝트가 쓸 수 있는 active 이미지 — 공개 + 프로젝트 소유 */
export const projectImages = (pid: string): ProjectImage[] =>
  images.filter((i) => i.status === "active" && (i.visibility === "public" || i.tenantId === pid)).map((i) => ({ ...i, cloudInit: cloudInit(i) }));

/** 승인 때 고를 네트워크 — 프로젝트 소유 + 공유 + 외부 */
export const projectNetworks = (pid: string): ProvNetwork[] =>
  networks.filter((n) => n.type !== "tenant" || n.tenantId === pid).map((n) => ({
    id: n.id, name: n.name, kind: n.type === "tenant" ? "project" : n.type, shared: n.type === "shared", projectId: n.tenantId, cidr: n.cidr,
    access: [internet(n) ? "internet" : "internal"],
  }));

export const projectSecurityGroups = (pid: string): SecurityGroup[] =>
  securityGroups.filter((g) => g.tenantId === pid).map((g) => ({ id: g.id, name: g.name, projectId: pid, description: g.desc, rules: g.rules.length, ruleList: g.rules }));

export const projectSubnets = (pid: string): ProjectSubnet[] =>
  networks.filter((n) => n.tenantId === pid).map((n) => ({ ...subnetOf(n), networkName: n.name }));

/** 공인 IP 를 연결할 수 있는 포트 — 프로젝트 가상서버의 내부망 포트 */
export const fipTargets = (pid: string): FipTarget[] =>
  PORTS.filter((p) => p.tenantId === pid && p.deviceOwner.startsWith("compute:")).map((p) => ({ portId: p.id, ip: p.ip, networkName: p.net.name, vm: p.deviceId }));

// ── 쿼터·배치 ─────────────────────────────────────────────────────
const QUOTA: Record<string, { vcpu: number; ramGb: number; instances: number; diskGb: number; volumes: number }> = {
  [P_VISION]: { vcpu: 160, ramGb: 1024, instances: 20, diskGb: 4000, volumes: 40 },
  [P_LLM]: { vcpu: 96, ramGb: 512, instances: 10, diskGb: 2000, volumes: 20 },
  [P_NPU]: { vcpu: 128, ramGb: 512, instances: 10, diskGb: 1000, volumes: 20 },
};
/** 프로젝트 쿼터·사용량 — 사용량은 배치된 서버와 볼륨에서 센다 */
function projectQuota(pid: string): PlacementPreview["quota"] {
  const q = QUOTA[pid];
  if (!q) return null;
  const on = servers.filter((s) => s.tenantId === pid && s.host);
  const vols = volumes.filter((v) => v.tenantId === pid);
  return {
    vcpu: { quota: q.vcpu, used: sum(on, (s) => s.flavor.vcpus) },
    ramGb: { quota: q.ramGb, used: sum(on, (s) => s.flavor.ramMb) / 1024 },
    instances: { quota: q.instances, used: on.length },
    diskGb: { quota: q.diskGb, used: sum(vols, (v) => v.size) },
    volumes: { quota: q.volumes, used: vols.length },
  };
}

/** 프로젝트(Keystone) → 화면 Tenant. 쿼터는 detail 일 때만 채운다(목록은 0) — 가속기 쿼터는 OpenStack 에 없어 늘 0 */
export function tenant(p: DemoProject, detail: boolean): Tenant {
  const q = detail ? projectQuota(p.id) : null;
  const tb = (gb: number) => +(gb / 1024).toFixed(2);
  return {
    id: p.id, name: p.name, description: p.description, orgId: "default", enabled: true,
    quotaVcpu: q?.vcpu.quota ?? 0, usedVcpu: q?.vcpu.used ?? 0,
    quotaRamGb: q?.ramGb.quota ?? 0, usedRamGb: q?.ramGb.used ?? 0,
    quotaDiskTb: tb(q?.diskGb.quota ?? 0), usedDiskTb: tb(q?.diskGb.used ?? 0),
    quotaDiskGb: q?.diskGb.quota ?? 0, usedDiskGb: q?.diskGb.used ?? 0,
    quotaAcc: 0, usedAcc: 0, members: p.members.length, createdAt: p.createdAt,
  };
}

// 노드에 배치된 서버가 쓰는 자원
const hostUse = (h: Host) => {
  const on = servers.filter((s) => s.host === h.name);
  return { vcpu: sum(on, (s) => s.flavor.vcpus), ramMb: sum(on, (s) => s.flavor.ramMb), accel: sum(on, (s) => accelOf(s.flavor)?.count ?? 0) };
};

/** 배치·가용량 미리보기 — 노드별 사용/용량과 후보 여부(플레이버가 들어가는지), 가속기 여유, 프로젝트 쿼터 */
export function placementPreview(f: FlavorSummary, projectId: string): PlacementPreview {
  const want = accelOf(f);
  const nodes = HOSTS.map((h) => {
    const use = hostUse(h);
    const cap = want && h.accel === want.key ? h.devices : 0; // 이 노드에 있는 요청 모델 장수
    return {
      host: h.name, disabled: false,
      candidate: use.vcpu + f.vcpus <= h.vcpu && use.ramMb + f.ramMb <= h.ramGb * 1024 && (!want || cap - use.accel >= want.count),
      vcpu: { used: use.vcpu, capacity: h.vcpu }, ramMb: { used: use.ramMb, capacity: h.ramGb * 1024 },
      accel: want ? [{ used: cap ? use.accel : 0, capacity: cap }] : [],
    };
  });
  const room = (c: (typeof nodes)[number]) => Math.min(1 - c.vcpu.used / c.vcpu.capacity, 1 - c.ramMb.used / c.ramMb.capacity);
  nodes.sort((a, b) => Number(b.candidate) - Number(a.candidate) || room(b) - room(a)); // 후보 먼저, 여유가 큰 노드부터
  const quota = projectQuota(projectId);
  return {
    nodes,
    accelerators: want ? [{
      kind: ACCEL[want.key].kind, resourceClass: CYBORG[want.key].rc, traits: [traitOf(want.key)], count: want.count,
      free: sum(nodes, (c) => c.accel[0].capacity - c.accel[0].used), total: sum(nodes, (c) => c.accel[0].capacity),
    }] : [],
    quota, quotaError: quota ? null : "예시 데이터에 없는 프로젝트입니다.",
    hostPinning: true,
  };
}

// ── 가속기 장치 현황(Cyborg) — 노드의 장치를 그 노드 서버가 플레이버 장수만큼 앞에서부터 차지한다 ──
export const acceleratorDevices: AcceleratorDevice[] = HOSTS.flatMap((h) => {
  const k = h.accel;
  if (!k) return [];
  const holders = servers.filter((s) => s.host === h.name).flatMap((s) => Array.from({ length: accelOf(s.flavor)?.count ?? 0 }, () => s));
  return Array.from({ length: h.devices }, (_, i): AcceleratorDevice => ({
    id: null, uuid: id("accel", `${h.name}-${i}`), hostname: h.name, type: CYBORG[k].type, model: ACCEL[k].model,
    vendor: CYBORG[k].vendorId, productId: CYBORG[k].productId, resourceClasses: [CYBORG[k].rc], traits: [traitOf(k)],
    usage: holders[i] ? "used" : "available",
    instances: holders[i] ? [{ id: holders[i].id, name: holders[i].name }] : [],
  }));
}).map((d, i) => ({ ...d, id: i + 1 }));

// ── 키페어(Nova) — 공개키는 형식만 갖춘 예시 값(대응하는 개인키 없음) ─
export const keypairs: NovaKeypair[] = ["k8s-node-key", "admin-ops-key", "researcher-b-key"].map((name, i) => ({
  name, type: "ssh",
  fingerprint: Array.from({ length: 16 }, (_, j) => ((hash(`${j}/${name}`) >> 8) & 0xff).toString(16).padStart(2, "0")).join(":"),
  publicKey: `ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLE${i + 5} ${name}@example.com`,
}));
