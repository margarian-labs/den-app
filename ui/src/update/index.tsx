import { useEffect, useState } from "preact/hooks";
import { checkUpdate, installUpdate } from "../ipc";
import type { UpdateInfo } from "../ipc";

type Phase = { kind: "ready" } | { kind: "installing" } | { kind: "failed"; error: string };

const CHECK_DELAY_MS = 10_000;

/** The quiet "a newer Den is ready" item at the right end of the status bar. */
export function UpdateItem() {
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: "ready" });

  useEffect(() => {
    const isFake = (window as unknown as { fake?: unknown }).fake !== undefined;
    const timer = setTimeout(() => {
      checkUpdate()
        .then((info) => setUpdate(info))
        .catch(() => undefined);
    }, isFake ? 0 : CHECK_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);

  if (!update) return null;

  const install = (): void => {
    setPhase({ kind: "installing" });
    installUpdate().catch((error: unknown) => setPhase({ kind: "failed", error: String(error) }));
  };

  if (phase.kind === "installing") {
    return <span class="v17c-dk">Updating...</span>;
  }
  if (phase.kind === "failed") {
    return (
      <span class="v17c-dk" title={phase.error} onClick={install}>
        Update failed
      </span>
    );
  }
  return (
    <span class="v17c-dk" title={`Install Den ${update.version} and restart`} onClick={install}>
      {`Den ${update.version} is ready`}
      <span class="v17b-link">Update</span>
    </span>
  );
}
