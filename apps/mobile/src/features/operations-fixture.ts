import type { Operation } from "../../../../packages/core/src/operations";
import { type Intent, type List, projectAt } from "./core";

/** An in-memory household journal that stamps intents the way the client does. */
export function household() {
  const operations: Operation[] = [];
  let clock = 0;
  const list = (): List => projectAt(clock)(operations);
  return {
    operations,
    advance(minutes: number) {
      clock += minutes * 60_000;
    },
    list,
    send(membership: string, intent: Intent) {
      clock += 1;
      const meta = { v: 1, id: `op-${clock}`, membership, trip: list().trip, at: clock } as const;
      const operation: Operation = { ...meta, ...intent };
      operations.push(operation);
      return operation;
    },
  };
}

/** Deterministic identities for tests. */
export function ids(prefix = "id") {
  let n = 0;
  return () => {
    n += 1;
    return `${prefix}-${n}`;
  };
}
