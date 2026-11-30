import { useEffect, useState } from "preact/hooks";
import type { TerminalId } from "../../ipc";

const looking = new Set<TerminalId>();
const listeners = new Set<() => void>();

export const setLooked = (id: TerminalId, on: boolean): void => {
  if (on === looking.has(id)) return;
  if (on) looking.add(id);
  else looking.delete(id);
  for (const listener of listeners) listener();
};

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** The Full state of one terminal, kept in step across the chip and its menu. */
export function useLooking(id: TerminalId | null): boolean {
  const [on, setOn] = useState(() => id !== null && looking.has(id));
  useEffect(() => {
    if (id === null) {
      setOn(false);
      return;
    }
    setOn(looking.has(id));
    return subscribe(() => setOn(looking.has(id)));
  }, [id]);
  return on;
}
