/* 데모 실행의 MNT-OBS 로그 예시 응답 — LogQL 검색·라벨·볼륨·내보내기·실시간 스트림, 개요 화면의 최근 오류 로그.
 * 예시 로그는 틀(LOG_TEMPLATES) 16개를 요청한 기간에 고르게 놓아 만든다. 그래서 어느 기간을 골라도 줄이 나온다.
 * LogQL 은 화면이 만드는 범위만 해석한다: {라벨="값"} 선택자와 |= "단어" 같은 줄 필터.
 * 클러스터·노드·네임스페이스는 shared.ts 값을 쓰고, 파드 이름과 메시지는 모두 지어낸 것이다. */
import { http, HttpResponse, delay, type HttpHandler, type JsonBodyType } from "msw";
import type { ErrorLog, LogRow, LogSearchResult, LogVolumeRow } from "@/lib/obs-api";
import { DEMO_CLUSTERS, DEMO_WORKSPACES, type DemoCluster } from "./shared";

const BASE = "/api/obs/monitoring";
const HOUR = 3_600_000;
const [GPU, NPU] = DEMO_CLUSTERS;
const [WS_VISION, WS_LLM, WS_NPU] = DEMO_WORKSPACES.map((w) => w.name);

const json = <T>(body: T, init?: ResponseInit) => HttpResponse.json(body as JsonBodyType, init);
const query = (request: Request) => new URL(request.url).searchParams;

// ── 예시 로그 틀 ──────────────────────────────────────────────────
// 파드 로그의 job 값은 화면 기본 쿼리(lib/logql.ts LOG_DEFAULT_SELECTOR)와 같아야 첫 화면에 줄이 나온다.
const pod = (c: DemoCluster, node: number, namespace: string, name: string, container: string) => ({
  cluster: c.name, namespace, pod: name, container, node: c.nodes[node].name, job: "loki.source.kubernetes.pods",
});
const unit = (c: DemoCluster, node: number, name: string) => ({
  cluster: c.name, node: c.nodes[node].name, unit: name, job: "loki.source.journal",
});

const TRAINER = pod(GPU, 1, WS_VISION, "detector-train-0", "trainer");
const VLLM = pod(GPU, 2, WS_LLM, "ko-chat-8b-7d9f6c5b8-x2k4p", "vllm");
const DCGM = pod(GPU, 2, "gpu-operator", "nvidia-dcgm-exporter-7hq2x", "nvidia-dcgm-exporter");
const RNGD_BENCH = pod(NPU, 1, WS_NPU, "rngd-bench-0", "runner");
const ATOM_EVAL = pod(NPU, 2, WS_NPU, "atom-resnet-eval-0", "runner");

interface LogTemplate {
  level: "error" | "warning" | "info" | "debug";
  labels: Record<string, string>;
  /** k 로 숫자를 조금씩 바꿔 같은 틀이 되풀이돼도 줄이 똑같지 않게 한다 */
  message: (k: number) => string;
  /** 자동 추출 필드(XID·오류 종류) — 화면에서 배지로 보인다 */
  fields?: { xid_code?: string; error_type?: string };
}

const LOG_TEMPLATES: LogTemplate[] = [
  { level: "info", labels: TRAINER, message: (k) => `epoch ${12 + (k % 30)}/50 step ${1840 + k * 40} loss=${(0.61 - (k % 30) * 0.006).toFixed(4)} throughput=412 img/s` },
  { level: "info", labels: VLLM, message: (k) => `POST /v1/chat/completions 200 prompt_tokens=${380 + k * 7} completion_tokens=${96 + k * 3} ttft=0.${21 + (k % 40)}s` },
  { level: "warning", labels: VLLM, message: (k) => `request queue length ${17 + (k % 6)} exceeds soft limit 16 (model=ko-chat-8b)` },
  { level: "error", labels: TRAINER, message: () => "RuntimeError: CUDA out of memory. Tried to allocate 2.50 GiB (GPU 0; 47.99 GiB total capacity)", fields: { error_type: "OOM" } },
  { level: "error", labels: pod(GPU, 2, "kube-system", "node-problem-detector-4kq7m", "node-problem-detector"), message: (k) => `kernel: NVRM: Xid (PCI:0000:3b:00): 31, pid=${20418 + k}, Ch 00000018, MMU Fault`, fields: { xid_code: "31" } },
  { level: "warning", labels: DCGM, message: (k) => `GPU 1 temperature ${84 + (k % 3)}C above slowdown threshold, clocks throttled` },
  { level: "info", labels: DCGM, message: (k) => `collected 2 GPUs, 38 metrics in ${11 + (k % 5)}ms` },
  { level: "error", labels: pod(GPU, 1, WS_LLM, "llm-gateway-5c7b9d6f4-q8w2r", "gateway"), message: () => "upstream timed out after 60s while reading response from ko-chat-8b (504)", fields: { error_type: "Timeout" } },
  { level: "info", labels: pod(GPU, 0, "kube-system", "coredns-5d78c9869d-8xk2m", "coredns"), message: (k) => `[INFO] ${GPU.nodes[1].ip}:${41000 + k} - ${5000 + k} "A IN registry.example.com. udp 42 false 512" NOERROR qr,rd,ra 82 0.001s` },
  { level: "info", labels: RNGD_BENCH, message: (k) => `benchmark model=ko-chat-8b batch=8 tokens/s=${(1180 + k * 1.7).toFixed(1)} p99=${402 + (k % 20)}ms device=RNGD-${k % 2}` },
  { level: "warning", labels: ATOM_EVAL, message: (k) => `inference latency p99 ${34 + (k % 8)}.4ms above target 30ms (device=ATOM-${k % 4})` },
  { level: "info", labels: RNGD_BENCH, message: (k) => `loaded model artifact /models/ko-chat-8b.enf in ${(3.1 + (k % 9) * 0.2).toFixed(1)}s (compile cache hit)` },
  { level: "debug", labels: ATOM_EVAL, message: (k) => `scheduler: assigned device ATOM-${k % 4} to request ${8800 + k}` },
  { level: "info", labels: pod(NPU, 0, "monitoring", "alloy-9k2vd", "alloy"), message: (k) => `component=loki.source.kubernetes.pods msg="tailing targets" count=${38 + (k % 5)}` },
  { level: "warning", labels: unit(GPU, 1, "kubelet.service"), message: (k) => `eviction manager: attempting to reclaim ephemeral-storage, available ${9 + (k % 4)}%` },
  { level: "info", labels: unit(NPU, 2, "containerd.service"), message: (k) => `image pull complete registry.example.com/${WS_NPU}/runner:1.4.2 in ${(8 + (k % 20) * 0.3).toFixed(1)}s` },
];

const LOG_LINES = 48; // 한 번의 검색이 만드는 줄 수(필터 전)

/** n 번째 예시 줄 — 틀을 돌아가며 고른다. level 도 라벨로 넣어 {level="error"} 선택자가 통한다. */
function logLine(n: number, t: number): LogRow {
  const tpl = LOG_TEMPLATES[(n * 5 + 2) % LOG_TEMPLATES.length];
  return {
    timestamp: new Date(t).toISOString(),
    log_level: tpl.level,
    message: tpl.message(n % 97),
    labels: { ...tpl.labels, level: tpl.level },
    detected_fields: { ...tpl.fields },
  };
}

/** [start, end] 구간의 예시 로그(최신 순). 구간을 48칸으로 나눠 칸마다 한 줄 —
 *  칸을 절대 시각에 맞추므로 같은 기간을 다시 검색해도 같은 줄이 같은 시각에 나온다. */
function logPool(start: number, end: number): LogRow[] {
  const slot = Math.max((end - start) / LOG_LINES, 1);
  const last = Math.floor(end / slot);
  return Array.from({ length: LOG_LINES }, (_, j) => last - j)
    .map((n) => logLine(n, (n - 0.5 + 0.3 * Math.sin(n * 2.7)) * slot))
    .filter((row) => Date.parse(row.timestamp) >= start);
}

// ── LogQL 해석(선택자 + 줄 필터) ──────────────────────────────────
const toRegExp = (source: string) => {
  try {
    return new RegExp(source);
  } catch {
    return null; // 잘못된 정규식 — 아무 줄도 맞지 않는 것으로 본다
  }
};
// 라벨: = != 는 값 전체 비교, =~ !~ 는 전체 일치 정규식(Loki 규칙)
const labelHit = (op: string, actual: string, want: string) =>
  op === "=" ? actual === want
  : op === "!=" ? actual !== want
  : (toRegExp(`^(?:${want})$`)?.test(actual) ?? false) === (op === "=~");
// 줄 필터: |= != 는 포함 여부, |~ !~ 는 정규식
const lineHit = (op: string, line: string, want: string) =>
  op === "|=" ? line.includes(want)
  : op === "!=" ? !line.includes(want)
  : (toRegExp(want)?.test(line) ?? false) === (op === "|~");

/** 쿼리와 log_level 로 줄 하나를 판정하는 함수를 만든다. 선택자가 없으면 전체가 맞는다. */
function logMatcher(logql: string, level: string | null) {
  const selector = /\{([^}]*)\}/.exec(logql);
  const labelTests = Array.from((selector?.[1] ?? "").matchAll(/([A-Za-z_]\w*)\s*(=~|!~|!=|=)\s*"([^"]*)"/g));
  const pipeline = selector ? logql.slice(selector.index + selector[0].length) : logql;
  const lineTests = Array.from(pipeline.matchAll(/(\|=|!=|\|~|!~)\s*"([^"]*)"/g));
  return (row: LogRow) =>
    (!level || row.log_level === level) &&
    labelTests.every(([, key, op, want]) => labelHit(op, row.labels[key] ?? "", want)) &&
    lineTests.every(([, op, want]) => lineHit(op, row.message, want));
}

/** search·export 공통 — query·log_level·start·end·direction 을 적용한 줄. 기간이 없으면 지난 span. */
function searchLogs(q: URLSearchParams, span = HOUR): LogRow[] {
  const end = Date.parse(q.get("end") ?? "") || Date.now();
  const start = Date.parse(q.get("start") ?? "") || end - span;
  const rows = logPool(start, end).filter(logMatcher(q.get("query") ?? "", q.get("log_level")));
  return q.get("direction") === "forward" ? rows.reverse() : rows;
}

/** 틀마다 한 줄씩 — 라벨 목록·볼륨·스트림이 쓴다(n = 0..15 가 틀 16개를 한 번씩 돈다) */
const oneOfEach = () => LOG_TEMPLATES.map((_, n) => logLine(n, Date.now()));

// ── 실시간 스트림(SSE) ────────────────────────────────────────────
const STREAM_TICK_MS = 2000;
const STREAM_MAX = 300; // 10분 뒤 스트림을 닫는다(화면은 「연결이 끊겼습니다」를 띄우고 검색 결과로 돌아간다)
const sseEvent = (row: LogRow) => `event: log\ndata: ${JSON.stringify(row)}\n\n`;

/** 스트림 본문을 서비스 워커로 넘길 수 있는 브라우저인지(MSW 와 같은 방법으로 확인). 안 되면 본문이 끝나야 전달된다. */
function canStream() {
  try {
    const probe = new ReadableStream({ start: (c) => c.close() });
    new MessageChannel().port1.postMessage(probe, [probe]);
    return true;
  } catch {
    return false;
  }
}

/** 조건에 맞는 틀을 2초마다 한 줄씩 흘려보낸다. 맞는 틀이 없으면 연결만 유지한다. */
function liveLogStream(matching: number[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  let timer: ReturnType<typeof setInterval> | undefined;
  let tick = 0;
  return new ReadableStream<Uint8Array>({
    start(controller) {
      const push = () => {
        try {
          if (tick >= STREAM_MAX) {
            clearInterval(timer);
            controller.close();
            return;
          }
          // 같은 틀이 다시 돌 때는 n 을 16씩 밀어 숫자만 달라지게 한다
          const n = matching.length ? matching[tick % matching.length] + LOG_TEMPLATES.length * Math.floor(tick / matching.length) : -1;
          controller.enqueue(encoder.encode(n < 0 ? ": keep-alive\n\n" : sseEvent(logLine(n, Date.now()))));
          tick += 1;
        } catch {
          clearInterval(timer); // 화면이 스트림을 닫은 뒤
        }
      };
      push();
      timer = setInterval(push, STREAM_TICK_MS);
    },
    cancel() {
      clearInterval(timer);
    },
  });
}

// ── 핸들러 ────────────────────────────────────────────────────────
const CSV_LABELS = ["cluster", "namespace", "pod", "container", "node", "unit"];
const csvCell = (v: string) => `"${v.replace(/"/g, '""')}"`;

export const obsLogDemoHandlers: HttpHandler[] = [
  // 개요 화면의 최근 오류 로그 — 지난 6시간의 error 줄, 최신 순
  http.get(`${BASE}/error-logs`, ({ request }) => {
    const limit = Number(query(request).get("limit")) || 4;
    const logs: ErrorLog[] = searchLogs(new URLSearchParams({ log_level: "error" }), 6 * HOUR).slice(0, limit);
    return json({ logs });
  }),

  http.get(`${BASE}/logs/search`, async ({ request }) => {
    const q = query(request);
    const limit = Number(q.get("limit")) || 100;
    const rows = searchLogs(q);
    await delay(200);
    return json<LogSearchResult>({
      logs: rows.slice(0, limit),
      pagination: { total: rows.length, limit, offset: 0, has_next: rows.length > limit },
      warnings: [],
    });
  }),

  http.get(`${BASE}/logs/labels`, () => {
    const labels = Array.from(new Set(oneOfEach().flatMap((row) => Object.keys(row.labels))));
    return json<{ labels: string[] }>({ labels });
  }),

  // 알람 정책 생성 창도 cluster·container·unit 값을 여기서 가져온다
  http.get(`${BASE}/logs/label-values`, ({ request }) => {
    const label = query(request).get("label") ?? "";
    const values = Array.from(new Set(oneOfEach().map((row) => row.labels[label]).filter(Boolean))).sort();
    return json<{ label: string; values: string[] }>({ label, values });
  }),

  // 라벨 조합(클러스터 + 네임스페이스 또는 유닛)별로 쌓인 양 — 틀의 글자 수에 비례해 지어낸다
  http.get(`${BASE}/logs/volume`, ({ request }) => {
    const bytes = new Map<string, { labels: Record<string, string>; bytes: number }>();
    for (const row of oneOfEach().filter(logMatcher(query(request).get("query") ?? "", null))) {
      const { cluster, namespace, unit: unitName } = row.labels;
      const labels: Record<string, string> = namespace ? { cluster, namespace } : { cluster, unit: unitName };
      const entry = bytes.get(JSON.stringify(labels)) ?? { labels, bytes: 0 };
      entry.bytes += row.message.length * 148_000;
      bytes.set(JSON.stringify(labels), entry);
    }
    const volume: LogVolumeRow[] = Array.from(bytes.values())
      .sort((a, b) => b.bytes - a.bytes)
      .map((v) => ({ labels: v.labels, volume: String(v.bytes) }));
    return json<{ volume: LogVolumeRow[] }>({ volume });
  }),

  // 내보내기 — 검색과 같은 줄을 CSV 또는 JSON 파일로
  http.get(`${BASE}/logs/export`, ({ request }) => {
    const q = query(request);
    const rows = searchLogs(q).slice(0, Number(q.get("limit")) || 1000);
    if (q.get("format") === "json") {
      return json(rows, { headers: { "Content-Disposition": 'attachment; filename="logs.json"' } });
    }
    const lines = rows.map((r) =>
      [r.timestamp, r.log_level, ...CSV_LABELS.map((k) => r.labels[k] ?? ""), r.message].map(csvCell).join(","),
    );
    return new HttpResponse(["timestamp,log_level," + CSV_LABELS.join(",") + ",message", ...lines].join("\n"), {
      headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="logs.csv"' },
    });
  }),

  // 실시간 — 화면은 EventSource 로 "log" 이벤트(data = 로그 한 줄의 JSON)를 받는다
  http.get(`${BASE}/logs/stream`, ({ request }) => {
    const q = query(request);
    const match = logMatcher(q.get("query") ?? "", q.get("log_level"));
    const matching = oneOfEach().flatMap((row, n) => (match(row) ? [n] : []));
    const headers = { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" };
    if (canStream()) return new HttpResponse(liveLogStream(matching), { headers });
    // 스트림을 넘기지 못하는 브라우저 — 맞는 줄을 한 번에 보내고 끝낸다
    return new HttpResponse(matching.map((n) => sseEvent(logLine(n, Date.now()))).join(""), { headers });
  }),
];
