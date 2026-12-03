/* 데모 실행(npm run demo) — MNT-PAAS 예시 응답: 서비스 클러스터(Magnum)와 그 안의 K8s 자원, 클러스터 템플릿.
 * 응답 모양은 MNT-PAAS(app/routers/clusters.py · k8s.py · templates.py)와 lib/paas-api.ts 의 타입을 따른다.
 * 워크로드 정의(Wl) 한 줄에서 목록 행·파드·서비스·볼륨·YAML·로그를 만들어 화면끼리 어긋나지 않게 한다.
 * 조회와 적용 전 미리보기만 답한다. 생성·변경·삭제는 index.ts 의 공통 응답(403 DEMO_READONLY)으로 간다.
 * 모두 지어낸 값이다 — Secret 값과 kubeconfig 인증 정보는 자리 표시(example-value · EXAMPLE)뿐이다. */
import { http, HttpResponse, delay, type HttpHandler } from "msw";
import type {
  ClusterAccelerator, ClusterDetail, ClusterNodegroup, ClusterSummary, ClusterTemplate, ConfigMapRow, IngressRow,
  PodListRow, PodRow, PvRow, PvcRow, SecretRow, ServiceRow, StorageClassRow, WorkloadPreview, WorkloadRow,
} from "@/lib/paas-api";
import {
  ACCEL, C_GPU, C_NPU, DEMO_CLUSTERS, DEMO_WORKSPACES, P_LLM, P_NPU, P_VISION,
  currentDemoUser, daysAgo, isDemoAdmin, items, minutesAgo, notFound, projectIdsOf,
  type AccelKey, type DemoCluster, type DemoNode,
} from "./shared";

// ── 이름에서 늘 같은 값을 만드는 도우미(파드 이름 꼬리·UID·IP·시각) ────
function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b); // 비슷한 이름끼리 값이 닮지 않게 한 번 더 섞는다
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}
const K8S_CHARS = "bcdfghjklmnpqrstvwxz2456789";
const suffix = (seed: string, len: number) =>
  Array.from({ length: len }, (_, i) => K8S_CHARS[hash(`${seed}#${i}`) % K8S_CHARS.length]).join("");
function uid(seed: string): string {
  const hex = [0, 1, 2, 3].map((i) => hash(`${seed}#${i}`).toString(16).padStart(8, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
/** n일 전(소수 가능)을 분으로 — 이름마다 몇 시간씩 달라 목록의 시각이 겹치지 않는다 */
const minutesOld = (days: number, seed: string) => Math.max(3, Math.round(days * 1440) - (days >= 1 ? hash(seed) % 480 : 0));
const ago = (days: number, seed: string) => minutesAgo(minutesOld(days, seed));

// ── 서비스 클러스터(Magnum) ────────────────────────────────────────
// 플레이버·이미지·외부망은 이름으로 적는다(Magnum 은 이름도 받는다) — iaas 예시 데이터(iaas-data.ts)에 같은 이름이 있다.
// 노드 플레이버는 shared 의 노드 사양(vCPU·메모리·가속기 장수)에 맞는 것 — IaaS 가상서버 목록의 노드 VM 과 같다.
const MASTER_FLAVOR = "m1.xlarge";
const NODE_FLAVOR: Record<AccelKey, string> = {
  l40s: "g1.l40s.2xlarge", a100: "g1.a100.2xlarge", rngd: "n1.rngd.2xlarge", atom: "n1.atom.2xlarge",
};
const nodeImage = (kube: string) => `ubuntu-22.04-kube-v${kube}`;
// API 주소(kubeconfig 의 server)와 인그레스 로드밸런서 주소 — 문서용 대역(192.0.2.0/24)
const ENDPOINT: Record<string, { api: string; lb: string }> = {
  [C_GPU]: { api: "https://192.0.2.10:6443", lb: "192.0.2.31" },
  [C_NPU]: { api: "https://192.0.2.12:6443", lb: "192.0.2.32" },
};

const clusterOf = (id: string) => DEMO_CLUSTERS.find((c) => c.id === id)!;
const workersOf = (c: DemoCluster) => c.nodes.filter((n) => n.role === "worker");
const ageDays = (c: DemoCluster) => (Date.now() - Date.parse(c.createdAt)) / 86_400_000;
const resized = (c: DemoCluster) => c.id === C_NPU; // NPU 클러스터는 만든 뒤 노드그룹을 하나 더한 상태

/** 노드그룹 — Control Plane 하나 + 워커는 가속기 종류별(첫 종류가 기본 그룹) */
function nodegroupsOf(c: DemoCluster): ClusterNodegroup[] {
  const workers = workersOf(c);
  const group = (name: string, role: string, flavorId: string, nodeCount: number, isDefault: boolean): ClusterNodegroup => ({
    id: uid(`${c.id}/nodegroup/${name}`), name, role, flavorId, imageId: nodeImage(c.k8sVersion.replace(/^v/, "")), nodeCount,
    status: !isDefault && resized(c) ? "UPDATE_COMPLETE" : "CREATE_COMPLETE", isDefault,
  });
  const kinds = [...new Set(workers.map((n) => n.accel))];
  return [
    group("default-master", "master", MASTER_FLAVOR, c.nodes.length - workers.length, true),
    ...kinds.map((k, i) => group(
      i === 0 ? "default-worker" : `${k ?? "cpu"}-pool`, "worker", k ? NODE_FLAVOR[k] : MASTER_FLAVOR,
      workers.filter((n) => n.accel === k).length, i === 0,
    )),
  ];
}

function clusterSummary(c: DemoCluster): ClusterSummary {
  const workers = workersOf(c);
  return {
    id: c.id, name: c.name, status: resized(c) ? "UPDATE_COMPLETE" : "CREATE_COMPLETE", healthStatus: "HEALTHY",
    k8sVersion: c.k8sVersion, projectId: c.projectId, nodeCount: workers.length, masterCount: c.nodes.length - workers.length,
    flavorId: nodegroupsOf(c)[1]?.flavorId ?? "", masterFlavorId: MASTER_FLAVOR, apiAddress: ENDPOINT[c.id].api, createdAt: c.createdAt,
  };
}

function clusterDetail(c: DemoCluster): ClusterDetail {
  return {
    ...clusterSummary(c),
    // Magnum health_status_reason 형식 — api 와 노드별 Ready 조건
    healthReason: { api: "ok", ...Object.fromEntries(c.nodes.map((n) => [`${n.name}.Ready`, "True"])) },
    statusReason: `Stack ${resized(c) ? "UPDATE" : "CREATE"} completed successfully`,
    labels: { kube_tag: c.k8sVersion, container_runtime: "containerd", kube_dashboard_enabled: "true", master_lb_floating_ip_enabled: "true" },
    fixedNetworkId: uid(`${c.id}/network`), floatingIpEnabled: true,
    updatedAt: resized(c) ? daysAgo(9) : new Date(Date.parse(c.createdAt) + 14 * 60_000).toISOString(),
    nodegroups: nodegroupsOf(c),
  };
}

/** 실제 MNT-PAAS 와 같다 — 관리자는 전체, 사용자는 소속 프로젝트가 접근하는 클러스터만(core 의 /my-cluster-ids 와 같은 기준) */
function canSee(c: DemoCluster): boolean {
  if (isDemoAdmin()) return true;
  const mine = projectIdsOf(currentDemoUser().username);
  return DEMO_WORKSPACES.some((w) => w.clusterId === c.id && mine.includes(w.projectId));
}

/** 경로의 클러스터 — 없으면 404, 볼 수 없으면 403(auth.py cluster_member 와 같은 문구) */
function visibleCluster(id: unknown): DemoCluster | Response {
  const c = DEMO_CLUSTERS.find((x) => x.id === id);
  if (!c) return notFound("클러스터");
  if (!canSee(c)) return HttpResponse.json({ detail: "접근 권한이 없는 클러스터입니다.", code: "FORBIDDEN" }, { status: 403 });
  return c;
}

/** 예시 kubeconfig — 형식만 실제와 같고 인증 정보는 자리 표시다 */
const kubeconfig = (c: DemoCluster) => `# 데모 실행의 예시 파일입니다. 실제 클러스터에 접속할 수 없습니다.
apiVersion: v1
kind: Config
clusters:
- name: ${c.name}
  cluster:
    server: ${ENDPOINT[c.id].api}
    certificate-authority-data: EXAMPLE
users:
- name: admin
  user:
    client-certificate-data: EXAMPLE
    client-key-data: EXAMPLE
contexts:
- name: ${c.name}
  context:
    cluster: ${c.name}
    user: admin
current-context: ${c.name}
`;

// 가속기의 K8s 확장 리소스 키(벤더 디바이스 플러그인)
const RESOURCE_KEY: Record<AccelKey, string> = {
  l40s: "nvidia.com/gpu", a100: "nvidia.com/gpu", rngd: "furiosa.ai/rngd", atom: "rebellions.ai/atom",
};

/** 클러스터가 가진 가속기 — 노드 합계. 모델명 라벨(nvidia.com/gpu.product)은 NVIDIA 노드에만 있다 */
function acceleratorsOf(c: DemoCluster): ClusterAccelerator[] {
  const sum = new Map<string, ClusterAccelerator>();
  for (const n of c.nodes) {
    if (!n.accel) continue;
    const kind = RESOURCE_KEY[n.accel];
    const a = sum.get(kind) ?? { kind, count: 0, products: [] };
    a.count += n.accelCount ?? 0;
    if (ACCEL[n.accel].kind === "GPU") a.products = [...new Set([...a.products, `NVIDIA-${ACCEL[n.accel].model}`])].sort();
    sum.set(kind, a);
  }
  return [...sum.values()].sort((a, b) => a.kind.localeCompare(b.kind));
}

// ── 워크로드 정의 ─────────────────────────────────────────────────
type Kind = "Deployment" | "StatefulSet" | "DaemonSet" | "Job" | "CronJob" | "Pod";
const KIND_ORDER: Kind[] = ["Deployment", "StatefulSet", "DaemonSet", "Job", "CronJob"]; // 목록 순서(Pod 는 파드 목록에만)

interface Wl {
  cluster: string; ns: string; kind: Kind; name: string; image: string;
  replicas: number;                      // 원하는 파드 수(DaemonSet 은 대상 노드 수로 채운다). Pod 는 소유자 없는 독립 파드
  ready: number;                         // 준비된 파드 수
  days: number;                          // 만든 지 며칠
  bad?: string;                          // 준비 안 된 파드의 상태 — 기본 Pending(자원이 모자라 노드를 못 잡음)
  cpu?: string; memory?: string;
  accel?: AccelKey; accelCount?: number; // 파드당 가속기 — 그 가속기가 있는 노드에 올라간다
  on?: "all" | "workers" | AccelKey;     // 파드가 올라갈 노드(기본: DaemonSet 은 전체, 나머지는 워커)
  job?: "Running" | "Succeeded" | "Failed";
  schedule?: string; suspend?: boolean;  // CronJob
  ports?: [port: number, target?: number | string][]; // 있으면 같은 이름의 Service 를 만든다
  svcType?: "NodePort" | "LoadBalancer"; externalIp?: string;
  host?: string; tls?: boolean;          // 있으면 Ingress 도 만든다
  pvc?: string;                          // StatefulSet 파드별 볼륨 크기
  sidecar?: string;                      // 둘째 컨테이너 이름
}

function nodesFor(w: Pick<Wl, "cluster" | "kind" | "accel" | "on">): DemoNode[] {
  const where = w.on ?? w.accel ?? (w.kind === "DaemonSet" ? "all" : "workers");
  const nodes = clusterOf(w.cluster).nodes;
  return where === "all" ? nodes : nodes.filter((n) => n.role === "worker" && (where === "workers" || n.accel === where));
}

function wl(cluster: string, ns: string, kind: Kind, name: string, image: string, replicas: number, days: number, more: Partial<Wl> = {}): Wl {
  const w: Wl = { cluster, ns, kind, name, image, replicas, ready: replicas, days, ...more };
  if (kind === "DaemonSet") w.replicas = w.ready = nodesFor(w).length;
  return w;
}

const R = "registry.example.com";
const G = C_GPU;
const N = C_NPU;

/** 두 클러스터에 똑같이 있는 시스템 워크로드 */
function systemWorkloads(c: DemoCluster): Wl[] {
  const sys = (ns: string, kind: Kind, name: string, tag: string, replicas: number, more?: Partial<Wl>) =>
    wl(c.id, ns, kind, name, `${R}/mirror/${name.replace(/-deployment$/, "")}:${tag}`, replicas, ageDays(c), more);
  return [
    sys("kube-system", "Deployment", "coredns", "v1.11.3", 2, { cpu: "100m", memory: "70Mi" }),
    sys("kube-system", "Deployment", "metrics-server", "v0.7.2", 1, { cpu: "100m", memory: "200Mi", ports: [[443, "https"]] }),
    sys("kube-system", "DaemonSet", "calico-node", "v3.28.2", 0, { cpu: "250m" }),
    sys("kube-system", "DaemonSet", "kube-proxy", c.k8sVersion, 0),
    sys("ingress-nginx", "Deployment", "ingress-nginx-controller", "v1.11.3", 1, {
      cpu: "100m", memory: "90Mi", ports: [[80, "http"], [443, "https"]], svcType: "LoadBalancer", externalIp: ENDPOINT[c.id].lb,
    }),
    sys("kubeflow", "Deployment", "notebook-controller-deployment", "v1.9.2", 1, { cpu: "100m", memory: "128Mi" }),
    sys("kubeflow", "Deployment", "centraldashboard", "v1.9.2", 1, { cpu: "100m", memory: "128Mi", ports: [[80, 8082]] }),
  ];
}

const WORKLOADS: Wl[] = [
  ...DEMO_CLUSTERS.flatMap(systemWorkloads),
  // svc-gpu-01 — GPU 오퍼레이터
  wl(G, "gpu-operator", "Deployment", "gpu-operator", `${R}/mirror/gpu-operator:v24.9.0`, 1, 54, { cpu: "200m", memory: "100Mi" }),
  wl(G, "gpu-operator", "DaemonSet", "nvidia-device-plugin-daemonset", `${R}/mirror/k8s-device-plugin:v0.17.0`, 0, 54, { on: "workers" }),
  wl(G, "gpu-operator", "DaemonSet", "nvidia-dcgm-exporter", `${R}/mirror/dcgm-exporter:3.3.8`, 0, 54, { on: "workers", ports: [[9400]] }),
  // svc-gpu-01 · vision-lab — L40S 2장은 detector-api, A100 1장은 학습 작업이 쓴다
  wl(G, "vision-lab", "Deployment", "detector-api", `${R}/vision-lab/detector-api:1.4.2`, 2, 21, {
    cpu: "2", memory: "8Gi", accel: "l40s", ports: [[80, 8080]], host: "detector.vision-lab.example.com", tls: true,
  }),
  wl(G, "vision-lab", "Deployment", "annotation-web", `${R}/vision-lab/annotation-web:0.9.1`, 1, 34, {
    cpu: "500m", memory: "1Gi", ports: [[80, 3000]], host: "annotate.vision-lab.example.com",
  }),
  wl(G, "vision-lab", "Deployment", "thumbnail-worker", `${R}/vision-lab/thumbnail-worker:0.3.0`, 2, 6, {
    ready: 1, bad: "CrashLoopBackOff", cpu: "1", memory: "2Gi",
  }),
  wl(G, "vision-lab", "Deployment", "tensorboard", "tensorflow/tensorflow:2.17.0", 0, 40, { cpu: "500m", memory: "2Gi", ports: [[6006]] }), // 꺼 둔 상태
  wl(G, "vision-lab", "StatefulSet", "feature-store", "postgres:16", 1, 48, { cpu: "1", memory: "4Gi", ports: [[5432]], pvc: "50Gi" }),
  wl(G, "vision-lab", "Job", "train-detector-v7", `${R}/vision-lab/trainer:2.3.0`, 1, 0.2, { job: "Running", cpu: "8", memory: "64Gi", accel: "a100" }),
  wl(G, "vision-lab", "Job", "eval-detector-v6", `${R}/vision-lab/trainer:2.2.1`, 1, 3, { job: "Succeeded", cpu: "4", memory: "32Gi", accel: "a100" }),
  wl(G, "vision-lab", "CronJob", "dataset-sync", `${R}/vision-lab/dataset-sync:1.0.3`, 0, 30, { schedule: "0 3 * * *", cpu: "500m", memory: "1Gi" }),
  wl(G, "vision-lab", "Pod", "debug-shell", "busybox:1.36", 1, 0.1),
  // svc-gpu-01 · llm-serving — llm-server 둘째 파드는 남은 A100 이 없어 대기한다
  wl(G, "llm-serving", "Deployment", "chat-gateway", `${R}/llm-serving/chat-gateway:0.8.0`, 2, 27, {
    cpu: "1", memory: "2Gi", ports: [[80, 8080]], host: "chat.llm-serving.example.com", tls: true, sidecar: "auth-proxy",
  }),
  wl(G, "llm-serving", "Deployment", "llm-server", `${R}/llm-serving/llm-server:0.6.3`, 2, 12, {
    ready: 1, cpu: "4", memory: "48Gi", accel: "a100", ports: [[8000]],
  }),
  wl(G, "llm-serving", "Deployment", "prompt-console", `${R}/llm-serving/prompt-console:0.4.0-rc1`, 1, 1, {
    ready: 0, bad: "ImagePullBackOff", cpu: "250m", memory: "512Mi", ports: [[80, 3000]],
  }),
  wl(G, "llm-serving", "StatefulSet", "embed-cache", "redis:7.4", 3, 25, { cpu: "500m", memory: "2Gi", ports: [[6379]], pvc: "20Gi" }),
  wl(G, "llm-serving", "Job", "tokenizer-bench", `${R}/llm-serving/bench-runner:0.2.0`, 1, 2, { job: "Failed", cpu: "2", memory: "8Gi" }),
  wl(G, "llm-serving", "CronJob", "usage-report", `${R}/llm-serving/usage-report:0.1.4`, 0, 20, { schedule: "*/30 * * * *", suspend: true }),
  // svc-npu-01 — 벤더 디바이스 플러그인과 npu-eval
  wl(N, "kube-system", "DaemonSet", "furiosa-device-plugin", `${R}/mirror/furiosa-device-plugin:2025.1.0`, 0, 15, { on: "rngd" }),
  wl(N, "kube-system", "DaemonSet", "atom-device-plugin", `${R}/mirror/atom-device-plugin:0.3.2`, 0, 9, { on: "atom" }),
  wl(N, "npu-eval", "Deployment", "llm-serve-rngd", `${R}/npu-eval/llm-serve-rngd:0.5.0`, 1, 9, { cpu: "4", memory: "16Gi", accel: "rngd", ports: [[8000]] }),
  wl(N, "npu-eval", "Deployment", "vision-serve-atom", `${R}/npu-eval/vision-serve-atom:0.4.1`, 2, 8, {
    cpu: "2", memory: "8Gi", accel: "atom", ports: [[8000]], host: "vision.npu-eval.example.com",
  }),
  wl(N, "npu-eval", "Deployment", "report-web", "nginx:1.27", 1, 13, { cpu: "100m", memory: "128Mi", ports: [[80]], svcType: "NodePort" }),
  wl(N, "npu-eval", "StatefulSet", "result-db", "postgres:16", 1, 14, { cpu: "1", memory: "4Gi", ports: [[5432]], pvc: "30Gi" }),
  wl(N, "npu-eval", "Job", "bench-llm-rngd", `${R}/npu-eval/bench-runner:1.2.0`, 1, 0.1, { job: "Running", cpu: "4", memory: "16Gi", accel: "rngd" }),
  wl(N, "npu-eval", "Job", "bench-resnet50-atom", `${R}/npu-eval/bench-runner:1.2.0`, 1, 1, {
    job: "Succeeded", cpu: "4", memory: "16Gi", accel: "atom", accelCount: 2,
  }),
  wl(N, "npu-eval", "CronJob", "nightly-benchmark", `${R}/npu-eval/bench-runner:1.2.0`, 0, 12, { schedule: "0 18 * * *", cpu: "4", memory: "16Gi" }),
];

const workloadsOf = (clusterId: string) => WORKLOADS.filter((w) => w.cluster === clusterId);
const createdAt = (w: Wl) => ago(w.days, w.name);
const requestsOf = (w: Wl) => ({ cpu: w.cpu ?? "", memory: w.memory ?? "" });
const acceleratorOf = (w: Wl) => (w.accel ? { kind: RESOURCE_KEY[w.accel], count: w.accelCount ?? 1 } : null);
const containersOf = (w: Wl) => [w.name.replace(/-(deployment|daemonset)$/, ""), ...(w.sidecar ? [w.sidecar] : [])];
const rsHash = (w: Wl) => suffix(`${w.cluster}/${w.ns}/${w.name}`, 9); // Deployment 의 ReplicaSet 해시

/** 워크로드 목록 행 — 상태 규칙은 k8s.py workloads() 와 같다 */
function workloadRow(w: Wl): WorkloadRow {
  let { ready, replicas: total } = w;
  let status: string;
  if (w.kind === "Job") {
    ready = w.job === "Failed" ? 0 : 1;
    total = 1;
    status = w.job ?? "Running";
  } else if (w.kind === "CronJob") {
    ready = total = 0;
    status = w.suspend ? "Suspended" : "Running";
  } else {
    status = ready && ready === total ? "Running" : total || w.kind === "DaemonSet" ? "Pending" : "Stopped";
  }
  return {
    name: w.name, namespace: w.ns, kind: w.kind, image: w.image, ready, total, requests: requestsOf(w), accelerator: acceleratorOf(w),
    schedule: w.kind === "CronJob" ? w.schedule ?? "" : "", status, labels: { app: w.name }, createdAt: createdAt(w),
  };
}

// ── 파드 ──────────────────────────────────────────────────────────
interface Pod {
  w: Wl; name: string;
  state: string;   // 목록에 보이는 상태 — 대기 사유(CrashLoopBackOff 등)가 있으면 그것
  phase: string;   // K8s phase
  ready: boolean; restarts: number;
  node: string; ip: string; // 노드를 못 잡은 파드는 빈 값
  at: string;
}
const PHASE: Record<string, string> = { CrashLoopBackOff: "Running", ImagePullBackOff: "Pending" };

function podsOf(w: Wl): Pod[] {
  if (w.kind === "CronJob") return []; // 끝난 실행의 파드는 정리된 것으로 본다(실제 API 도 CronJob 이름으로는 파드를 찾지 못한다)
  const nodes = nodesFor(w);
  const all = clusterOf(w.cluster).nodes;
  const made = minutesOld(w.days, w.name) - 1;
  return Array.from({ length: w.kind === "Job" || w.kind === "Pod" ? 1 : w.replicas }, (_, i) => {
    const key = `${w.cluster}/${w.ns}/${w.name}/${i}`;
    const name = w.kind === "Pod" ? w.name
      : w.kind === "StatefulSet" ? `${w.name}-${i}`
      : `${w.name}-${w.kind === "Deployment" ? `${rsHash(w)}-` : ""}${suffix(key, 5)}`;
    const state = w.kind === "Job" ? w.job ?? "Running" : i < w.ready ? "Running" : w.bad ?? "Pending";
    const node = state === "Pending" ? undefined : nodes[(i + (w.kind === "DaemonSet" ? 0 : hash(w.name))) % nodes.length];
    return {
      w, name, state, phase: PHASE[state] ?? state, ready: state === "Running",
      restarts: state === "CrashLoopBackOff" ? 17 : hash(key) % 9 === 0 ? 1 : 0,
      node: node?.name ?? "", ip: node ? `10.100.${all.indexOf(node)}.${10 + (hash(key) % 240)}` : "",
      at: minutesAgo(state === "Running" || w.kind === "Job" ? made : Math.min(made, 95 + i)),
    };
  });
}

const podLabels = ({ w }: Pod): Record<string, string> => ({
  app: w.name,
  ...(w.kind === "Deployment" ? { "pod-template-hash": rsHash(w) } : {}),
  ...(w.kind === "Job" ? { "job-name": w.name } : {}),
});

/** 파드 목록 행(유형에서 Pod 를 골랐을 때) — 소유 워크로드는 ReplicaSet 이 아니라 Deployment 로 준다 */
function podListRow(p: Pod): PodListRow {
  const { w } = p;
  const containers = containersOf(w);
  return {
    name: p.name, namespace: w.ns, kind: "Pod", image: w.image, ready: p.ready ? containers.length : 0, total: containers.length,
    requests: requestsOf(w), accelerator: acceleratorOf(w), restarts: p.restarts, node: p.node, containers,
    owner: w.kind === "Pod" ? null : { kind: w.kind, name: w.name }, status: p.state, labels: podLabels(p), createdAt: p.at,
  };
}

/** 워크로드의 파드(드릴다운) */
function podRow(p: Pod): PodRow {
  const containers = containersOf(p.w);
  return {
    name: p.name, phase: p.phase, ready: p.node ? `${p.ready ? containers.length : 0}/${containers.length}` : "0/0",
    restarts: p.restarts, node: p.node, podIP: p.ip, startedAt: p.node ? p.at : "", containers,
  };
}

/** 파드 로그 예시 — 상태와 종류에 맞춘다. 컨테이너가 시작하기 전(노드 미배정·이미지 받기 실패)이면 빈 값 */
function logsOf(p: Pod, container: string | null, tail: number): string {
  const { w } = p;
  if (!p.node || p.state === "ImagePullBackOff" || w.kind === "Pod") return ""; // 독립 파드(디버그 셸)는 출력이 없다
  const n = 40;
  const end = w.kind === "Job" && w.job !== "Running" ? Math.max(0, minutesOld(w.days, w.name) - 2 * n - 5) : 0; // 끝난 작업은 그때 시각으로
  const at = (i: number) => `${minutesAgo(end + (n - i) * 2).slice(0, 19)}Z`;
  const rnd = (i: number) => hash(`${p.name}/${i}`);
  const line = (i: number): string => {
    if (container && container === w.sidecar) return `${at(i)} INFO  ${container}: token verified, upstream localhost:8080 status=200`;
    if (w.kind === "Job" && w.name.includes("bench")) {
      return `${at(i)} [iter ${i + 1}/${n}] throughput=${420 + (rnd(i) % 60)} req/s p99=${(18 + (rnd(i) % 70) / 10).toFixed(1)}ms`;
    }
    if (w.kind === "Job") return `${at(i)} [step ${(i + 1) * 50}] loss=${(2.1 * Math.exp(-i / 14) + 0.31).toFixed(4)} lr=0.0010`;
    if (w.kind === "StatefulSet") return `${at(i)} LOG  checkpoint complete: wrote ${40 + (rnd(i) % 400)} buffers, sync ${1 + (rnd(i) % 9)}ms`;
    if (w.ports && !w.image.includes("/mirror/")) { // 사용자 서비스는 접근 로그, 시스템 워크로드는 아래 한 줄 로그
      const call =i % 5 === 0 ? "GET /healthz" : w.accel ? "POST /v1/predict" : "GET /api/v1/items";
      return `10.100.${1 + (i % 2)}.${20 + (rnd(i) % 200)} - - [${at(i)}] "${call} HTTP/1.1" 200 ${i % 5 === 0 ? 2 : 300 + (rnd(i) % 900)} 0.${String(10 + (rnd(i) % 90)).padStart(3, "0")}s`;
    }
    return `${at(i)} INFO  ${w.name}: sync ok (items=${3 + (rnd(i) % 20)}, ${1 + (i % 4)}ms)`;
  };
  let lines = Array.from({ length: n }, (_, i) => line(i));
  if (p.state === "CrashLoopBackOff") {
    const sec = (s: number) => `${minutesAgo(3 - s / 60).slice(0, 19)}Z`; // 시작하자마자 몇 초 안에 죽는다
    lines = [
      `${sec(0)} INFO  ${w.name}: starting`,
      `${sec(1)} INFO  ${w.name}: connecting to queue.${w.ns}.svc:6379`,
      `${sec(6)} ERROR ${w.name}: connection refused (attempt 5/5)`,
      `${sec(6)} FATAL ${w.name}: giving up, exit code 1`,
    ];
  } else if (w.job === "Failed") {
    lines = [...lines.slice(0, 12), `${at(12)} ERROR RuntimeError: vocabulary file not found: /models/tokenizer.json`, `${at(12)} ERROR job failed (exit code 1)`];
  } else if (w.job === "Succeeded") {
    lines.push(`${at(n)} INFO  done: results written to /results/${w.name}.json`);
  }
  return `${lines.slice(-tail).join("\n")}\n`;
}

// ── 서비스·인그레스 ───────────────────────────────────────────────
function servicesOf(c: DemoCluster): ServiceRow[] {
  const tcp = (port: number, target: number | string = port) => ({ port, targetPort: String(target), protocol: "TCP" });
  const clusterIp = (w: Wl) => {
    const h = hash(`${c.id}/${w.ns}/${w.name}`);
    return `10.254.${1 + (h % 250)}.${2 + ((h >>> 8) % 250)}`;
  };
  return [
    { name: "kubernetes", namespace: "default", type: "ClusterIP", clusterIp: "10.254.0.1", externalIp: "", ports: [tcp(443, 6443)], selector: {}, createdAt: c.createdAt },
    {
      name: "kube-dns", namespace: "kube-system", type: "ClusterIP", clusterIp: "10.254.0.10", externalIp: "",
      ports: [{ port: 53, targetPort: "53", protocol: "UDP" }, tcp(53), tcp(9153)], selector: { "k8s-app": "kube-dns" }, createdAt: ago(ageDays(c), "kube-dns"),
    },
    ...workloadsOf(c.id).filter((w) => w.ports).map((w): ServiceRow => ({
      name: w.name, namespace: w.ns, type: w.svcType ?? "ClusterIP",
      clusterIp: w.kind === "StatefulSet" ? "None" : clusterIp(w), // StatefulSet 은 헤드리스 서비스
      externalIp: w.externalIp ?? "", ports: w.ports!.map(([port, target]) => tcp(port, target)),
      selector: { app: w.name }, createdAt: createdAt(w),
    })),
  ];
}

const ingressesOf = (c: DemoCluster): IngressRow[] =>
  workloadsOf(c.id).filter((w) => w.host).map((w) => ({
    name: w.name, namespace: w.ns, className: "nginx", hosts: [w.host!], tls: !!w.tls, ruleCount: 1, createdAt: createdAt(w),
  }));

const namespacesOf = (c: DemoCluster) => [...new Set([
  "default", "kube-node-lease", "kube-public", "kube-system",
  ...workloadsOf(c.id).map((w) => w.ns), ...DEMO_WORKSPACES.filter((w) => w.clusterId === c.id).map((w) => w.name),
])].sort();

// ── 스토리지(PVC · PV · StorageClass) ─────────────────────────────
const STORAGE_CLASSES: StorageClassRow[] = [
  { name: "cinder-ssd", provisioner: "cinder.csi.openstack.org", reclaimPolicy: "Delete", bindingMode: "WaitForFirstConsumer", isDefault: true, parameters: { type: "ssd" } },
  { name: "cinder-hdd", provisioner: "cinder.csi.openstack.org", reclaimPolicy: "Retain", bindingMode: "Immediate", isDefault: false, parameters: { type: "hdd" } },
  { name: "shared-nfs", provisioner: "nfs.csi.k8s.io", reclaimPolicy: "Delete", bindingMode: "Immediate", isDefault: false, parameters: { server: "10.20.0.50", share: "/export/k8s" } },
];

const claim = (clusterId: string, namespace: string, name: string, capacity: string, storageClass: string, days: number, mode = "ReadWriteOnce", bound = true): PvcRow => ({
  name, namespace, status: bound ? "Bound" : "Pending", volumeName: bound ? `pvc-${uid(`${clusterId}/${namespace}/${name}`)}` : "",
  capacity, accessModes: [mode], storageClass, createdAt: ago(days, name),
});
const CLAIMS: Record<string, PvcRow[]> = {
  [G]: [
    claim(G, "vision-lab", "dataset-shared", "500Gi", "shared-nfs", 50, "ReadWriteMany"),
    claim(G, "vision-lab", "train-checkpoints", "200Gi", "cinder-ssd", 30),
    claim(G, "vision-lab", "scratch-tmp", "100Gi", "cinder-ssd", 0.1, "ReadWriteOnce", false), // 쓰는 파드가 아직 없어 대기(WaitForFirstConsumer)
    claim(G, "llm-serving", "model-cache", "300Gi", "cinder-ssd", 26),
  ],
  [N]: [
    claim(N, "npu-eval", "bench-results", "100Gi", "shared-nfs", 14, "ReadWriteMany"),
    claim(N, "npu-eval", "model-zoo", "200Gi", "cinder-hdd", 13),
  ],
};

/** PVC — 직접 만든 것 + StatefulSet 이 파드마다 만든 것(data-<이름>-<번호>) */
function claimsOf(c: DemoCluster): PvcRow[] {
  const fromStatefulSets = workloadsOf(c.id).filter((w) => w.pvc).flatMap((w) =>
    Array.from({ length: w.replicas }, (_, i) => claim(c.id, w.ns, `data-${w.name}-${i}`, w.pvc!, "cinder-ssd", w.days)));
  return [...(CLAIMS[c.id] ?? []), ...fromStatefulSets];
}

/** PV — Bound 인 PVC 마다 하나. GPU 클러스터에는 PVC 를 지운 뒤 남은 볼륨(Retain)이 하나 더 있다 */
function volumesOf(c: DemoCluster): PvRow[] {
  const sc = (name: string) => STORAGE_CLASSES.find((s) => s.name === name)!;
  const bound = claimsOf(c).filter((p) => p.volumeName).map((p): PvRow => ({
    name: p.volumeName, capacity: p.capacity, accessModes: p.accessModes, reclaimPolicy: sc(p.storageClass).reclaimPolicy, status: "Bound",
    claim: `${p.namespace}/${p.name}`, storageClass: p.storageClass, csiDriver: sc(p.storageClass).provisioner, createdAt: p.createdAt,
  }));
  const released: PvRow[] = c.id !== C_GPU ? [] : [{
    name: `pvc-${uid(`${c.id}/vision-lab/old-experiments`)}`, capacity: "100Gi", accessModes: ["ReadWriteOnce"], reclaimPolicy: "Retain", status: "Released",
    claim: "vision-lab/old-experiments", storageClass: "cinder-hdd", csiDriver: sc("cinder-hdd").provisioner, createdAt: daysAgo(44),
  }];
  return [...bound, ...released].sort((a, b) => a.name.localeCompare(b.name));
}

// ── 설정(ConfigMap · Secret) ──────────────────────────────────────
const cm = (namespace: string, name: string, days: number, ...keys: string[]): ConfigMapRow =>
  ({ name, namespace, keys: keys.sort(), createdAt: ago(days, `${namespace}/${name}`) });
const CONFIGMAPS: Record<string, ConfigMapRow[]> = {
  [G]: [
    cm("vision-lab", "detector-config", 21, "MODEL_NAME", "CONF_THRESHOLD", "BATCH_SIZE", "LOG_LEVEL"),
    cm("vision-lab", "trainer-hparams", 12, "hparams.yaml", "augment.yaml"),
    cm("llm-serving", "chat-gateway-config", 27, "UPSTREAM_URL", "RATE_LIMIT_RPM", "LOG_LEVEL"),
    cm("llm-serving", "llm-server-config", 12, "config.yaml", "chat_template.jinja"),
  ],
  [N]: [
    cm("npu-eval", "bench-profiles", 12, "rngd.yaml", "atom.yaml"),
    cm("npu-eval", "report-web-nginx", 13, "default.conf"),
  ],
};

function configMapsOf(c: DemoCluster): ConfigMapRow[] {
  const age = ageDays(c);
  return [
    ...namespacesOf(c).map((ns) => cm(ns, "kube-root-ca.crt", age, "ca.crt")), // 모든 네임스페이스에 자동으로 생긴다
    cm("kube-system", "coredns", age, "Corefile"),
    cm("kube-system", "calico-config", age, "calico_backend", "cni_network_config", "veth_mtu"),
    cm("kube-system", "kube-proxy", age, "config.conf", "kubeconfig.conf"),
    cm("ingress-nginx", "ingress-nginx-controller", age, "proxy-body-size", "use-forwarded-headers"),
    ...(CONFIGMAPS[c.id] ?? []),
  ];
}

const TLS = "kubernetes.io/tls";
const DOCKER = "kubernetes.io/dockerconfigjson";
const secret = (namespace: string, name: string, days: number, type: string, ...keys: string[]): SecretRow =>
  ({ name, namespace, type, keys: keys.sort(), createdAt: ago(days, `${namespace}/${name}`) });
const SECRETS: Record<string, SecretRow[]> = {
  [G]: [
    secret("vision-lab", "registry-credentials", 50, DOCKER, ".dockerconfigjson"),
    secret("vision-lab", "feature-store-auth", 48, "Opaque", "POSTGRES_USER", "POSTGRES_PASSWORD"),
    secret("vision-lab", "dataset-store-keys", 40, "Opaque", "ENDPOINT", "ACCESS_KEY", "SECRET_KEY"),
    secret("vision-lab", "detector-tls", 21, TLS, "tls.crt", "tls.key"),
    secret("llm-serving", "registry-credentials", 27, DOCKER, ".dockerconfigjson"),
    secret("llm-serving", "chat-gateway-secrets", 27, "Opaque", "API_KEY", "SESSION_SECRET"),
    secret("llm-serving", "chat-tls", 27, TLS, "tls.crt", "tls.key"),
  ],
  [N]: [
    secret("npu-eval", "registry-credentials", 14, DOCKER, ".dockerconfigjson"),
    secret("npu-eval", "result-db-auth", 14, "Opaque", "POSTGRES_USER", "POSTGRES_PASSWORD"),
  ],
};

// ── 워크로드 YAML ─────────────────────────────────────────────────
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** YAML 값 — 숫자·날짜·예약어로 읽힐 수 있는 문자열은 따옴표로 감싼다 */
function scalar(v: unknown): string {
  if (typeof v !== "string") return String(v);
  const plain = /^[\w/][\w ./:@=+-]*$/.test(v) && /[A-Za-z]/.test(v) && !/^\d{4}-\d\d-\d\d/.test(v)
    && !v.includes(": ") && !/^(true|false|null|yes|no|on|off)$/i.test(v);
  return plain ? v : `'${v.replace(/'/g, "''")}'`;
}

/** 객체 → YAML(백엔드의 yaml.safe_dump 와 같은 블록 형식). 값이 undefined 인 키는 뺀다 */
function toYaml(v: unknown, pad = ""): string {
  if (Array.isArray(v)) {
    return v.map((x) => (isObj(x) ? `${pad}- ${toYaml(x, `${pad}  `).slice(pad.length + 2)}` : `${pad}- ${scalar(x)}\n`)).join("");
  }
  if (!isObj(v)) return `${pad}${scalar(v)}\n`;
  return Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => {
    if (Array.isArray(x)) return x.length ? `${pad}${k}:\n${toYaml(x, pad)}` : `${pad}${k}: []\n`;
    if (isObj(x)) return Object.keys(x).length ? `${pad}${k}:\n${toYaml(x, `${pad}  `)}` : `${pad}${k}: {}\n`;
    return `${pad}${k}: ${scalar(x)}\n`;
  }).join("");
}

function containerSpecs(w: Wl) {
  const resources = {
    ...(w.cpu ? { cpu: w.cpu } : {}), ...(w.memory ? { memory: w.memory } : {}),
    ...(w.accel ? { [RESOURCE_KEY[w.accel]]: String(w.accelCount ?? 1) } : {}),
  };
  const [main, side] = containersOf(w);
  return [
    {
      name: main, image: w.image,
      ports: w.ports?.map(([port, target]) => (typeof target === "string" ? { name: target, containerPort: port } : { containerPort: target ?? port })),
      resources: Object.keys(resources).length ? { requests: resources, limits: resources } : undefined,
      volumeMounts: w.pvc ? [{ name: "data", mountPath: "/data" }] : undefined,
    },
    ...(side ? [{ name: side, image: `${R}/mirror/${side}:1.4.0` }] : []),
  ];
}

/** 워크로드(또는 그 파드 하나)의 매니페스트 — managedFields·status 없는 편집용 */
function manifestOf(w: Wl, pod?: Pod): string {
  const labels = { app: w.name };
  const batch = w.kind === "Job" || w.kind === "CronJob";
  const podSpec = { ...(batch ? { restartPolicy: "Never" } : {}), containers: containerSpecs(w) };
  const meta = (name: string, at: string, more: object = {}) =>
    ({ name, namespace: w.ns, uid: uid(`${w.cluster}/${w.ns}/${name}`), creationTimestamp: at, ...more });
  if (pod) {
    const owner = w.kind === "Pod" ? undefined : [{
      apiVersion: batch ? "batch/v1" : "apps/v1", kind: w.kind === "Deployment" ? "ReplicaSet" : w.kind,
      name: w.kind === "Deployment" ? `${w.name}-${rsHash(w)}` : w.name, controller: true,
    }];
    return toYaml({
      apiVersion: "v1", kind: "Pod", metadata: meta(pod.name, pod.at, { labels: podLabels(pod), ownerReferences: owner }),
      spec: { nodeName: pod.node || undefined, ...podSpec },
    });
  }
  const template = { metadata: { labels }, spec: podSpec };
  const selector = { matchLabels: labels };
  const volumeClaimTemplates = w.pvc ? [{
    metadata: { name: "data" },
    spec: { accessModes: ["ReadWriteOnce"], storageClassName: "cinder-ssd", resources: { requests: { storage: w.pvc } } },
  }] : undefined;
  const spec = w.kind === "Deployment" ? { replicas: w.replicas, selector, template }
    : w.kind === "StatefulSet" ? { serviceName: w.name, replicas: w.replicas, selector, template, volumeClaimTemplates }
    : w.kind === "DaemonSet" ? { selector, template }
    : w.kind === "Job" ? { completions: 1, backoffLimit: 2, template }
    : { schedule: w.schedule, suspend: !!w.suspend, jobTemplate: { spec: { template } } };
  return toYaml({ apiVersion: batch ? "batch/v1" : "apps/v1", kind: w.kind, metadata: meta(w.name, createdAt(w), { labels }), spec });
}

/** 종류·네임스페이스·이름으로 지금 매니페스트를 찾는다 — 파드(kind=Pod)도 된다 */
function findManifest(clusterId: string, kind: string, ns: string, name: string): string | undefined {
  const list = workloadsOf(clusterId).filter((w) => w.ns === ns);
  if (kind === "Pod") {
    const p = list.flatMap(podsOf).find((x) => x.name === name);
    return p && manifestOf(p.w, p);
  }
  const w = list.find((x) => x.kind === kind && x.name === name);
  return w && manifestOf(w);
}

/** 미리보기용 — 보낸 YAML 에서 kind·metadata.name·namespace 만 읽는다(전체 파서는 쓰지 않는다) */
function manifestHead(text: string) {
  const meta = /^metadata:[ \t]*\n((?:[ \t]+.*\n?)*)/m.exec(text)?.[1] ?? "";
  const pick = (key: string) => new RegExp(`^[ \\t]+${key}:[ \\t]*["']?([\\w.-]+)`, "m").exec(meta)?.[1];
  return { kind: /^kind:[ \t]*["']?(\w+)/m.exec(text)?.[1], name: pick("name"), namespace: pick("namespace") };
}

// ── 클러스터 템플릿(Magnum ClusterTemplate) ───────────────────────
// 외부망·DNS·이미지 이름은 iaas 예시 데이터와 같다. 키페어는 두지 않는다(노드 VM 에도 키페어가 없다)
const TEMPLATE_DEFAULTS = {
  coe: "kubernetes", master_flavor_id: "m1.large", keypair_id: null, external_network_id: "public", fixed_network: null, fixed_subnet: null,
  dns_nameserver: "10.20.0.2", network_driver: "calico", volume_driver: "cinder", docker_storage_driver: "overlay2", docker_volume_size: null,
  cluster_distro: "ubuntu", server_type: "vm", public: true, hidden: false, tls_disabled: false, floating_ip_enabled: true,
  master_lb_enabled: true, registry_enabled: false,
};

/** kube — 노드 이미지의 K8s 버전(앞의 v 없이). GPU 플레이버(g1.*)면 GPU Operator 라벨을 켠다 */
function template(id: string, name: string, projectId: string, flavor: string, kube: string, days: number, more: Partial<ClusterTemplate> = {}): ClusterTemplate {
  return {
    ...TEMPLATE_DEFAULTS, id: `demo-template-${id}`, name, project_id: projectId, flavor_id: flavor, image_id: nodeImage(kube), kubeVersion: kube,
    labels: { kube_tag: `v${kube}`, container_runtime: "containerd", kube_dashboard_enabled: "true", nvidia_gpu_operator_enabled: String(flavor.startsWith("g1.")) },
    createdAt: daysAgo(days), updatedAt: "", ...more,
  };
}

const TEMPLATES: ClusterTemplate[] = [
  template("k8s-131", "k8s-v1.31-gpu", P_VISION, "g1.l40s.xlarge", "1.31.4", 58), // core 예시 신청서가 가리키는 템플릿(ID·이름·플레이버가 같다)
  template("k8s-131-a100", "k8s-v1.31-gpu-a100", P_LLM, "g1.a100.2xlarge", "1.31.4", 40, { public: false }),
  template("k8s-131-rngd", "k8s-v1.31-npu-rngd", P_NPU, "n1.rngd.xlarge", "1.31.4", 17),
  template("k8s-131-atom", "k8s-v1.31-npu-atom", P_NPU, "n1.atom.large", "1.31.4", 17, { public: false, master_lb_enabled: false, updatedAt: daysAgo(9) }),
  template("k8s-130-cpu", "k8s-v1.30-cpu", P_VISION, "m1.xlarge", "1.30.8", 60, { floating_ip_enabled: false }),
  template("k8s-129-legacy", "k8s-v1.29-legacy", P_VISION, "m1.large", "1.29.10", 61, { public: false, hidden: true }), // 숨김 — 신청 화면에는 안 보인다
];

// ── 핸들러 ────────────────────────────────────────────────────────
/** namespace 쿼리 적용 + 네임스페이스·이름 순(K8s 목록 순서) */
function scoped<T extends { namespace: string; name: string }>(list: T[], ns: string | null): T[] {
  return list.filter((x) => !ns || x.namespace === ns)
    .sort((a, b) => a.namespace.localeCompare(b.namespace) || a.name.localeCompare(b.name));
}

interface Ctx { c: DemoCluster; ns: string | null; p: Record<string, string>; url: URL }

/** GET /api/paas/clusters/:id… 공통 — 클러스터 확인 뒤 namespace 쿼리와 경로 값을 넘긴다 */
function inCluster(path: string, respond: (ctx: Ctx) => Response) {
  return http.get(`/api/paas/clusters/:id${path}`, async ({ params, request }) => {
    await delay(100);
    const c = visibleCluster(params.id);
    if (c instanceof Response) return c;
    const url = new URL(request.url);
    const p = Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)]));
    return respond({ c, ns: url.searchParams.get("namespace"), p, url });
  });
}

const bad = (detail: string) => HttpResponse.json({ detail }, { status: 400 });

export const paasDemoHandlers: HttpHandler[] = [
  // 서비스 클러스터 — 목록·상세(노드그룹 포함)·kubeconfig
  http.get("/api/paas/clusters", async () => {
    await delay(120);
    return items<ClusterSummary>(DEMO_CLUSTERS.filter(canSee).map(clusterSummary));
  }),
  inCluster("", ({ c }) => HttpResponse.json<ClusterDetail>(clusterDetail(c))),
  inCluster("/kubeconfig", ({ c }) => new HttpResponse(kubeconfig(c), {
    headers: { "Content-Type": "application/yaml", "Content-Disposition": `attachment; filename="${c.name}-kubeconfig.yaml"` },
  })),

  // 클러스터 안 K8s 자원 — namespace 쿼리가 있으면 그 네임스페이스만(PV·StorageClass 는 클러스터 전역)
  inCluster("/namespaces", ({ c }) => items<string>(namespacesOf(c))),
  inCluster("/accelerators", ({ c }) => items<ClusterAccelerator>(acceleratorsOf(c))),
  inCluster("/workloads", ({ c, ns }) => {
    const rows = workloadsOf(c.id).map(workloadRow);
    return items<WorkloadRow>(KIND_ORDER.flatMap((k) => scoped(rows.filter((r) => r.kind === k), ns)));
  }),
  inCluster("/pods", ({ c, ns }) => items<PodListRow>(scoped(workloadsOf(c.id).flatMap(podsOf).map(podListRow), ns))),
  inCluster("/services", ({ c, ns }) =>
    HttpResponse.json<{ services: ServiceRow[]; ingresses: IngressRow[] }>({ services: scoped(servicesOf(c), ns), ingresses: scoped(ingressesOf(c), ns) })),
  inCluster("/storage", ({ c, ns }) =>
    HttpResponse.json<{ pvcs: PvcRow[]; pvs: PvRow[]; storageClasses: StorageClassRow[] }>({ pvcs: scoped(claimsOf(c), ns), pvs: volumesOf(c), storageClasses: STORAGE_CLASSES })),
  inCluster("/configs", ({ c, ns }) =>
    HttpResponse.json<{ configmaps: ConfigMapRow[]; secrets: SecretRow[] }>({ configmaps: scoped(configMapsOf(c), ns), secrets: scoped(SECRETS[c.id] ?? [], ns) })),

  // 워크로드 한 건 — YAML(파드도 kind=Pod 로 조회)·파드 목록·파드 로그
  inCluster("/workloads/:kind/:namespace/:name/yaml", ({ c, p }) => {
    const yaml = findManifest(c.id, p.kind, p.namespace, p.name);
    return yaml ? HttpResponse.json({ yaml }) : notFound("워크로드");
  }),
  inCluster("/workloads/:kind/:namespace/:name/pods", ({ c, p }) => {
    const w = workloadsOf(c.id).find((x) => x.kind === p.kind && x.ns === p.namespace && x.name === p.name);
    return w ? HttpResponse.json<{ pods: PodRow[] }>({ pods: podsOf(w).map(podRow) }) : notFound("워크로드");
  }),
  inCluster("/pods/:namespace/:name/logs", ({ c, p, url }) => {
    const pod = workloadsOf(c.id).filter((w) => w.ns === p.namespace).flatMap(podsOf).find((x) => x.name === p.name);
    if (!pod) return notFound("파드");
    return HttpResponse.json({ logs: logsOf(pod, url.searchParams.get("container"), Number(url.searchParams.get("tail")) || 500) });
  }),

  // Secret 값 보기 — 값은 모두 자리 표시
  inCluster("/secrets/:namespace/:name", ({ c, p }) => {
    const s = (SECRETS[c.id] ?? []).find((x) => x.namespace === p.namespace && x.name === p.name);
    if (!s) return notFound("Secret");
    return HttpResponse.json({ name: s.name, namespace: s.namespace, type: s.type, data: Object.fromEntries(s.keys.map((k) => [k, "example-value"])) });
  }),

  // 적용 전 미리보기 — 조회 성격의 POST. before 는 지금 매니페스트, after 는 보낸 YAML 그대로(서버 기본값 채움은 흉내 내지 않는다)
  http.post("/api/paas/clusters/:id/workloads/apply/preview", async ({ params, request }) => {
    await delay(150);
    const c = visibleCluster(params.id);
    if (c instanceof Response) return c;
    const body = (await request.json().catch(() => ({}))) as { yaml?: string; namespace?: string };
    const text = body.yaml ?? "";
    const head = manifestHead(text);
    if (!head.kind || !head.name) return bad("kind·metadata.name 이 있는 단일 리소스 YAML 이어야 합니다.");
    if (head.kind !== "Pod" && !KIND_ORDER.some((k) => k === head.kind)) return bad(`워크로드 종류만 허용: ${head.kind} 불가`);
    const before = findManifest(c.id, head.kind, head.namespace ?? body.namespace ?? "default", head.name) ?? "";
    return HttpResponse.json<WorkloadPreview>({ before, after: `${text.trimEnd()}\n`, action: before ? "update" : "create" });
  }),

  // 클러스터 템플릿 — 조회는 로그인 사용자 누구나(신청 화면)
  http.get("/api/paas/clustertemplates", async () => {
    await delay(120);
    return items<ClusterTemplate>(TEMPLATES);
  }),
  http.get("/api/paas/clustertemplates/:id", async ({ params }) => {
    await delay(80);
    const t = TEMPLATES.find((x) => x.id === params.id);
    return t ? HttpResponse.json<ClusterTemplate>(t) : notFound("클러스터 템플릿");
  }),
];
