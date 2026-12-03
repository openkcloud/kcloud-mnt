#!/usr/bin/env node
/* 데모 실행 — 로그인(Keycloak)과 백엔드 없이 예시 데이터로 포털 화면을 연다.
 *   npm run demo        → 개발 서버 (http://localhost:3000)
 *   npm run build:demo  → 정적 결과물 out/ (아무 정적 서버로 열 수 있다. 예: python3 -m http.server 3000 -d out)
 * 환경변수를 여기서 넣으므로 운영체제(macOS·Linux·Windows)와 셸에 상관없이 같은 명령으로 실행된다.
 * 켜지는 동작은 src/lib/demo.ts 참고. */
import { spawn } from "node:child_process";
import { createRequire } from "node:module";

const mode = process.argv[2] === "build" ? "build" : "dev";
const next = createRequire(import.meta.url).resolve("next/dist/bin/next");

const env = {
  ...process.env,
  NEXT_PUBLIC_DEMO_MODE: "true",
  NEXT_PUBLIC_MSW_ENABLED: "true",
  // 백엔드 주소는 same-origin("") — 요청이 브라우저 밖으로 나가기 전에 목업 서비스워커(MSW)가 예시 응답을 준다
  NEXT_PUBLIC_CORE_API: "",
  NEXT_PUBLIC_IAAS_API: "",
  NEXT_PUBLIC_PAAS_API: "",
  NEXT_PUBLIC_OBS_API: "",
  NEXT_PUBLIC_AINB_API: "",
  NEXT_PUBLIC_KEYCLOAK_URL: "",
};

const child = spawn(process.execPath, [next, mode, "--webpack", ...process.argv.slice(3)], { stdio: "inherit", env });
child.on("exit", (code, signal) => process.exit(signal ? 1 : (code ?? 0)));
