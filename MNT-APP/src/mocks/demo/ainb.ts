/* 데모 실행 예시 응답 — MNT-AINB(/api/ainb): AI 노트북(Kubeflow) 워크스페이스·노트북·파이프라인·실험·모델 서비스·성능 지표.
 * 조회(GET)만 답한다. 생성·변경·삭제는 index.ts 의 공통 응답(403 DEMO_READONLY)으로 넘어간다.
 *   예외 — 세션(auth/login·logout·me)과 LLM 대화(metrics/llm/chat): 바뀌는 것이 없어 정해 둔 답을 돌려준다.
 * 데이터는 ainb-fixtures.ts 에 있고, 화면이 3초마다 다시 받는 실측 값(노트북 CPU·가속기 상태)만 요청할 때마다 조금씩 바꾼다.
 * 개발환경(IDE)은 실제 Jupyter·code-server 가 없으므로 접속 주소 없이(connectMode "mock") 답해 화면이 연결 안내를 표시한다. */
import { http, HttpResponse, delay, type HttpHandler, type JsonBodyType } from "msw";
import type { AinbClusters } from "@/lib/ainb-api";
import type { NotebookResource } from "@/lib/notebook-api";
import {
  ACCEL_NODES, EXPERIMENTS, HW_BENCHMARKS, MODEL_BENCHMARKS, MODEL_STORE, NOTEBOOKS, PIPELINES, RESOURCE_KEY, SERVING,
  clusterTag, fmt, gpuAvailability, llmDetail, llmEntry, llmInsights, llmProfile, nodeOf, notebookEnv, notebookEvents,
  notebookFiles, notebookNode, notebookSnapshots, pipelineArtifacts, pipelineYaml, profiles, runHistory, workflowRuns,
  type AccelNode, type DemoNotebook, type DemoPipeline, type DemoServing,
} from "./ainb-fixtures";
import { DEMO_CLUSTERS, currentDemoUser, daysAgo, hoursAgo, notFound, type AccelKey } from "./shared";

const A = "/api/ainb";

/** 예시 응답 — 실제 호출처럼 조금 늦게 준다 */
async function ok(body: JsonBodyType) {
  await delay(60);
  return HttpResponse.json(body);
}

const query = (request: Request, key: string) => new URL(request.url).searchParams.get(key);

// ── 요청할 때마다 조금씩 달라지는 실측 값 ─────────────────────────
/** base 주변을 천천히 오르내린다 — 3초 주기 그래프가 움직이게 */
function live(base: number, swing: number, seed = 0): number {
  const t = Date.now() / 1000;
  return +(base + (Math.sin(t / 7 + seed) * 0.7 + Math.sin(t / 1.9 + seed * 3) * 0.3) * swing).toFixed(1);
}

/** 노드별 가속기 부하(예시) — [사용률 %, 메모리 점유 비율, 온도 ℃, 전력 W] */
const NODE_LOAD: Record<AccelKey, [number, number, number, number]> = {
  l40s: [64, 0.72, 61, 212],
  a100: [91, 0.83, 72, 286],
  rngd: [48, 0.35, 55, 96],
  atom: [22, 0.2, 47, 41],
};

/** 노드 가속기의 지금 상태 — 백엔드의 nvidia-smi 실측과 같은 형태(노드당 한 줄) */
function nodeGpuNow(n: AccelNode, seed: number) {
  const [util, mem, temp, power] = NODE_LOAD[n.accel];
  return {
    node: n.node,
    gpu: n.label,
    utilPct: Math.round(Math.min(100, live(util, 6, seed))),
    memUsedMb: Math.round(n.memTotalMb * mem + live(0, 240, seed + 1)),
    memTotalMb: n.memTotalMb,
    tempC: Math.round(live(temp, 2, seed + 2)),
    powerW: live(power, 12, seed + 3),
  };
}

// ── 노트북 ────────────────────────────────────────────────────────
/** 노트북 하위 조회 — 목록에 없는 이름이면 404 */
const nbGet = (suffix: string, build: (nb: DemoNotebook, index: number) => JsonBodyType) =>
  http.get(`${A}/notebooks/:id${suffix}`, ({ params }) => {
    const i = NOTEBOOKS.findIndex((n) => n.id === params.id);
    return i < 0 ? notFound("노트북") : ok(build(NOTEBOOKS[i], i));
  });

const listed = (nb: DemoNotebook) => ({ ...nb, ...clusterTag(nb.namespace) });

/** 개발환경 접속 정보 — 프록시할 실제 서버가 없어 "mock" 으로 답한다(화면이 iframe 대신 자체 미리보기를 그린다) */
function connectInfo(nb: DemoNotebook): NotebookResource {
  return {
    namespace: nb.namespace,
    name: nb.name,
    status: nb.status,
    image: nb.image,
    resources: {
      cpu: nb.cpu,
      memory: `${nb.memGb}Gi`,
      ...(nb.accel ? { accelerator: { kind: RESOURCE_KEY[nb.accel], count: nb.acceleratorCount } } : {}),
    },
    workspaceVolume: { pvcName: `${nb.name}-vol`, sizeGb: nb.storageGb, mountPath: "/home/jovyan" },
    connectUrl: `mock-preview://notebook/${nb.namespace}/${nb.name}`,
    connectMode: "mock",
  };
}

const notebookHandlers: HttpHandler[] = [
  http.get(`${A}/notebooks`, ({ request }) => {
    const ns = query(request, "namespace");
    return ok({ items: NOTEBOOKS.filter((n) => !ns || n.namespace === ns).map(listed) });
  }),
  nbGet("", listed),
  nbGet("/connect", connectInfo),
  // 볼륨 사용량은 파드 안에서 재므로 실행 중일 때만 나온다
  nbGet("/volume", (nb) => {
    const running = nb.status === "Running";
    return {
      pvcName: `${nb.name}-vol`,
      sizeGb: nb.storageGb,
      usedBytes: running ? Math.round(nb.usedGb * 1024 ** 3) : null,
      usedHuman: running ? `${nb.usedGb.toFixed(1)} GB` : null,
      usedPercent: running ? +((nb.usedGb / nb.storageGb) * 100).toFixed(1) : null,
    };
  }),
  nbGet("/files", (nb) => ({ items: notebookFiles(nb), path: "/" })),
  // CPU(mCore)·메모리(MiB) 순간값 — 요청량의 일부를 쓰는 것으로 보인다
  nbGet("/stats", (nb, i) =>
    nb.status === "Running"
      ? { cpuMilli: live(+nb.cpu * 350, +nb.cpu * 60, i), memMi: live(nb.memGb * 420, nb.memGb * 12, i + 1) }
      : { cpuMilli: 0, memMi: 0 },
  ),
  nbGet("/events", (nb) => ({ items: notebookEvents(nb) })),
  nbGet("/env", notebookEnv),
  // 개발환경 화면의 가속기 모니터 — 노트북이 올라간 노드의 가속기 상태와 할당량
  // 정지한 노트북은 파드가 없어 노드를 모른다(nodeGpu 없음)
  nbGet("/gpu", (nb, i) => {
    const hasPod = nb.status !== "Stopped";
    return {
      node: hasPod ? notebookNode(nb) : "-",
      podPhase: nb.status === "Running" ? "Running" : hasPod ? "Pending" : "Unknown",
      allocated: nb.accel ? { kind: RESOURCE_KEY[nb.accel], count: nb.acceleratorCount } : null,
      nodeGpu: hasPod && nb.accel ? nodeGpuNow(nodeOf(nb.accel), i) : null,
    };
  }),
  nbGet("/snapshots", (nb) => ({ items: notebookSnapshots(nb) })),
];

// ── 파이프라인 ────────────────────────────────────────────────────
const findPipeline = (id: unknown) => PIPELINES.find((p) => p.info.id === id);

/** 파이프라인 하위 조회 — 목록에 없는 ID 면 404 */
const plGet = (suffix: string, build: (p: DemoPipeline, n: number) => JsonBodyType) =>
  http.get(`${A}/pipelines/:id/${suffix}`, ({ params }) => {
    const p = findPipeline(params.id);
    return p ? ok(build(p, PIPELINES.indexOf(p) + 1)) : notFound("파이프라인");
  });

const allArtifacts = () => PIPELINES.flatMap(pipelineArtifacts);

const pipelineHandlers: HttpHandler[] = [
  http.get(`${A}/pipelines`, () => ok({ items: PIPELINES.map((p) => p.info) })),
  // 단계는 한 줄로 이어진다 — 앞 단계가 끝나야 다음 단계가 돈다
  plGet("dag", (p) => ({
    nodes: p.dag.map((s, i) => ({
      id: s.id, name: s.id, dependsOn: i ? [p.dag[i - 1].id] : [], image: s.image, kind: s.kind, level: i,
    })),
    levels: p.dag.length,
  })),
  plGet("runs", (p) => ({
    items: p.runList.map((r) => ({ id: r.id, name: r.name, state: r.state, createdAt: r.createdAt, finishedAt: r.finishedAt })),
  })),
  plGet("run-history", (p) => ({ items: runHistory(p) })),
  plGet("schedules", (p, n) => ({
    items: p.schedules.map((s, i) => ({
      id: `5c4ed00${n}-2a6f-4d1b-b7c9-00000000000${i}`,
      name: s.name,
      cron: s.cron,
      status: s.enabled ? "ENABLED" : "DISABLED",
      createdAt: fmt(daysAgo(s.daysAgo), "Y-M-D h:m"),
    })),
  })),
  plGet("artifacts", (p) => ({ items: pipelineArtifacts(p) })),
  http.get(`${A}/pipelines/:id/yaml`, ({ params }) => {
    const p = findPipeline(params.id);
    if (!p) return notFound("파이프라인");
    return new HttpResponse(pipelineYaml(p), {
      headers: { "Content-Type": "application/x-yaml", "Content-Disposition": `attachment; filename="${p.info.name}.yaml"` },
    });
  }),
  // 아티팩트 내려받기 — 목록에 있는 경로만, 내용은 짧은 예시 파일
  http.get(`${A}/artifacts/download`, ({ request }) => {
    const a = allArtifacts().find((x) => x.path === query(request, "path"));
    if (!a) return notFound("아티팩트");
    const body = a.name.endsWith(".json")
      ? JSON.stringify({ demo: true, pipelineStep: a.step, run: a.run, note: "데모 실행의 예시 파일입니다." }, null, 2)
      : `데모 실행의 예시 파일입니다 — ${a.name} (${a.step}, 실행 ${a.run})\n실제 산출물은 들어 있지 않습니다.\n`;
    return new HttpResponse(body, {
      headers: { "Content-Type": "application/octet-stream", "Content-Disposition": `attachment; filename="${a.name}"` },
    });
  }),
];

// ── 모델 서비스 · LLM 지표 ────────────────────────────────────────
const isLlm = (s: DemoServing) => s.modelName === "vllm";

/** ?service= 로 고른 LLM — 지정이 없으면 준비된 첫 번째 */
function pickLlm(request: Request): DemoServing | undefined {
  const name = query(request, "service");
  const llms = SERVING.filter(isLlm);
  return name ? llms.find((s) => s.name === name) : (llms.find((s) => s.status === "Ready") ?? llms[0]);
}

const llmGet = (suffix: string, build: (s: DemoServing) => JsonBodyType) =>
  http.get(`${A}/metrics/llm/${suffix}`, ({ request }) => {
    const s = pickLlm(request);
    return s ? ok(build(s)) : notFound("LLM 서비스");
  });

const servingHandlers: HttpHandler[] = [
  http.get(`${A}/serving`, () => ok({ items: SERVING.map((s) => ({ ...s, ...clusterTag(s.namespace) })) })),
  http.get(`${A}/models`, () => ok(MODEL_STORE)),
  // 판정·예측 모델의 구간별 지연 — 준비된 것만, LLM 은 아래 vLLM 지표로 따로 본다
  http.get(`${A}/metrics/serving`, () =>
    ok({
      items: SERVING.filter((s) => s.status === "Ready" && !isLlm(s)).map((s) => {
        const [pre, infer, post] = s.stagesMs ?? [0, 0, 0];
        return {
          name: s.name,
          namespace: s.namespace,
          format: s.modelName,
          accelerator: s.gpu ? `${s.acceleratorKind ?? "GPU"} ${s.gpu}장` : "CPU",
          requests: s.requests ?? 0,
          measured: !!s.stagesMs,
          breakdown: [
            { stage: "입력 전처리", ms: pre, key: "pre" },
            { stage: "모델 추론", ms: infer, key: "infer" },
            { stage: "결과 후처리", ms: post, key: "post" },
          ],
          totalMs: +(pre + infer + post).toFixed(2),
          p95Ms: s.p95LatencyMs || null,
          ...clusterTag(s.namespace),
        };
      }),
    }),
  ),
  http.get(`${A}/metrics/llms`, () => ok({ items: SERVING.filter(isLlm).map(llmEntry) })),
  llmGet("detail", llmDetail),
  llmGet("insights", llmInsights),
  llmGet("profile", llmProfile),
  // LLM 대화·테스트 요청 — 실제 모델이 없어 같은 문장을 돌려준다(상태를 바꾸지 않는 조회성 호출)
  http.post(`${A}/metrics/llm/chat`, async ({ request }) => {
    const s = pickLlm(request);
    if (!s) return notFound("LLM 서비스");
    if (s.status !== "Ready") {
      return HttpResponse.json({ detail: `${s.name} 서비스가 준비되지 않았습니다(데모 실행).`, code: "DEMO_NO_DATA" }, { status: 503 });
    }
    await delay(700);
    return HttpResponse.json({
      content: "데모 실행의 예시 응답입니다. 실제 모델이 연결되어 있지 않아, 어떤 질문에도 이 문장을 돌려줍니다.",
      usage: { prompt_tokens: 24, completion_tokens: 31, total_tokens: 55 },
      latencyMs: 716.4,
    });
  }),
];

// ── 세션 · 워크스페이스 · 실험 · 벤치마크 · 가속기 ────────────────
const session = () => {
  const u = currentDemoUser();
  return { username: u.username, role: u.role };
};

const clusters: AinbClusters = {
  mode: "paas",
  items: DEMO_CLUSTERS.map((c) => ({ id: c.id, name: c.name, fetchedAt: hoursAgo(1) })),
};

const commonHandlers: HttpHandler[] = [
  // 포털 로그인 뒤 받는 AI 노트북 세션 — 데모는 고른 역할의 계정으로 늘 성공한다
  http.post(`${A}/auth/login`, () => ok(session())),
  http.post(`${A}/auth/logout`, () => ok({ ok: true })),
  http.get(`${A}/auth/me`, () => ok(session())),
  http.get(`${A}/clusters`, () => ok(clusters)),
  http.get(`${A}/profiles`, () => ok({ items: profiles() })),
  http.get(`${A}/resources/gpu-availability`, () => ok(gpuAvailability())),
  http.get(`${A}/experiments`, () => ok({ items: EXPERIMENTS })),
  http.get(`${A}/benchmarks`, () => ok({ items: HW_BENCHMARKS })),
  http.get(`${A}/benchmarks/model`, () => ok({ items: MODEL_BENCHMARKS })),
  http.get(`${A}/metrics/gpu`, () => ok({ items: ACCEL_NODES.map(nodeGpuNow) })),
  http.get(`${A}/metrics/pipeline-runs`, ({ request }) => ok({ items: workflowRuns(Number(query(request, "limit")) || 6) })),
];

export const ainbDemoHandlers: HttpHandler[] = [
  ...commonHandlers,
  ...notebookHandlers,
  ...pipelineHandlers,
  ...servingHandlers,
];
