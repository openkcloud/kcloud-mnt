"use client";
import { DEMO, demoRole, setDemoRole, type DemoRole } from "@/lib/demo";
import { cn } from "@/lib/utils";

const ROLES: { role: DemoRole; label: string }[] = [
  { role: "admin", label: "관리자 화면" },
  { role: "user", label: "사용자 화면" },
];

/** 데모 실행(npm run demo) 표시 띠 — 보이는 값이 예시 데이터임을 알리고 역할(관리자·사용자)을 바꾼다.
 *  데모가 아니면 아무것도 그리지 않는다. */
export function DemoBanner() {
  if (!DEMO) return null;
  const current = demoRole();
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-amber-200 bg-amber-50 px-6 py-1.5 text-xs text-amber-900">
      <span className="font-semibold">데모 실행</span>
      <span className="min-w-0 flex-1">
        로그인과 백엔드 없이 예시 데이터를 표시합니다. 생성·변경·삭제는 반영되지 않습니다.
      </span>
      <div className="flex items-center gap-1" role="group" aria-label="데모 역할">
        {ROLES.map(({ role, label }) => (
          <button
            key={role}
            type="button"
            aria-pressed={current === role}
            onClick={() => current !== role && setDemoRole(role)}
            className={cn(
              "rounded px-2 py-0.5 font-medium transition-colors",
              current === role ? "bg-amber-500 text-white" : "text-amber-800 hover:bg-amber-100",
            )}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}
