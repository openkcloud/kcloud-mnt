import { http, HttpResponse } from "msw";
import { acceleratorHandlers } from "./handlers/accelerators";
import { iaasHandlers } from "./handlers/iaas";
import { paasHandlers } from "./handlers/paas";
import { kubeflowHandlers } from "./handlers/kubeflow";
import { dashboardHandlers } from "./handlers/dashboard";
import { resourceMapHandlers } from "./handlers/resource-map";
import { infrastructureHandlers } from "./handlers/infrastructure";
import { ticketCoreOverlapHandlers, ticketHandlers, ticketIaasOverlapHandlers } from "./handlers/ticket";
import { DEMO } from "@/lib/demo";
import { demoFallbackHandlers, demoHandlers } from "./demo";

// 게이트웨이(배포) 빌드 = NEXT_PUBLIC_IAAS_API 가 "" → 실 MNT-IAAS 사용.
// 이때 /api/iaas 목 핸들러를 빼야 실연동 요청이 bypass 로 게이트웨이(진짜 백엔드)에 도달한다.
// (로컬 dev 는 IAAS_BASE 가 절대주소(localhost:8001)라 목과 경로가 안 겹쳐 그대로 둔다)
// 데모 실행(npm run demo)은 주소가 "" 여도 백엔드가 없다 → 기존 핸들러를 빼지 않고, 그 앞에 실 API 형태의 예시 응답(demoHandlers)을 둔다.
const useRealIaas = !DEMO && process.env.NEXT_PUBLIC_IAAS_API === "";
// /api/core 도 같은 이유 — 게이트웨이 빌드(NEXT_PUBLIC_CORE_API "")에서는 실연동과 겹치는 핸들러(조직·사용자 프로젝트)를 뺀다
const useRealCore = !DEMO && process.env.NEXT_PUBLIC_CORE_API === "";
// /api/paas 도 같은 이유 — 목 /api/paas/clusters·workloads 가 실 MNT-PAAS 경로와 겹친다
const useRealPaas = !DEMO && process.env.NEXT_PUBLIC_PAAS_API === "";

export const handlers = [
  ...(DEMO ? demoHandlers : []), // 같은 경로의 기존 핸들러보다 먼저 적용
  ...dashboardHandlers,
  ...acceleratorHandlers,
  ...(useRealIaas ? [] : iaasHandlers),
  ...(useRealPaas ? [] : paasHandlers),
  ...kubeflowHandlers,
  ...resourceMapHandlers,
  ...infrastructureHandlers,
  ...ticketHandlers,
  ...(useRealCore ? [] : ticketCoreOverlapHandlers),
  ...(useRealIaas ? [] : ticketIaasOverlapHandlers),
  // catch-all for /api/*
  http.get("/api/health", () => HttpResponse.json({ status: "ok", env: "mock" })),
  ...(DEMO ? demoFallbackHandlers : []), // 예시 응답이 없는 백엔드 요청
];
