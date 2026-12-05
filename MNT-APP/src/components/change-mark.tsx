"use client";
import * as React from "react";

/**
 * ChangeMark — 화면 설계 검토 단계의 "변경표시" 컴포넌트를 포털에서 no-op 으로 대체한 것.
 * 검토 단계에서는 변경 요구사항 코드 배지/점선 테두리를 그렸지만, 운영 포털에서는
 * 주석을 그리지 않고 자식만 그대로 렌더한다.
 */
export function ChangeMark({
  children,
}: {
  ids?: string[];
  children?: React.ReactNode;
  className?: string;
  inline?: boolean;
}) {
  return <>{children}</>;
}
