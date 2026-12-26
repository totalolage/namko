import type { ClientState } from "../core";

export function canWake(status: ClientState["status"]) {
  return status === "ready" || status === "error" || status === "waiting";
}

interface Page extends Pick<EventTarget, "addEventListener" | "removeEventListener"> {
  readonly visibilityState: string;
}

export function browserWake({
  window,
  page,
  wake,
}: {
  readonly window: Pick<EventTarget, "addEventListener" | "removeEventListener">;
  readonly page: Page;
  readonly wake: () => void;
}) {
  const visible = () => {
    if (page.visibilityState === "visible") wake();
  };
  window.addEventListener("online", wake);
  window.addEventListener("pageshow", wake);
  page.addEventListener("visibilitychange", visible);
  return () => {
    window.removeEventListener("online", wake);
    window.removeEventListener("pageshow", wake);
    page.removeEventListener("visibilitychange", visible);
  };
}

export function foregroundWake({
  initial,
  wake,
}: {
  readonly initial: string | null | undefined;
  readonly wake: () => void;
}) {
  let previous = initial;
  return (next: string) => {
    const resumed = previous === "background" || previous === "inactive";
    previous = next;
    if (resumed && next === "active") wake();
  };
}
