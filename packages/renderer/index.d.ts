export function renderMessage(
  text: string,
  options?: {
    diagrams?: boolean;
    lang?: string;
    mediaControl?: (path: string) => HTMLElement;
  },
): HTMLDivElement;
export const styles: string;
export function commandOutcome(
  requestId: string,
  receipt: unknown,
): "accepted" | "failed" | "unconfirmed";
