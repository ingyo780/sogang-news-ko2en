import type { MouseEvent } from "react";

// 박스 안의 버튼·링크·입력칸을 누른 클릭인지 (박스 전체 클릭 동작에서 제외할 때 사용)
export function fromControl(event: MouseEvent) {
  return !!(event.target as HTMLElement).closest(
    "button, a, input, select, textarea, label, summary",
  );
}
