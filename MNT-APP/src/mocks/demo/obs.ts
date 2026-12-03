/* 데모 실행의 MNT-OBS(/api/obs) 예시 응답 — 인프라 모니터링과 알람. 로그는 obs-logs.ts 에 있다.
 * 서비스 클러스터·노드·가속기는 shared.ts 의 DEMO_CLUSTERS 를 그대로 쓰고, 관리 클러스터(mgmt)의 물리 서버만 여기서 지어낸다.
 * 값은 시각의 함수(wave)로 만든다. 그래서 같은 시각이면 개요·표·그래프가 같은 값을 보이고, 주기 새로고침 때마다 조금씩 움직인다.
 * 응답 모양은 lib/obs-api.ts 의 타입과 MNT-OBS/app/routers/monitoring.py 를 따른다. */
import { http, HttpResponse, delay, type HttpHandler, type JsonBodyType } from "msw";
import type {
  AcceleratorSummary, AlertActive, AlertChannel, AlertMetric, AlertPolicy, AlertTarget, ClusterResources, ClusterRow,
  KpiTimeseries, MonitoringOverview, NodeAccelerator, NodeRow, PolicyCondition, PowerBreakdown, PowerBreakdownItem,
  PowerTimeseries, SloService, SparkPoint, TopHost, UtilHeatmap, VendorMetrics,
} from "@/lib/obs-api";
import { ACCEL, DEMO_CLUSTERS, daysAgo, minutesAgo, notFound, type AccelKey } from "./shared";
import { obsLogDemoHandlers } from "./obs-logs";

const BASE = "/api/obs/monitoring";
const MIN = 60_000;
const HOUR = 60 * MIN;
const MGMT = "mgmt"; // 화면이 기본으로 묻는 관리 클러스터 이름
const [GPU, NPU] = DEMO_CLUSTERS;

const json = <T>(body: T) => HttpResponse.json(body as JsonBodyType);
const query = (request: Request) => new URL(request.url).searchParams;
const round = (v: number, digits = 1) => +v.toFixed(digits);
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const avg = (xs: number[]) => (xs.length ? sum(xs) / xs.length : 0);

/** 시각 t 에 -1~1 사이로 움직이는 값 — 하루 주기(한국 시각 오후에 높다)에 잔물결을 얹는다. seed 로 대상마다 모양을 조금 달리한다. */
const wave = (t: number, seed: number) =>
  Math.sin((t / (24 * HOUR)) * 2 * Math.PI + seed * 0.2) * 0.6 + Math.sin(t / (17 * MIN) + seed * 2.1) * 0.4;

// ── 시각 축 ───────────────────────────────────────────────────────
const UNIT_MS: Record<string, number> = { s: 1000, m: MIN, h: HOUR, d: 24 * HOUR, w: 7 * 24 * HOUR };
/** "15m"·"1h"·"7d" → ms */
function toMs(value: string | null, fallback: number) {
  const m = /^(\d+)([smhdw])$/.exec(value ?? "");
  return m && Number(m[1]) > 0 ? Number(m[1]) * UNIT_MS[m[2]] : fallback;
}
/** period·step 쿼리에 맞춘 시각 목록 — 지금까지, 간격 경계에 맞춘다. 기본 24h·1h, 점은 2~500개. */
function timeline(q: URLSearchParams): number[] {
  const period = toMs(q.get("period"), 24 * HOUR);
  const step = Math.max(toMs(q.get("step"), HOUR), period / 500);
  const count = Math.max(2, Math.round(period / step));
  const end = Math.floor(Date.now() / step) * step;
  return Array.from({ length: count }, (_, i) => end - (count - 1 - i) * step);
}
const hhmm = (t: number) => new Date(t).toTimeString().slice(0, 5);

// ── 가속기 카드 ───────────────────────────────────────────────────
// 모델별 평소 값 — 사용률(%)·최대 전력(W)·온도(℃)·메모리 점유 비율·전력 모드
const PROFILE: Record<AccelKey, { util: number; maxW: number; temp: number; mem: number; state: string | null }> = {
  l40s: { util: 68, maxW: 350, temp: 63, mem: 0.62, state: "P0" },
  a100: { util: 82, maxW: 300, temp: 70, mem: 0.55, state: "P0" },
  rngd: { util: 48, maxW: 180, temp: 54, mem: 0.47, state: "performance" },
  atom: { util: 39, maxW: 65, temp: 47, mem: 0.46, state: null },
};

/** 카드 한 장. hot = 온도가 높아 쓰로틀·전력 캡이 걸린 카드(예시로 한 장) */
interface Card { acc_id: string; cluster: string; node: string; key: AccelKey; seed: number; hot: boolean }

/** 가속기가 달린 워커 노드 4대 */
const WORKERS = DEMO_CLUSTERS.flatMap((c) =>
  c.nodes.flatMap((n) => (n.accel ? [{ cluster: c.name, name: n.name, accel: n.accel, count: n.accelCount ?? 0 }] : [])),
);
const CARDS: Card[] = WORKERS.flatMap((n) =>
  Array.from({ length: n.count }, (_, i) => ({
    acc_id: `${ACCEL[n.accel].model}-${i}`,
    cluster: n.cluster,
    node: n.name,
    key: n.accel,
    hot: n.accel === "a100" && i === 1,
  })),
).map((card, i) => ({ ...card, seed: i + 1 }));
const HOT_CARD = CARDS.find((c) => c.hot)!;

/** Monitor v2 /clusters/{c}/nodes/{n}/accelerators 의 카드 한 장 */
interface AccelRecord extends NodeAccelerator {
  cluster: string; node: string; vendor: string; model: string;
  temperature_celsius: number; power_watts: number; utilization_percent: number;
  memory_used_bytes: number; memory_total_bytes: number; healthy: boolean;
  power_state: string | null; power_capped: boolean; power_limit_percent: number;
  throttled: boolean; throttle_reasons: string[];
}

/** 시각 t 의 카드 측정값 */
function measure(card: Card, t: number): AccelRecord {
  const p = PROFILE[card.key];
  const spec = ACCEL[card.key];
  const util = Math.min(99, Math.max(3, p.util + wave(t, card.seed) * 14));
  const total = spec.memoryGb * 1e9;
  return {
    acc_id: card.acc_id, cluster: card.cluster, node: card.node,
    vendor: spec.vendor.toLowerCase(), // nvidia | furiosa | rebellions
    model: spec.model,
    temperature_celsius: round(p.temp + (util - p.util) * 0.2 + (card.hot ? 16 : 0)),
    power_watts: round(p.maxW * (0.25 + (0.6 * util) / 100) * (card.hot ? 0.8 : 1)),
    utilization_percent: round(util),
    memory_used_bytes: Math.round(total * (p.mem + 0.04 * wave(t, card.seed + 30))),
    memory_total_bytes: total,
    healthy: true,
    power_state: p.state, power_capped: card.hot, power_limit_percent: card.hot ? 80 : 100,
    throttled: card.hot, throttle_reasons: card.hot ? ["thermal"] : [],
  };
}

/** 클러스터 이름 또는 ID 로 서비스 클러스터를 찾는다 */
const svcCluster = (key: string) => DEMO_CLUSTERS.find((c) => c.name === key || c.id === key);
/** mgmt 는 하위 서비스 클러스터 전체, 그 밖에는 해당 클러스터의 카드 */
const cardsOf = (key: string) => (key === MGMT ? CARDS : CARDS.filter((c) => c.cluster === svcCluster(key)?.name));
const nodeUtil = (node: string, t: number) =>
  round(avg(CARDS.filter((c) => c.node === node).map((c) => measure(c, t).utilization_percent)));

// 벤더 → 화면 표기(백엔드 VENDOR_LABEL 과 같다)
const VENDOR_LABEL: Record<string, string> = {
  furiosa: "Furiosa RNGD (NPU)",
  rebellions: "Rebellions ATOM (NPU)",
  nvidia: "NVIDIA L40S (GPU)",
};

/** 벤더별 공통 6종 + 파생 2종 — 백엔드 accelerator_summary 와 같은 방법으로 카드를 묶는다 */
function summarize(cluster: string): AcceleratorSummary {
  const cards = cardsOf(cluster).map((c) => measure(c, Date.now()));
  const vendors: Record<string, VendorMetrics> = {};
  for (const vendor of Array.from(new Set(cards.map((c) => c.vendor)))) {
    const xs = cards.filter((c) => c.vendor === vendor);
    vendors[vendor] = {
      vendor,
      model: xs[0].model,
      label: VENDOR_LABEL[vendor] ?? vendor,
      count: xs.length,
      temperature_celsius: round(avg(xs.map((x) => x.temperature_celsius)), 2),
      power_watts: round(avg(xs.map((x) => x.power_watts)), 2),
      utilization_percent: round(avg(xs.map((x) => x.utilization_percent)), 2),
      memory_used_bytes: Math.round(avg(xs.map((x) => x.memory_used_bytes))),
      memory_total_bytes: xs[0].memory_total_bytes,
      healthy_count: xs.filter((x) => x.healthy).length,
      power_state: xs.find((x) => x.power_state)?.power_state ?? null,
      power_limit_percent: round(avg(xs.map((x) => x.power_limit_percent)), 2),
      capped_count: xs.filter((x) => x.power_capped).length,
      throttled_count: xs.filter((x) => x.throttled).length,
      throttle_reasons: Array.from(new Set(xs.flatMap((x) => x.throttle_reasons))).sort(),
    };
  }
  return {
    cluster,
    vendors,
    accelerator_count: cards.length,
    throttled_count: cards.filter((c) => c.throttled).length,
    source_clusters: Array.from(new Set(cards.map((c) => c.cluster))).sort(),
  };
}

// ── 관리 클러스터(mgmt)의 물리 서버 ────────────────────────────────
// 가속기 서버 4대에 서비스 클러스터의 워커 VM 이 하나씩 올라간다(vm). 서버 전력 = 본체(baseW) + 그 VM 의 카드 전력.
interface Host { name: string; role: string; baseW: number; cpuW: number; vm?: string }
const HOSTS: Host[] = [
  { name: "mgmt-ctrl-01", role: "control-plane", baseW: 214, cpuW: 62 },
  { name: "mgmt-ctrl-02", role: "control-plane", baseW: 208, cpuW: 58 },
  { name: "mgmt-ctrl-03", role: "control-plane", baseW: 221, cpuW: 65 },
  { name: "mgmt-gpu-01", role: "compute", baseW: 412, cpuW: 118, vm: WORKERS[0].name },
  { name: "mgmt-gpu-02", role: "compute", baseW: 428, cpuW: 124, vm: WORKERS[1].name },
  { name: "mgmt-npu-01", role: "compute", baseW: 334, cpuW: 104, vm: WORKERS[2].name },
  { name: "mgmt-npu-02", role: "compute", baseW: 327, cpuW: 99, vm: WORKERS[3].name },
  { name: "mgmt-stor-01", role: "storage", baseW: 283, cpuW: 51 },
  { name: "mgmt-stor-02", role: "storage", baseW: 276, cpuW: 48 },
  { name: "mgmt-stor-03", role: "storage", baseW: 291, cpuW: 54 },
];

const hostWatts = (h: Host, t: number) =>
  round(
    h.baseW * (1 + 0.05 * wave(t, h.baseW)) +
      sum(CARDS.filter((c) => c.node === h.vm).map((c) => measure(c, t).power_watts)),
  );

/** 시각 t 의 전체 합계 — 개요 KPI·스파크라인·전력 시계열이 같은 값을 쓴다 */
function totals(t: number) {
  const cards = CARDS.map((c) => measure(c, t));
  const accelerator = sum(cards.map((c) => c.power_watts));
  const util = sum(cards.map((c) => c.utilization_percent));
  return {
    server: round(sum(HOSTS.map((h) => hostWatts(h, t)))), // IPMI 실측에 해당
    cpu: round(sum(HOSTS.map((h) => h.cpuW * (1 + 0.12 * wave(t, h.cpuW))))),
    accelerator: round(accelerator),
    util: round(util / cards.length),
    efficiency: round(util / accelerator, 2), // 평균 사용률 ÷ 평균 전력(%/W)
  };
}
/** 저장소 사용률(%) — 하루에 0.6%p 씩 는다 */
const storageAt = (t: number) => round(41.7 - ((Date.now() - t) / (24 * HOUR)) * 0.6, 2);
/** 그 시각 구간의 쓰로틀링 횟수(0~2) */
const throttleAt = (t: number) => Math.max(0, Math.round(wave(t, 9) * 3 - 1));

// ── 알람 ──────────────────────────────────────────────────────────
const ALERT_METRICS: AlertMetric[] = [
  { key: "accelerator_temperature", kind: "resource", label: "가속기 온도", unit: "℃" },
  { key: "accelerator_utilization", kind: "resource", label: "가속기 사용률", unit: "%" },
  { key: "accelerator_power", kind: "resource", label: "가속기 전력", unit: "W" },
  { key: "accelerator_memory_usage", kind: "resource", label: "가속기 메모리 사용률", unit: "%" },
  { key: "error_log_count", kind: "log", label: "오류 로그 건수", unit: "건" },
  { key: "xid_event_count", kind: "log", label: "XID 이벤트 건수", unit: "건" },
  { key: "ttft_p95", kind: "slo", label: "첫 토큰 지연(TTFT) p95", unit: "s" },
  { key: "request_error_rate", kind: "slo", label: "요청 오류율", unit: "%" },
];

// 수신 주소는 모두 자리 표시 값. Slack 은 webhook 종류에 format=slack 으로 등록된다(alerts/page.tsx channelKind).
const CHANNELS: AlertChannel[] = [
  { id: "ch-ops-mail", name: "운영팀 메일", type: "email", config: { to: ["ops@example.com", "oncall@example.com"] }, notify_resolved: true, enabled: true, created_at: daysAgo(48) },
  { id: "ch-ops-slack", name: "운영 Slack", type: "webhook", config: { format: "slack", webhook_url: "https://hooks.example.com/services/ops-alerts" }, notify_resolved: true, enabled: true, created_at: daysAgo(48) },
  { id: "ch-itsm-webhook", name: "장애 접수 웹훅", type: "webhook", config: { url: "https://hooks.example.com/itsm/incidents" }, notify_resolved: false, enabled: false, created_at: daysAgo(21) },
];
const CHANNEL_ID: Record<string, string> = { email: "ch-ops-mail", slack: "ch-ops-slack", webhook: "ch-itsm-webhook" };

interface PolicySeed {
  id: string; name: string; description: string; kind: string;
  cond: PolicyCondition; selector: string; duration: string; severity: string; enabled: boolean;
  /** 알림을 보낼 채널 종류(email·slack·webhook) */
  notify: string[];
  /** 지금 수집값 — 「미리 평가」와 활성 알람이 같은 값을 쓴다 */
  current: () => number;
}
const POLICY_SEEDS: PolicySeed[] = [
  {
    id: "pol-accel-temp", name: "가속기 과열", description: "카드 온도가 80℃ 이상으로 5분 지속", kind: "resource",
    cond: { metric: "accelerator_temperature", op: ">=", threshold: 80 }, selector: "", duration: "5m", severity: "critical",
    notify: ["email", "slack"], enabled: true, current: () => measure(HOT_CARD, Date.now()).temperature_celsius,
  },
  {
    id: "pol-accel-util", name: "GPU 과부하", description: "GPU 클러스터 카드 사용률 95% 이상으로 10분 지속", kind: "resource",
    cond: { metric: "accelerator_utilization", op: ">=", threshold: 95 }, selector: `cluster=${GPU.name}`, duration: "10m", severity: "warning",
    notify: ["slack"], enabled: false, current: () => Math.max(...cardsOf(GPU.name).map((c) => measure(c, Date.now()).utilization_percent)),
  },
  {
    id: "pol-error-logs", name: "오류 로그 급증", description: "5분 동안 오류 로그 5건 이상", kind: "log",
    cond: { metric: "error_log_count", op: ">=", threshold: 5, window_min: 5 }, selector: `cluster=${GPU.name}`, duration: "0m", severity: "warning",
    notify: ["email"], enabled: true, current: () => 7,
  },
  {
    id: "pol-ttft", name: "LLM 첫 토큰 지연", description: "TTFT p95 가 1.5초 이상으로 5분 지속", kind: "slo",
    cond: { metric: "ttft_p95", op: ">=", threshold: 1.5, window_min: 10 }, selector: `cluster=${GPU.name},model=ko-chat-8b`, duration: "5m", severity: "info",
    notify: [], enabled: true, current: () => 1.82,
  },
];

/** "cluster=a,model=b" → {cluster: "a", model: "b"} */
const selectorTarget = (selector: string): AlertTarget =>
  Object.fromEntries(selector.split(",").filter(Boolean).map((pair) => pair.split("=")));

const POLICIES: AlertPolicy[] = POLICY_SEEDS.map((s, i) => ({
  id: s.id, name: s.name, description: s.description, kind: s.kind,
  conditions: [s.cond],
  // 최상위 조건 값은 레거시 필드 — 수정 창만 읽는다
  metric: s.cond.metric, op: s.cond.op, threshold: s.cond.threshold ?? 0,
  window_min: s.cond.window_min ?? 0, for_min: parseInt(s.duration, 10),
  severity: s.severity,
  target: selectorTarget(s.selector),
  selector: s.selector,
  duration: s.duration,
  channel_ids: s.notify.map((type) => CHANNEL_ID[type]),
  channels: Object.fromEntries(s.notify.map((type) => [type, [CHANNEL_ID[type]]])), // 화면은 키(채널 종류)만 읽는다
  enabled: s.enabled,
  created_at: daysAgo(40 - i * 6),
  updated_at: daysAgo(9 - i * 2),
}));

const COMPARE: Record<string, (a: number, b: number) => boolean> = {
  ">": (a, b) => a > b, ">=": (a, b) => a >= b, "<": (a, b) => a < b, "<=": (a, b) => a <= b, "==": (a, b) => a === b,
};

/** 지금 울리고 있는 알람 3건 — 심각·경고·정보 하나씩 */
function activeAlerts(): AlertActive[] {
  const alert = (
    policyId: string, fingerprint: string, startedMin: number, target: AlertTarget,
    message: (value: number) => string, ackedMin?: number,
  ): AlertActive => {
    const seed = POLICY_SEEDS.find((s) => s.id === policyId)!;
    const value = seed.current();
    const started = minutesAgo(startedMin);
    return {
      fingerprint, policy_id: policyId, state: "firing", severity: seed.severity, target, value,
      message: message(value),
      started_at: started,
      fired_at: minutesAgo(Math.max(startedMin - parseInt(seed.duration, 10), 0)),
      resolved_at: null,
      last_notified_at: seed.notify.length ? minutesAgo(Math.min(startedMin, 6)) : null,
      acked_at: ackedMin == null ? null : minutesAgo(ackedMin),
      duration_seconds: Math.round((Date.now() - Date.parse(started)) / 1000),
    };
  };
  return [
    alert("pol-accel-temp", "demo-accel-temp-a100-1", 42, { cluster: HOT_CARD.cluster, node: HOT_CARD.node, acc_id: HOT_CARD.acc_id },
      (v) => `가속기 온도 ${v}℃ (기준 80℃ 이상, 쓰로틀링 중)`),
    alert("pol-error-logs", "demo-error-logs-gpu", 13, { cluster: GPU.name },
      (v) => `오류 로그 5분 동안 ${v}건 (기준 5건 이상)`, 5),
    alert("pol-ttft", "demo-ttft-ko-chat", 187, { cluster: GPU.name, model: "ko-chat-8b" },
      (v) => `TTFT p95 ${v}s (기준 1.5s 이상)`),
  ];
}

// 클러스터별 LLM 모델(SLO 대상) — 알람 정책 생성 창의 「LLM 모델」 선택지
const SLO_MODELS: Record<string, string[]> = {
  [GPU.name]: ["ko-chat-8b", "ko-embed-large"],
  [NPU.name]: ["ko-chat-8b-npu"],
};

// ── 핸들러 ────────────────────────────────────────────────────────
export const obsDemoHandlers: HttpHandler[] = [
  // 상단 KPI 6종
  http.get(`${BASE}/overview`, ({ request }) => {
    const now = Date.now();
    const t = totals(now);
    return json<MonitoringOverview>({
      cluster: query(request).get("cluster") ?? MGMT,
      power_efficiency_pct_per_watt: t.efficiency,
      accelerator_utilization_percent: t.util,
      total_power_watts: t.server,
      nodes_ready: HOSTS.length,
      nodes_total: HOSTS.length,
      storage_usage_percent: storageAt(now),
      throttle_events: sum(timeline(new URLSearchParams()).map(throttleAt)), // 지난 24시간
      cards_throttled: CARDS.filter((c) => c.hot).length,
      cards_total: CARDS.length,
    });
  }),

  // KPI 스파크라인
  http.get(`${BASE}/kpi-timeseries`, ({ request }) => {
    const times = timeline(query(request));
    const all = times.map(totals);
    const points = (value: (t: number, i: number) => number): SparkPoint[] => times.map((t, i) => ({ i, v: value(t, i) }));
    return json<KpiTimeseries>({
      power_efficiency: points((_, i) => all[i].efficiency),
      storage: points(storageAt),
      accel_util: points((_, i) => all[i].util),
      server_power: points((_, i) => all[i].server),
      throttle: points(throttleAt),
    });
  }),

  http.get(`${BASE}/accelerator-summary`, ({ request }) => json(summarize(query(request).get("cluster") ?? MGMT))),

  // 호스트 맵(mgmt 물리 서버의 전력)과 알람 정책 생성 창의 노드 선택지(서비스 클러스터)
  http.get(`${BASE}/nodes`, ({ request }) => {
    const key = query(request).get("cluster") ?? MGMT;
    const now = Date.now();
    const nodes: NodeRow[] =
      key === MGMT
        ? HOSTS.map((h) => ({ nodename: h.name, role: h.role, up: true, power_watts: hostWatts(h, now), utilization_percent: null }))
        : (svcCluster(key)?.nodes ?? []).map((n) => ({
            nodename: n.name,
            role: n.role,
            up: true,
            power_watts: null, // 서비스 클러스터 노드(VM)는 IPMI 가 없다
            utilization_percent: n.accel ? nodeUtil(n.name, now) : null,
          }));
    return json({ nodes });
  }),

  // 정상 노드 추세
  http.get(`${BASE}/nodes/timeseries`, ({ request }) => {
    const q = query(request);
    const key = q.get("cluster") ?? MGMT;
    const ready = key === MGMT ? HOSTS.length : (svcCluster(key)?.nodes.length ?? 0);
    const series: SparkPoint[] = timeline(q).map((_, i) => ({ i, v: ready }));
    return json({ series });
  }),

  // 가속기 사용률 히트맵 — 워커 노드 × 시각. vendor 는 지표 계열 이름(gpu·furiosa·rebellions).
  http.get(`${BASE}/util-timeseries`, ({ request }) => {
    const times = timeline(query(request));
    return json<UtilHeatmap>({
      times: times.map(hhmm),
      hosts: WORKERS.map((n) => {
        const vendor = ACCEL[n.accel].vendor.toLowerCase();
        return { host: n.name, vendor: vendor === "nvidia" ? "gpu" : vendor, cells: times.map((t) => nodeUtil(n.name, t)) };
      }),
    });
  }),

  http.get(`${BASE}/top-hosts`, ({ request }) => {
    const limit = Number(query(request).get("limit")) || 5;
    const now = Date.now();
    const hosts: TopHost[] = WORKERS.map((n) => ({
      host: n.name,
      vendor: ACCEL[n.accel].vendor.toLowerCase(),
      card_count: n.count,
      utilization_pct: nodeUtil(n.name, now),
    }));
    return json({ hosts: hosts.sort((a, b) => b.utilization_pct - a.utilization_pct).slice(0, limit) });
  }),

  // 전력 분해 — dimension: vendor | cluster | node | accelerator
  http.get(`${BASE}/power/breakdown`, ({ request }) => {
    const dimension = query(request).get("dimension") ?? "vendor";
    const now = Date.now();
    const cards = CARDS.map((c) => measure(c, now));
    const accelBy = (key: (c: AccelRecord) => string): PowerBreakdownItem[] =>
      Array.from(new Set(cards.map(key))).map((k) => ({
        key: k,
        watts: round(sum(cards.filter((c) => key(c) === k).map((c) => c.power_watts))),
        layer: "accelerator",
      }));
    const items: PowerBreakdownItem[] =
      dimension === "cluster" ? [{ key: MGMT, watts: totals(now).server, layer: "server" }, ...accelBy((c) => c.cluster)]
      : dimension === "node" ? HOSTS.map((h) => ({ key: h.name, watts: hostWatts(h, now), layer: "server" }))
      : dimension === "accelerator" ? accelBy((c) => `${c.node}/${c.acc_id}`)
      : accelBy((c) => c.vendor);
    return json<PowerBreakdown>({ dimension, items: items.sort((a, b) => b.watts - a.watts) });
  }),

  // 전력 시계열 3계층 — server ⊃ cpu + accelerator + 기타
  http.get(`${BASE}/power/timeseries`, ({ request }) =>
    json<PowerTimeseries>({
      series: timeline(query(request)).map((t) => {
        const { server, cpu, accelerator } = totals(t);
        return { t: hhmm(t), server, cpu, accelerator };
      }),
    }),
  ),

  // 클러스터 자원 현황 — 관리 1 + 서비스 2. 서비스 클러스터는 서버 전력이 없다.
  http.get(`${BASE}/clusters`, () => {
    const now = Date.now();
    const service: ClusterRow[] = DEMO_CLUSTERS.map((c, i) => ({
      cluster: c.name, type: "service", parent_cluster: MGMT, status: "healthy",
      nodes_ready: c.nodes.length, nodes_total: c.nodes.length,
      cpu_percent: round(44 - i * 13 + 5 * wave(now, 50 + i)),
      memory_percent: round(58 - i * 17 + 3 * wave(now, 60 + i)),
      accelerator_total: cardsOf(c.name).length,
      accelerator_util_percent: round(avg(cardsOf(c.name).map((x) => measure(x, now).utilization_percent))),
      power_watts: null,
    }));
    const mgmt: ClusterRow = {
      cluster: MGMT, type: "management", parent_cluster: null, status: "healthy",
      nodes_ready: HOSTS.length, nodes_total: HOSTS.length,
      cpu_percent: round(34 + 4 * wave(now, 70)),
      memory_percent: round(52 + 2 * wave(now, 71)),
      accelerator_total: null, accelerator_util_percent: null, // 가속기는 서비스 클러스터 쪽에서 센다
      power_watts: totals(now).server,
    };
    return json<ClusterResources>({ clusters: [mgmt, ...service] });
  }),

  // 알람 정책 생성 창의 「가속기 카드」 선택지
  http.get(`${BASE}/clusters/:cluster/nodes/:node/accelerators`, ({ params }) => {
    const now = Date.now();
    const accelerators: AccelRecord[] = cardsOf(String(params.cluster))
      .filter((c) => c.node === params.node)
      .map((c) => measure(c, now));
    return json({ accelerators });
  }),

  // 실제 응답이 수 초 걸리는 조회 — 불러오는 표시가 보이게 조금 늦춘다
  http.get(`${BASE}/slo/services`, async ({ request }) => {
    const models = SLO_MODELS[svcCluster(query(request).get("cluster") ?? "")?.name ?? ""] ?? [];
    await delay(500);
    return json<{ items: SloService[]; warnings: string[] }>({
      items: models.map((model) => ({ model })),
      warnings: models.length ? [] : ["NO_DATA"],
    });
  }),

  // ── 알람 ──
  http.get(`${BASE}/alerts/active`, () => {
    const alerts = activeAlerts();
    return json<{ alerts: AlertActive[]; total: number }>({ alerts, total: alerts.length });
  }),
  http.get(`${BASE}/alerts/metrics`, () => json({ metrics: ALERT_METRICS })),
  http.get(`${BASE}/alerts/channels`, () => json({ channels: CHANNELS })),
  http.get(`${BASE}/alerts/policies`, () => json({ policies: POLICIES })),

  // 미리 평가 — 저장이 아니라 조회라서 예시 결과를 돌려준다(화면은 matched 로 충족 여부를 표시)
  http.post(`${BASE}/alerts/policies/:id/preview`, async ({ params }) => {
    const seed = POLICY_SEEDS.find((s) => s.id === params.id);
    if (!seed) return notFound("이 정책");
    const value = seed.current();
    const matched = COMPARE[seed.cond.op]?.(value, seed.cond.threshold ?? 0) ?? false;
    await delay(400);
    return json({
      policy_id: seed.id,
      evaluated_at: new Date().toISOString(),
      matched,
      conditions: [{ ...seed.cond, value, satisfied: matched }],
      selector: seed.selector,
      duration: seed.duration,
    });
  }),

  ...obsLogDemoHandlers,
];
