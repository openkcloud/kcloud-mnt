/* 데모 실행 예시 데이터 — MNT-AINB(AI 노트북·Kubeflow).
 * 워크스페이스 3개(vision-lab·llm-serving·npu-eval)에 노트북·모델 서비스·파이프라인·실험을 나눠 담는다.
 * 가속기 여유와 워크스페이스 쿼터 사용량은 여기 적은 노트북·서비스에서 계산해 화면끼리 숫자가 맞게 한다.
 * 응답 형태는 ai-development 화면과 MNT-AINB/app/main.py 가 주고받는 그대로이며, 값은 모두 지어낸 것이다. */
import type { EditableProfile } from "@/components/profile-edit-dialog";
import type { KFExperiment, KFInferenceService, KFNotebook, KFPipeline } from "@/lib/types";
import {
  ACCEL, DEMO_CLUSTERS, DEMO_PROJECTS, DEMO_USERS, DEMO_WORKSPACES,
  daysAgo, hoursAgo, minutesAgo, projectName, series, type AccelKey,
} from "./shared";

// ── 공통 도우미 ───────────────────────────────────────────────────
/** 백엔드가 문자열로 주는 시각 표기 — pattern 의 Y·M·D·h·m·s 자리를 채운다(브라우저 지역 시각) */
export function fmt(iso: string, pattern: string): string {
  const d = new Date(iso);
  const two = (n: number) => String(n).padStart(2, "0");
  const part: Record<string, string> = {
    Y: String(d.getFullYear()), M: two(d.getMonth() + 1), D: two(d.getDate()),
    h: two(d.getHours()), m: two(d.getMinutes()), s: two(d.getSeconds()),
  };
  return pattern.replace(/[YMDhms]/g, (c) => part[c]);
}
const day = (n: number) => fmt(daysAgo(n), "Y-M-D");

const clusterOf = (ns?: string) =>
  DEMO_CLUSTERS.find((c) => c.id === DEMO_WORKSPACES.find((w) => w.name === ns)?.clusterId);

/** 목록 항목에 어느 클러스터 것인지 붙인다 — 백엔드가 여러 클러스터를 쓸 때(PaaS 모드)와 같다 */
export function clusterTag(ns?: string) {
  const c = clusterOf(ns);
  return c ? { clusterId: c.id, clusterName: c.name } : {};
}

// ── 가속기 노드 ───────────────────────────────────────────────────
/** 가속기가 달린 노드 — shared 의 클러스터 노드에서 뽑는다(가속기 종류마다 노드 1대) */
export const ACCEL_NODES = DEMO_CLUSTERS.flatMap((c) =>
  c.nodes.flatMap((n) =>
    n.accel
      ? [{
          node: n.name,
          accel: n.accel,
          total: n.accelCount ?? 0,
          label: `${ACCEL[n.accel].vendor} ${ACCEL[n.accel].model}`,
          memTotalMb: ACCEL[n.accel].memoryGb * 1024,
        }]
      : [],
  ),
);
export type AccelNode = (typeof ACCEL_NODES)[number];
export const nodeOf = (accel: AccelKey) => ACCEL_NODES.find((n) => n.accel === accel)!;

/** 쿠버네티스 자원 키 — 개발환경 화면은 "/" 뒤를 대문자로 보여 준다(GPU·NPU·ATOM) */
export const RESOURCE_KEY: Record<AccelKey, string> = {
  l40s: "nvidia.com/gpu",
  a100: "nvidia.com/gpu",
  rngd: "furiosa.ai/rngd",
  atom: "rebellions.ai/atom",
};

// ── 노트북 ────────────────────────────────────────────────────────
/** 목록 응답(KFNotebook) + 상세 응답을 만들 때 쓰는 값. id 는 이름과 같다(백엔드와 동일) */
export interface DemoNotebook extends KFNotebook {
  statusReason: string;
  /** 요청한 가속기 종류 */
  accel?: AccelKey;
  /** 파드가 뜬 지 몇 분 됐는지 — 정지 상태면 파드가 없어 비운다 */
  podAgeMin?: number;
  /** 볼륨 실사용량(GB) */
  usedGb: number;
}

const IMG = {
  jupyterCuda: "kubeflownotebookswg/jupyter-pytorch-cuda-full:v1.9.2",
  codeserver: "kubeflownotebookswg/codeserver-python:v1.9.2",
  rbln: "registry.example.com/openkcloud/codeserver-rbln:1.4.0",
  furiosa: "registry.example.com/openkcloud/jupyter-furiosa-sdk:2025.3",
};

const NOTEBOOK_SPECS: Omit<DemoNotebook, "id" | "url" | "acceleratorKind">[] = [
  {
    name: "vision-train-a100", namespace: "vision-lab", ownerId: "user", status: "Running", statusReason: "",
    image: IMG.jupyterCuda, cpu: "8", memGb: 64, accel: "a100", acceleratorCount: 1, storageGb: 100, usedGb: 61.4,
    createdAt: day(21), lastActivity: minutesAgo(3), podAgeMin: 38,
  },
  {
    name: "vision-aug-l40s", namespace: "vision-lab", ownerId: "researcher-a", status: "Starting",
    statusReason: "컨테이너 이미지 다운로드 중 — 처음 쓰는 이미지는 수 분 걸릴 수 있습니다",
    image: IMG.jupyterCuda, cpu: "4", memGb: 16, accel: "l40s", acceleratorCount: 1, storageGb: 20, usedGb: 0,
    createdAt: day(0), lastActivity: minutesAgo(2), podAgeMin: 2,
  },
  {
    name: "vision-label-cpu", namespace: "vision-lab", ownerId: "user", status: "Stopped", statusReason: "",
    image: IMG.codeserver, cpu: "2", memGb: 8, acceleratorCount: 0, storageGb: 50, usedGb: 12.7,
    createdAt: day(40), lastActivity: daysAgo(6),
  },
  {
    name: "llm-prompt-lab", namespace: "llm-serving", ownerId: "researcher-a", status: "Running", statusReason: "",
    image: IMG.codeserver, cpu: "2", memGb: 8, acceleratorCount: 0, storageGb: 20, usedGb: 3.2,
    createdAt: day(30), lastActivity: minutesAgo(12), podAgeMin: 2 * 1440,
  },
  {
    name: "llm-finetune-l40s", namespace: "llm-serving", ownerId: "researcher-b", status: "Stopped", statusReason: "",
    image: IMG.jupyterCuda, cpu: "8", memGb: 48, accel: "l40s", acceleratorCount: 1, storageGb: 200, usedGb: 118.9,
    createdAt: day(12), lastActivity: daysAgo(2),
  },
  {
    name: "npu-rngd-bench", namespace: "npu-eval", ownerId: "researcher-b", status: "Running", statusReason: "",
    image: IMG.furiosa, cpu: "4", memGb: 16, accel: "rngd", acceleratorCount: 1, storageGb: 50, usedGb: 9.8,
    createdAt: day(9), lastActivity: minutesAgo(1), podAgeMin: 20,
  },
  {
    name: "npu-atom-compile", namespace: "npu-eval", ownerId: "researcher-b", status: "Stopped", statusReason: "",
    image: IMG.rbln, cpu: "4", memGb: 16, accel: "atom", acceleratorCount: 2, storageGb: 50, usedGb: 21.5,
    createdAt: day(15), lastActivity: daysAgo(4),
  },
];

export const NOTEBOOKS: DemoNotebook[] = NOTEBOOK_SPECS.map((n) => ({
  ...n,
  id: n.name,
  url: `/ai-development/notebooks/${n.name}`,
  ...(n.accel ? { acceleratorKind: ACCEL[n.accel].kind } : {}),
}));

/** 노트북 파드가 올라간 노드 — 가속기를 쓰면 그 가속기 노드, 아니면 워크스페이스 클러스터의 첫 워커 */
export function notebookNode(nb: DemoNotebook): string {
  if (nb.accel) return nodeOf(nb.accel).node;
  return clusterOf(nb.namespace)?.nodes.find((n) => n.role === "worker")?.name ?? "-";
}

/** 작업공간(/home/jovyan) 파일 — 워크스페이스마다 한 벌. [이름, 크기, 몇 분 전에 고쳤는지] */
const WORKSPACE_FILES: Record<string, [string, string, number][]> = {
  "vision-lab": [
    ["checkpoints/", "—", 38], ["datasets/", "—", 2880], ["runs/", "—", 40], [".cache/", "—", 300],
    ["config.yaml", "1.1 KB", 120], ["eval.ipynb", "182.3 KB", 1500], ["requirements.txt", "214 B", 20160], ["train.py", "6.4 KB", 55],
  ],
  "llm-serving": [
    ["adapters/", "—", 2900], ["data/", "—", 7200], ["prompts/", "—", 15], [".cache/", "—", 600],
    ["eval_prompts.ipynb", "96.1 KB", 14], ["finetune_lora.py", "9.8 KB", 2950], ["requirements.txt", "188 B", 30000],
  ],
  "npu-eval": [
    ["compiled/", "—", 22], ["onnx/", "—", 4300], ["results/", "—", 5], [".cache/", "—", 900],
    ["benchmark.ipynb", "74.5 KB", 4], ["compile_resnet50.py", "3.2 KB", 4320], ["README.md", "1.8 KB", 12000],
  ],
};

/** 파일 목록은 파드 안에서 읽는다 — 실행 중이 아니면 빈 목록 */
export function notebookFiles(nb: DemoNotebook) {
  if (nb.status !== "Running") return [];
  return (WORKSPACE_FILES[nb.namespace] ?? []).map(([name, size, min]) => ({
    name, size, modified: minutesAgo(min), isDir: name.endsWith("/"),
  }));
}

/** Pod 이벤트 — 쿠버네티스가 1시간쯤만 보관하므로 방금 뜬 파드에만 있다. 최근 것이 앞 */
export function notebookEvents(nb: DemoNotebook) {
  const age = nb.podAgeMin;
  if (age == null || age > 60) return [];
  const pod = `${nb.namespace}/${nb.name}-0`;
  const ev = (after: number, reason: string, message: string, type = "Normal", count = 1) => ({
    time: fmt(minutesAgo(Math.max(0, age - after)), "M-D h:m:s"), reason, message, type, count,
  });
  const scheduled = [
    ev(0.2, "Scheduled", `Successfully assigned ${pod} to ${notebookNode(nb)}`),
    ev(0, "FailedScheduling", "0/3 nodes are available: pod has unbound immediate PersistentVolumeClaims.", "Warning", 2),
  ];
  if (nb.status === "Starting") return [ev(0.4, "Pulling", `Pulling image "${nb.image}"`), ...scheduled];
  return [
    ev(0.7, "Started", "Started container notebook"),
    ev(0.6, "Created", "Created container notebook"),
    ev(0.5, "Pulled", `Container image "${nb.image}" already present on machine`),
    ...scheduled,
  ];
}

/** 환경 변수와 파드 배치 정보 — 파드가 없으면(정지) 빈 값 */
export function notebookEnv(nb: DemoNotebook, index: number) {
  if (nb.status !== "Running") {
    const none = "-";
    return { items: [], pod: { podName: none, node: none, podIP: none, image: nb.image, runtimeClass: none, serviceAccount: none, startedAt: none } };
  }
  const direct = (name: string, value: string) => ({ name, value, source: "직접 지정" });
  const gpu = nb.accel && ACCEL[nb.accel].kind === "GPU";
  return {
    items: [
      { name: "MODEL_STORE_CREDENTIAL", value: "(참조값)", source: "Secret/ConfigMap 참조" },
      direct("MODEL_STORE_ENDPOINT", "minio-service.kubeflow:9000"),
      direct("NB_PREFIX", `/notebook/${nb.namespace}/${nb.name}`),
      ...(gpu ? [direct("NVIDIA_VISIBLE_DEVICES", "all")] : []),
      direct("TZ", "Asia/Seoul"),
    ],
    pod: {
      podName: `${nb.name}-0`,
      node: notebookNode(nb),
      podIP: `10.100.${index + 1}.${17 + index * 3}`,
      image: nb.image,
      runtimeClass: gpu ? "nvidia" : "-",
      serviceAccount: "default-editor",
      startedAt: fmt(minutesAgo(nb.podAgeMin ?? 0), "Y-M-D h:m"),
    },
  };
}

/** 볼륨 스냅샷 — 실행 중이면 2개, 정지면 1개, 막 만든 노트북은 없음. id 는 "노트북명/시각.tar.gz" */
export function notebookSnapshots(nb: DemoNotebook) {
  const days = nb.status === "Running" ? [1, 8] : nb.status === "Stopped" ? [7] : [];
  return days.map((d, i) => ({
    id: `${nb.name}/${fmt(daysAgo(d), "Y-M-D_h-m-s")}.tar.gz`,
    createdAt: fmt(daysAgo(d), "Y-M-D h-m-s"),
    sizeMb: +(nb.usedGb * (38 - i * 5)).toFixed(1), // 캐시를 뺀 작업 파일만 묶는다
  }));
}

// ── 모델 서비스(KServe InferenceService) ─────────────────────────
/** 목록 응답(KFInferenceService) + 지표 응답을 만들 때 쓰는 값 */
export type DemoServing = Omit<KFInferenceService, "acceleratorKind"> & {
  namespace: string;
  acceleratorKind?: KFInferenceService["acceleratorKind"];
  statusReason: string;
  gpuNode?: string;
  gpuModel?: string;
  /** 쓰는 가속기 종류 */
  accel?: AccelKey;
  /** 요청 1건의 구간별 평균(ms) — 전처리·추론·후처리. LLM 은 vLLM 지표를 따로 쓴다 */
  stagesMs?: [number, number, number];
  /** vLLM 이 서비스하는 모델 */
  modelId?: string;
};

type ServingSpec = Pick<DemoServing, "name" | "namespace" | "ownerId" | "status" | "modelName" | "cpu" | "memoryGi" | "gpu">
  & Partial<Pick<DemoServing, "statusReason" | "storageUri" | "accel" | "requests" | "stagesMs" | "p95LatencyMs" | "modelId">>;

const SERVING_SPECS: ServingSpec[] = [
  {
    name: "resnet50-classifier", namespace: "vision-lab", ownerId: "user", status: "Ready", modelName: "pytorch",
    storageUri: "s3://models/resnet50/serve", cpu: "2", memoryGi: 4, gpu: 1, accel: "a100",
    requests: 18420, stagesMs: [3.42, 7.85, 0.61], p95LatencyMs: 14.8,
  },
  {
    name: "yolov8n-detector", namespace: "vision-lab", ownerId: "researcher-a", status: "Deploying", modelName: "pytorch",
    statusReason: "컨테이너 이미지 다운로드 중 — 처음 쓰는 이미지는 수 분 걸릴 수 있습니다",
    storageUri: "s3://models/yolov8n/serve", cpu: "2", memoryGi: 4, gpu: 0,
  },
  {
    name: "llama-3-8b-chat", namespace: "llm-serving", ownerId: "researcher-a", status: "Ready", modelName: "vllm",
    modelId: "llama-3-8b-instruct", cpu: "8", memoryGi: 32, gpu: 1, accel: "l40s", requests: 5312, p95LatencyMs: 1040,
  },
  {
    name: "mistral-7b-instruct", namespace: "llm-serving", ownerId: "researcher-b", status: "Failed", modelName: "vllm",
    statusReason: "메모리가 부족해 강제 종료됐습니다 (재시작 4회). 자원 변경에서 메모리를 늘리세요 — LLM은 보통 8GB 이상 필요합니다",
    modelId: "mistral-7b-instruct", cpu: "4", memoryGi: 4, gpu: 1, accel: "l40s",
  },
  {
    name: "resnet50-npu", namespace: "npu-eval", ownerId: "researcher-b", status: "Ready", modelName: "triton",
    storageUri: "s3://models/resnet50-npu/serve", cpu: "2", memoryGi: 4, gpu: 1, accel: "atom",
    requests: 9640, stagesMs: [3.38, 4.12, 0.58], p95LatencyMs: 10.9,
  },
];

/** 준비된 LLM 의 vLLM 지표(예시) — 목표(P99 1초)를 조금 넘겨 자동 진단 카드가 보이게 한다 */
const LLM_STATS: Record<string, {
  ttftMs: number; tpotMs: number; otherMs: number; avgOutputTokens: number; p95OutputTokens: number;
  p50Ms: number; p95Ms: number; p99Ms: number; ttftP95Ms: number; tpotP95Ms: number;
  kvPct: number; prefixHitPct: number; running: number; genTokPerSec: number; promptTokPerSec: number;
}> = {
  "llama-3-8b-chat": {
    ttftMs: 142.3, tpotMs: 18.52, otherMs: 12.1, avgOutputTokens: 36.4, p95OutputTokens: 64,
    p50Ms: 780, p95Ms: 1040, p99Ms: 1210, ttftP95Ms: 310, tpotP95Ms: 27.5,
    kvPct: 41.3, prefixHitPct: 18.6, running: 2, genTokPerSec: 96.8, promptTokPerSec: 412.5,
  },
};
const decodeMs = (m: (typeof LLM_STATS)[string]) => +(m.tpotMs * m.avgOutputTokens).toFixed(1);
const e2eMs = (m: (typeof LLM_STATS)[string]) => +(m.ttftMs + decodeMs(m) + m.otherMs).toFixed(1);

export const SERVING: DemoServing[] = SERVING_SPECS.map((s) => {
  const llm = LLM_STATS[s.name];
  // 한 건에 평균 N ms 가 걸리면 초당 1000/N 건 — 백엔드와 같은 계산
  const avgMs = llm ? e2eMs(llm) : (s.stagesMs ?? []).reduce((a, b) => a + b, 0);
  return {
    statusReason: "",
    requests: 0,
    p95LatencyMs: 0,
    ...s,
    id: s.name,
    modelVersion: s.storageUri?.split("/").pop() ?? "v1",
    replicas: 1,
    rpsAvg: avgMs ? +(1000 / avgMs).toFixed(1) : 0,
    endpoint: `https://portal.example.com/api/ainb/serving/${s.name}/predict`,
    ...(s.accel
      ? { acceleratorKind: ACCEL[s.accel].kind, gpuNode: nodeOf(s.accel).node, gpuModel: nodeOf(s.accel).label }
      : {}),
  };
});

/** 저장소(MinIO)에 올라가 있는 모델 — 서비스 배포 창의 선택 목록. [이름, 형식, 파일 수, 크기(MB), 몇 시간 전에 올렸는지] */
const STORED: [string, string, number, number, number][] = [
  ["resnet50-npu/serve", "triton", 3, 26.8, 0.7],
  ["resnet50/serve", "pytorch", 2, 98.1, 25],
  ["yolov8n/serve", "pytorch", 2, 12.6, 6],
  ["llama-3-8b-lora", "", 4, 163.9, 2], // 어댑터만 있어 바로 배포할 수 없는 폴더
];
export const MODEL_STORE = {
  bucket: "models",
  items: STORED.map(([name, format, files, sizeMb, hours]) => ({
    name, format, files, sizeMb, servable: !!format, uri: `s3://models/${name}`, updatedAt: fmt(hoursAgo(hours), "Y-M-D h:m"),
  })),
};

// ── 가속기 여유 · 워크스페이스(Profile) ───────────────────────────
/** 가속기를 잡고 있는 파드 — 실행 중인 노트북과 준비된 서비스 */
const accelHolders = () => [
  ...NOTEBOOKS.filter((n) => n.status === "Running" && n.accel).map((n) => ({
    name: `${n.name}-0`, namespace: n.namespace, node: nodeOf(n.accel!).node, count: n.acceleratorCount,
  })),
  ...SERVING.filter((s) => s.status === "Ready" && s.accel).map((s) => ({
    name: `${s.name}-predictor-0`, namespace: s.namespace, node: nodeOf(s.accel!).node, count: s.gpu ?? 0,
  })),
];

/** 가속기 총량·사용량·여유 — 한 워크로드는 노드 한 대 안에서만 돌므로 노드별 여유가 상한이다 */
export function gpuAvailability() {
  const holders = accelHolders();
  const perNode = ACCEL_NODES.map((n) => {
    const used = holders.filter((h) => h.node === n.node).reduce((a, h) => a + h.count, 0);
    return { node: n.node, total: n.total, used, free: Math.max(0, n.total - used) };
  });
  const total = perNode.reduce((a, n) => a + n.total, 0);
  const used = perNode.reduce((a, n) => a + n.used, 0);
  return {
    total, used, available: total - used, perNode,
    maxPerPod: Math.max(0, ...perNode.map((n) => n.free)),
    maxPerNode: Math.max(0, ...perNode.map((n) => n.total)),
    holders,
  };
}

/** 워크스페이스 한도(ResourceQuota)와 지금 실제로 쓰는 양 — CPU(코어)·메모리(GB)·가속기(장)·저장(GB) */
const QUOTA: Record<string, { cpu: number; mem: number; acc: number; storage: number; actual: { cpu: number; mem: number } }> = {
  "vision-lab": { cpu: 32, mem: 128, acc: 4, storage: 500, actual: { cpu: 6.8, mem: 41.5 } },
  "llm-serving": { cpu: 32, mem: 128, acc: 4, storage: 500, actual: { cpu: 3.9, mem: 27.2 } },
  "npu-eval": { cpu: 16, mem: 64, acc: 6, storage: 200, actual: { cpu: 1.7, mem: 6.3 } },
};

export interface DemoProfile extends EditableProfile {
  owner: string;
  members: number;
  projectId: string | null;
  projectName: string | null;
  actual: { cpu: number; mem: number };
  plugins: string[];
  notebooks: number;
  pipelines: number;
  deployments: number;
  status: string;
}

/** 쿼터 사용량은 예약 기준 — 파드가 있는 노트북(정지 제외)과 서비스의 요청량을 더한다. 볼륨은 정지해도 남는다 */
export function profiles(): DemoProfile[] {
  return DEMO_WORKSPACES.map((w) => {
    const nbs = NOTEBOOKS.filter((n) => n.namespace === w.name);
    const svs = SERVING.filter((s) => s.namespace === w.name);
    const pods = [
      ...nbs.filter((n) => n.status !== "Stopped").map((n) => ({ cpu: +n.cpu, mem: n.memGb, acc: n.acceleratorCount })),
      ...svs.map((s) => ({ cpu: +(s.cpu ?? 0), mem: s.memoryGi ?? 0, acc: s.gpu ?? 0 })),
    ];
    const sum = (pick: (p: (typeof pods)[number]) => number) => pods.reduce((a, p) => a + pick(p), 0);
    const q = QUOTA[w.name];
    const kinds = new Set(DEMO_CLUSTERS.find((c) => c.id === w.clusterId)?.nodes.flatMap((n) => (n.accel ? [ACCEL[n.accel].kind] : [])));
    return {
      name: w.name,
      projectId: w.projectId,
      projectName: projectName(w.projectId),
      owner: w.owner,
      ownerEmail: DEMO_USERS.find((u) => u.username === w.owner)?.email ?? `${w.owner}@example.com`,
      members: DEMO_PROJECTS.find((p) => p.id === w.projectId)?.members.length ?? 1,
      cpuQuota: { used: sum((p) => p.cpu), limit: q.cpu },
      memQuota: { used: sum((p) => p.mem), limit: q.mem },
      accQuota: { used: sum((p) => p.acc), limit: q.acc },
      storageQuota: { used: nbs.reduce((a, n) => a + n.storageGb, 0), limit: q.storage },
      actual: q.actual,
      plugins: ["PodDefaults", ...kinds],
      notebooks: nbs.length,
      pipelines: PIPELINES.filter((p) => p.info.namespace === w.name).length,
      deployments: svs.length,
      status: "Active",
      ...clusterTag(w.name),
    };
  });
}

// ── 파이프라인(KFP) ───────────────────────────────────────────────
type StepKind = "data" | "compute" | "ml" | "deploy";
interface DemoStep { id: string; kind: StepKind; /** 실행 시간에서 차지하는 비중 */ share: number; image: string }
type RunState = "SUCCEEDED" | "FAILED" | "RUNNING";
interface DemoRun {
  id: string; name: string; state: RunState; createdAt: string; finishedAt: string; durSec: number;
  /** 기록이 남은 단계 수 — 실패·실행 중이면 그 단계까지만 */
  reached: number;
  /** 캐시로 건너뛴 앞 단계 수 */
  cached: number;
}
export interface DemoPipeline {
  /** 목록 응답 — 화면 필터에 맞춰 워크스페이스(namespace)를 붙인다 */
  info: KFPipeline & { namespace: string };
  dag: DemoStep[];
  runList: DemoRun[];
  schedules: { name: string; cron: string; enabled: boolean; daysAgo: number }[];
  /** 성공한 실행이 남기는 산출물 */
  outputs: { step: string; name: string; sizeMb: number }[];
  /** 이 파이프라인이 만든 모델을 쓰는 서비스 */
  services: string[];
}

const PY = "python:3.11-slim";
const TORCH = "pytorch/pytorch:2.5.1-cuda12.4-cudnn9-runtime";
const NPU_SDK = "registry.example.com/openkcloud/npu-compiler:1.4.0";
const step = (id: string, kind: StepKind, share: number, image = PY): DemoStep => ({ id, kind, share, image });
/** 실행 한 건 — [몇 분 전에 시작, 걸린 초, 상태, 진행한 단계 수, 캐시된 단계 수] */
type RunSpec = [startedMinAgo: number, durSec: number, state?: RunState, reached?: number, cached?: number];

function definePipeline(
  n: number,
  base: Pick<DemoPipeline["info"], "name" | "namespace" | "description" | "ownerId" | "acceleratorKind">,
  dag: DemoStep[],
  runs: RunSpec[],
  rest: Pick<DemoPipeline, "schedules" | "outputs" | "services">,
): DemoPipeline {
  const runList = [...runs]
    .sort((a, b) => a[0] - b[0]) // 최근 실행이 앞
    .map(([ago, durSec, state = "SUCCEEDED", reached = dag.length, cached = 0], i): DemoRun => ({
      id: `${(0x5a17c000 + n * 256 + i).toString(16)}-7b1e-4c2d-8f3a-0000000000${n}${i}`,
      name: `${base.name}-run-${1000 + n * 1370 + (runs.length - i) * 53}`,
      state,
      createdAt: minutesAgo(ago),
      finishedAt: state === "RUNNING" ? "" : minutesAgo(ago - durSec / 60),
      durSec, reached, cached,
    }));
  const done = runList.filter((r) => r.state !== "RUNNING");
  return {
    info: {
      id: `7e1d0c0${n}-5b2a-4c3d-9e8f-00000000000${n}`,
      ...base,
      steps: dag.length,
      runs: runList.length,
      successRate: done.length ? +(done.filter((r) => r.state === "SUCCEEDED").length / done.length).toFixed(2) : 0,
      lastRun: runList[0] ? fmt(runList[0].createdAt, "Y-M-D") : "",
      status: "Active",
    },
    dag, runList, ...rest,
  };
}

const H = 60;
const D = 1440;
export const PIPELINES: DemoPipeline[] = [
  definePipeline(
    1,
    {
      name: "resnet50-train", namespace: "vision-lab", ownerId: "user", acceleratorKind: "GPU",
      description: "이미지 분류 모델 학습 — 데이터 적재·전처리·학습·평가·모델 등록",
    },
    [
      step("load-dataset", "data", 0.12), step("preprocess", "data", 0.18), step("train", "ml", 0.55, TORCH),
      step("evaluate", "compute", 0.1, TORCH), step("register-model", "deploy", 0.05),
    ],
    // 지금 학습 단계를 도는 실행 1건, 사흘 전 학습 단계에서 실패한 실행 1건
    [[35, 2100, "RUNNING", 3], [26 * H, 2840], [2 * D + 90, 2910], [3 * D + 40, 1220, "FAILED", 3], [5 * D + 20, 3020], [7 * D + 75, 3105]],
    {
      schedules: [{ name: "nightly-retrain", cron: "0 0 2 * * *", enabled: true, daysAgo: 14 }],
      outputs: [
        { step: "train", name: "model.pt", sizeMb: 97.8 },
        { step: "evaluate", name: "metrics.json", sizeMb: 0.002 },
        { step: "register-model", name: "resnet50.mar", sizeMb: 98.1 },
      ],
      services: ["resnet50-classifier"],
    },
  ),
  definePipeline(
    2,
    {
      name: "yolov8n-train", namespace: "vision-lab", ownerId: "researcher-a", acceleratorKind: "GPU",
      description: "객체 검출 모델 학습 — 증강·학습·모델 내보내기",
    },
    [
      step("load-dataset", "data", 0.1), step("augment", "data", 0.2), step("train", "ml", 0.6, TORCH),
      step("export-model", "compute", 0.1, TORCH),
    ],
    // 가장 최근 실행은 앞의 두 단계를 캐시로 건너뛰었다
    [[6 * H, 1260, "SUCCEEDED", 4, 2], [2 * D + 300, 1890], [4 * D + 200, 1925]],
    {
      schedules: [],
      outputs: [{ step: "train", name: "best.pt", sizeMb: 6.2 }, { step: "export-model", name: "yolov8n.onnx", sizeMb: 12.4 }],
      services: ["yolov8n-detector"],
    },
  ),
  definePipeline(
    3,
    {
      name: "resnet50-npu-compile", namespace: "npu-eval", ownerId: "researcher-b", acceleratorKind: "NPU",
      description: "NPU용 모델 변환 — 양자화·컴파일·성능 측정·배포",
    },
    [
      step("fetch-model", "data", 0.1), step("quantize", "compute", 0.25, NPU_SDK), step("compile-npu", "compute", 0.45, NPU_SDK),
      step("benchmark", "compute", 0.15, NPU_SDK), step("deploy-model", "deploy", 0.05),
    ],
    [[50, 780], [2 * D + 30, 812], [4 * D + 10, 795]],
    {
      schedules: [{ name: "daily-benchmark", cron: "0 0 12 * * *", enabled: true, daysAgo: 9 }],
      outputs: [{ step: "compile-npu", name: "resnet50_npu.bin", sizeMb: 26.3 }, { step: "benchmark", name: "benchmark.json", sizeMb: 0.004 }],
      services: ["resnet50-npu"],
    },
  ),
  definePipeline(
    4,
    {
      name: "llama-3-8b-finetune", namespace: "llm-serving", ownerId: "researcher-a", acceleratorKind: "GPU",
      description: "언어 모델 LoRA 미세조정 — 데이터 준비·토큰화·미세조정·평가·어댑터 등록",
    },
    [
      step("prepare-dataset", "data", 0.08), step("tokenize", "data", 0.07), step("finetune-lora", "ml", 0.7, TORCH),
      step("evaluate", "compute", 0.12, TORCH), step("register-adapter", "deploy", 0.03),
    ],
    [[3 * H, 5400], [D + 120, 2100, "FAILED", 3], [3 * D + 60, 5520], [6 * D + 15, 5610]],
    {
      schedules: [{ name: "weekly-finetune", cron: "0 0 9 * * 1", enabled: false, daysAgo: 20 }],
      outputs: [
        { step: "finetune-lora", name: "adapter_model.safetensors", sizeMb: 163.5 },
        { step: "evaluate", name: "eval_results.json", sizeMb: 0.003 },
      ],
      services: [],
    },
  ),
];

/** 실행 한 건의 단계별 소요 시간 — 캐시된 단계는 0초, 실패·실행 중이면 마지막 단계에 그 상태가 남는다 */
function runSteps(p: DemoPipeline, r: DemoRun) {
  const done = p.dag.slice(0, r.reached);
  const weight = done.reduce((a, s, i) => a + (i < r.cached ? 0 : s.share), 0) || 1;
  const raw = done.map((s, i) => ({
    name: s.id,
    durSec: i < r.cached ? 0 : Math.round((r.durSec * s.share) / weight),
    phase: i === done.length - 1 && r.state !== "SUCCEEDED" ? r.state : "SUCCEEDED",
    cached: i < r.cached,
  }));
  const total = raw.reduce((a, s) => a + s.durSec, 0) || 1;
  return { total, steps: raw.map((s) => ({ ...s, pct: Math.round((s.durSec / total) * 100) })) };
}

/** 최근 실행들의 단계 분해 — 성능 분석 화면의 병목 카드용(파이프라인 구분 없이 최근 순) */
export function workflowRuns(limit = 6) {
  return PIPELINES.flatMap((p) => p.runList.map((r) => ({ p, r })))
    .sort((a, b) => b.r.createdAt.localeCompare(a.r.createdAt))
    .slice(0, limit)
    .map(({ p, r }) => {
      const { total, steps } = runSteps(p, r);
      const worst = steps.reduce((a, s) => (s.durSec > a.durSec ? s : a));
      return {
        workflow: r.name,
        workflowId: r.id,
        pipeline: p.info.name,
        services: p.services,
        cachedSteps: steps.filter((s) => s.cached).length,
        phase: r.state === "SUCCEEDED" ? "Succeeded" : r.state === "FAILED" ? "Failed" : r.state,
        startedAt: r.createdAt,
        totalSec: total,
        steps,
        bottleneck: worst.name,
        bottleneckPct: worst.pct,
      };
    });
}

/** 끝난 실행의 총 소요 시간 — 오래된 것부터(차트 x축) */
export const runHistory = (p: DemoPipeline) =>
  p.runList
    .filter((r) => r.state !== "RUNNING")
    .map((r) => ({ run: r.name.slice(0, 24), durSec: r.durSec, state: r.state, at: fmt(r.createdAt, "M-D h:m") }))
    .reverse();

/** 실행 결과물 — 성공한 최근 2회의 산출물과 실행 로그. path 는 "<버킷>/<객체 키>" */
export function pipelineArtifacts(p: DemoPipeline) {
  const files = p.runList.filter((r) => r.state === "SUCCEEDED").slice(0, 2).flatMap((r) =>
    p.outputs.map((o) => ({
      name: o.name,
      step: o.step,
      run: r.id.slice(0, 8),
      path: `mlpipeline/v2/artifacts/${p.info.name}/${r.id}/${o.step}/${o.name}`,
      sizeMb: o.sizeMb,
      updatedAt: fmt(r.finishedAt, "Y-M-D h:m"),
    })),
  );
  const logs = p.runList.slice(0, 2).map((r) => ({
    name: "main.log",
    step: "실행 로그",
    run: r.name,
    path: `mlpipeline/artifacts/${r.name}/${p.dag[0].id}/main.log`,
    sizeMb: 0.004,
    updatedAt: fmt(r.createdAt, "Y-M-D h:m"),
  }));
  return [...files, ...logs];
}

/** 파이프라인 정의(YAML) — KFP v2 pipeline spec 을 줄여 적은 예시 */
export function pipelineYaml(p: DemoPipeline): string {
  return [
    "# 데모 실행의 예시 파이프라인 정의입니다.",
    "pipelineInfo:",
    `  name: ${p.info.name}`,
    `  description: ${JSON.stringify(p.info.description)}`,
    "schemaVersion: 2.1.0",
    "sdkVersion: kfp-2.9.0",
    "root:",
    "  dag:",
    "    tasks:",
    ...p.dag.flatMap((s, i) => [
      `      ${s.id}:`,
      "        taskInfo:",
      `          name: ${s.id}`,
      "        componentRef:",
      `          name: comp-${s.id}`,
      ...(i ? ["        dependentTasks:", `          - ${p.dag[i - 1].id}`] : []),
    ]),
    "deploymentSpec:",
    "  executors:",
    ...p.dag.flatMap((s) => [`    exec-${s.id}:`, "      container:", `        image: ${s.image}`]),
    "",
  ].join("\n");
}

// ── 실험(Katib HPO) ───────────────────────────────────────────────
export const EXPERIMENTS: (KFExperiment & { namespace: string; trialsSucceeded: number })[] = [
  {
    id: "resnet50-lr-sweep", name: "resnet50-lr-sweep", namespace: "vision-lab", pipelineId: "", ownerId: "user",
    objective: "maximize accuracy", goal: 0.93, bestMetric: 0.9412, status: "Succeeded", createdAt: day(5),
    bestTrial: "resnet50-lr-sweep-7f2c9d",
    bestParams: [{ name: "lr", value: "0.0031" }, { name: "batch_size", value: "128" }, { name: "weight_decay", value: "0.0005" }],
    searchSpace: [
      { name: "lr", type: "double", range: ["0.0001", "0.01"] },
      { name: "batch_size", type: "categorical", range: ["64", "128", "256"] },
      { name: "weight_decay", type: "double", range: ["0.0001", "0.001"] },
    ],
    algorithm: "bayesianoptimization", maxTrials: 12, parallelTrials: 3, realTraining: true, trials: 12, trialsSucceeded: 12,
  },
  {
    id: "yolov8n-aug-search", name: "yolov8n-aug-search", namespace: "vision-lab", pipelineId: "", ownerId: "researcher-a",
    objective: "maximize mAP50", goal: 0.65, bestMetric: 0.612, status: "Running", createdAt: day(0),
    bestTrial: "yolov8n-aug-search-b41e02",
    bestParams: [{ name: "mosaic", value: "0.8" }, { name: "mixup", value: "0.1" }, { name: "lr0", value: "0.0072" }],
    searchSpace: [
      { name: "mosaic", type: "double", range: ["0.0", "1.0"] },
      { name: "mixup", type: "double", range: ["0.0", "0.3"] },
      { name: "lr0", type: "double", range: ["0.001", "0.02"] },
    ],
    algorithm: "tpe", maxTrials: 20, parallelTrials: 2, realTraining: true, trials: 7, trialsSucceeded: 6,
  },
  {
    id: "llama-3-8b-lora-hpo", name: "llama-3-8b-lora-hpo", namespace: "llm-serving", pipelineId: "", ownerId: "researcher-a",
    objective: "minimize val_loss", goal: 1.2, bestMetric: 1.184, status: "Succeeded", createdAt: day(3),
    bestTrial: "llama-3-8b-lora-hpo-93ad5c",
    bestParams: [{ name: "lora_r", value: "16" }, { name: "lora_alpha", value: "32" }, { name: "lr", value: "0.0002" }],
    searchSpace: [
      { name: "lora_r", type: "categorical", range: ["8", "16", "32"] },
      { name: "lora_alpha", type: "categorical", range: ["16", "32", "64"] },
      { name: "lr", type: "double", range: ["0.00005", "0.0005"] },
    ],
    algorithm: "random", maxTrials: 8, parallelTrials: 1, realTraining: true, trials: 8, trialsSucceeded: 7,
  },
  {
    id: "hpo-smoke-test", name: "hpo-smoke-test", namespace: "llm-serving", pipelineId: "", ownerId: "researcher-b",
    objective: "maximize accuracy", goal: 0.9, bestMetric: 0, status: "Failed", createdAt: day(8),
    bestTrial: "", bestParams: [],
    searchSpace: [{ name: "lr", type: "double", range: ["0.01", "0.05"] }],
    algorithm: "grid", maxTrials: 3, parallelTrials: 1, realTraining: false, trials: 3, trialsSucceeded: 0,
  },
  {
    id: "resnet50-quant-search", name: "resnet50-quant-search", namespace: "npu-eval", pipelineId: "", ownerId: "researcher-b",
    objective: "maximize accuracy", goal: 0.75, bestMetric: 0.7581, status: "Succeeded", createdAt: day(2),
    bestTrial: "resnet50-quant-search-2c7e11",
    bestParams: [{ name: "calibration_samples", value: "512" }, { name: "quant_scheme", value: "per-channel" }],
    searchSpace: [
      { name: "calibration_samples", type: "categorical", range: ["128", "256", "512"] },
      { name: "quant_scheme", type: "categorical", range: ["per-tensor", "per-channel"] },
    ],
    algorithm: "grid", maxTrials: 6, parallelTrials: 2, realTraining: true, trials: 6, trialsSucceeded: 6,
  },
];

// ── 벤치마크 ──────────────────────────────────────────────────────
/** 클러스터 GPU 실측 벤치마크(행렬곱·메모리 대역폭) — CUDA 로 도는 시험이라 GPU 노드만 결과가 있다 */
export const HW_BENCHMARKS = [
  { node: nodeOf("l40s").node, status: "Done", gpu: nodeOf("l40s").label, fp32Tflops: 38.6, fp16Tflops: 142.3, memBwGbs: 412.5, vramGb: 48 },
  { node: nodeOf("a100").node, status: "Done", gpu: nodeOf("a100").label, fp32Tflops: 18.9, fp16Tflops: 236.4, memBwGbs: 688.2, vramGb: 80 },
];

/** 배포 모델 부하 테스트(100회·동시 10) 결과 — 아직 재 보지 않은 서비스는 화면에 "—" 로 나온다 */
const LOAD_TEST = { requests: 100, concurrency: 10, errorRate: 0 };
export const MODEL_BENCHMARKS = [
  { name: "resnet50-classifier", ...LOAD_TEST, rps: 742.3, avgMs: 12.6, p50Ms: 11.8, p95Ms: 14.8, p99Ms: 19.2, at: fmt(minutesAgo(42), "h:m:s") },
  { name: "resnet50-npu", ...LOAD_TEST, rps: 1180.4, avgMs: 8.1, p50Ms: 7.6, p95Ms: 10.9, p99Ms: 13.4, at: fmt(hoursAgo(5), "h:m:s") },
];

// ── LLM 추론 지표(vLLM) ───────────────────────────────────────────
const SLO_P99_MS = 1000;

/** LLM 목록의 한 줄 — 준비 전이면 지표가 비어 있다 */
export function llmEntry(s: DemoServing) {
  const m = LLM_STATS[s.name];
  return {
    name: s.name, namespace: s.namespace, modelId: s.modelId ?? "", ready: s.status === "Ready",
    requests: s.requests ?? 0,
    ttftMs: m?.ttftMs ?? null, tpotMs: m?.tpotMs ?? null, e2eMs: m ? e2eMs(m) : null,
    tokensPerSec: m ? +(1000 / m.tpotMs).toFixed(1) : null,
    kvCacheUsagePct: m?.kvPct ?? 0, runningReqs: m?.running ?? 0,
    ...clusterTag(s.namespace),
  };
}

const llmBreakdown = (ttft: number, decode: number, other: number) => [
  { stage: "첫 토큰까지 (대기+프리필)", ms: ttft, key: "ttft" },
  { stage: "나머지 토큰 생성 (디코드)", ms: decode, key: "decode" },
  { stage: "기타 (전송·후처리)", ms: other, key: "other" },
];

/** 지연 분해·분위수·KV cache·대기열 — 준비 전인 LLM 은 측정값 없이 같은 형태로 준다 */
export function llmDetail(s: DemoServing) {
  const m = LLM_STATS[s.name];
  const model = s.modelId ?? s.name;
  if (!m) {
    return {
      model, requests: 0,
      latency: { ttftMs: null, tpotMs: null, e2eMs: null, p50Ms: null, p95Ms: null, p99Ms: null, ttftP95Ms: null, tpotP95Ms: null },
      breakdown: llmBreakdown(0, 0, 0),
      cache: { gpuUsagePct: 0, prefixHitPct: null, cpuUsagePct: 0 },
      queue: { running: 0, waiting: 0, swapped: 0, preemptions: 0 },
      throughput: { genTokPerSec: 0, promptTokPerSec: 0, avgOutputTokens: 0, p95OutputTokens: null },
      series: [],
    };
  }
  // 최근 5분(10초 간격)의 분위수 추이
  const line = (base: number, swing: number, seed: number) => series(30, base, swing, seed).map(Math.round);
  const [p50, p95, p99] = [line(m.p50Ms, 40, 1), line(m.p95Ms, 50, 2), line(m.p99Ms, 90, 3)];
  return {
    model, requests: s.requests ?? 0,
    latency: {
      ttftMs: m.ttftMs, tpotMs: m.tpotMs, e2eMs: e2eMs(m), p50Ms: m.p50Ms, p95Ms: m.p95Ms, p99Ms: m.p99Ms,
      ttftP95Ms: m.ttftP95Ms, tpotP95Ms: m.tpotP95Ms,
    },
    breakdown: llmBreakdown(m.ttftMs, decodeMs(m), m.otherMs),
    cache: { gpuUsagePct: m.kvPct, prefixHitPct: m.prefixHitPct, cpuUsagePct: 0 },
    queue: { running: m.running, waiting: 0, swapped: 0, preemptions: 0 },
    throughput: { genTokPerSec: m.genTokPerSec, promptTokPerSec: m.promptTokPerSec, avgOutputTokens: m.avgOutputTokens, p95OutputTokens: m.p95OutputTokens },
    series: p50.map((v, i) => ({ t: fmt(minutesAgo((29 - i) / 6), "h:m:s"), p50: v, p95: p95[i], p99: p99[i] })),
  };
}

/** 지표에 규칙을 적용한 병목 소견 — 준비 전인 LLM 은 소견이 없다 */
export function llmInsights(s: DemoServing) {
  const m = LLM_STATS[s.name];
  const model = s.modelId ?? s.name;
  const base = { sloP99Ms: SLO_P99_MS, model, at: fmt(new Date().toISOString(), "Y-M-D h:m:s") };
  if (!m) return { ...base, items: [] };
  const over = Math.round(((m.p99Ms - SLO_P99_MS) / SLO_P99_MS) * 100);
  const total = e2eMs(m);
  const decodePct = Math.round((decodeMs(m) / total) * 100);
  return {
    ...base,
    items: [
      {
        severity: "critical",
        title: `${model} 추론 지연 P99이 목표를 ${over}% 초과하고 있습니다`,
        detail: `누적 ${s.requests}건의 실제 요청에서 계산한 P99가 ${m.p99Ms}ms로, 목표치 ${SLO_P99_MS}ms를 넘습니다.`,
        evidence: [
          { label: "실측 P99", value: `${m.p99Ms}ms`, detail: `목표 ${SLO_P99_MS}ms` },
          { label: "실측 P50", value: `${m.p50Ms}ms`, detail: "중앙값" },
          { label: "대상 요청", value: `${s.requests}건`, detail: "측정에 사용된 누적 요청" },
        ],
        actions: [
          "핫스팟 프로파일링을 실행해 어떤 연산이 시간을 쓰는지 확인",
          "출력 토큰 수(max_tokens)를 줄이거나 스트리밍 응답 적용",
          "동시 요청이 많다면 레플리카를 늘려 대기 시간 감소",
        ],
      },
      {
        severity: "info",
        title: "지연의 대부분이 '토큰 생성' 구간에서 발생합니다",
        detail: `전체 ${Math.round(total)}ms 중 디코드가 ${Math.round(decodeMs(m))}ms(${decodePct}%) — 출력 토큰 수에 비례해 늘어나는 구간입니다.`,
        evidence: [
          { label: "TPOT", value: `${m.tpotMs}ms`, detail: "토큰 1개당" },
          { label: "평균 출력", value: `${m.avgOutputTokens} 토큰`, detail: "요청당" },
        ],
        actions: ["max_tokens 조정 또는 스트리밍 응답으로 체감 지연 개선"],
      },
    ],
  };
}

/** 연산별 소요 시간(핫스팟) — 추론 1회를 추적한 자동 샘플링 결과. 준비 전인 LLM 은 기록이 없다 */
export function llmProfile(s: DemoServing) {
  const hot = (component: string, ms: number, calls: number, reason: string, ops: string[]) => ({ component, ms, calls, reason, ops });
  const rows = [
    hot("Attention (FlashAttention)", 148.3, 1024, "어텐션 커널", ["aten::scaled_dot_product_attention"]),
    hot("선형계층 행렬곱 (GEMM)", 121.7, 4352, "가중치 곱셈", ["aten::addmm", "aten::matmul"]),
    hot("정규화 (RMSNorm)", 46.2, 2112, "레이어 정규화", ["aten::rms_norm"]),
    hot("샘플링 (다음 토큰 선택)", 38.9, 96, "확률 계산", ["aten::softmax", "aten::topk"]),
    hot("메모리 복사 (GPU↔CPU)", 31.5, 288, "텐서 이동", ["aten::copy_", "aten::to"]),
    hot("활성함수 (SiLU/SwiGLU)", 26.0, 1024, "비선형 변환", ["aten::silu"]),
  ];
  const totalMs = +rows.reduce((a, r) => a + r.ms, 0).toFixed(1);
  const measured = !!LLM_STATS[s.name];
  return {
    running: false,
    at: measured ? fmt(minutesAgo(1), "Y-M-D h:m:s") : null,
    error: null,
    result: measured
      ? { samples: 1, maxTokens: 32, totalMs, events: 18240, hotspots: rows.map((r) => ({ ...r, pct: +((r.ms / totalMs) * 100).toFixed(1) })) }
      : null,
    mode: measured ? "auto" : null,
    auto: true,
    intervalSec: 60,
    kernelLevel: false,
    kernelNote: "연산(op) 단위 소요 시간만 보여 줍니다. GPU 커널 단위 시간은 이 예시에 들어 있지 않습니다.",
  };
}
