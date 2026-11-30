import { useEffect, useRef, useState } from "preact/hooks";
import { jobOutput } from "../ipc";
import { setState, useStore } from "../state/store";
import { findTarget } from "./target";

/** A job's output: fetch on open, again every 2 s while it runs; null until the first answer. */
export function useJobOutput(id: number | null, running: boolean): string | null {
  const [output, setOutput] = useState<string | null>(null);
  useEffect(() => {
    setOutput(null);
    if (id === null) return;
    let gone = false;
    const load = (): void => {
      void jobOutput(id)
        .then((text) => {
          if (!gone) setOutput(text);
        })
        .catch(() => undefined);
    };
    load();
    const timer = running ? setInterval(load, 2000) : null;
    return () => {
      gone = true;
      if (timer !== null) clearInterval(timer);
    };
  }, [id, running]);
  return output;
}

/** A test hook: `?agentpopup=<agentId|job:n>` opens that pop-up once, after its inspector arrives. */
export function useAgentPopupQuery(name: string | null): void {
  const key = useStore((s) => {
    if (name === null || s.overlay?.kind === "agent") return null;
    return Object.keys(s.inspectors).find((id) => findTarget(s.inspectors[id], name) !== null) ?? null;
  });
  const opened = useRef(false);
  useEffect(() => {
    if (name === null || key === null || opened.current) return;
    opened.current = true;
    setState({ overlay: { kind: "agent", claudeSessionId: key, agentId: name, y: 140 } });
  }, [name, key]);
}
