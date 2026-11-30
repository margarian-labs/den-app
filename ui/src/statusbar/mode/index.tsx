import { useState } from "preact/hooks";
import type { TargetedMouseEvent } from "preact";
import type { SessionInfo } from "../../ipc";
import { setState } from "../../state/store";
import { ModeMenu } from "./menu";
import { chipOf } from "./modes";
import "./mode.css";

const ZOOM = 1.15;

/** The permission mode chip; a click opens its menu above it. */
export function ModeChip({ row }: { row: SessionInfo }) {
  const [error, setError] = useState<string | null>(null);
  const chip = chipOf(row.status?.permissionMode ?? null);
  if (!chip) return null;

  const open = (event: TargetedMouseEvent<HTMLElement>): void => {
    const rect = event.currentTarget.getBoundingClientRect();
    setState({ overlay: { kind: "statusMenu", menu: "mode", x: rect.left / ZOOM, y: rect.top / ZOOM } });
  };

  return (
    <>
      <span class={"v17-bypass den-mode-chip" + (chip.cls === "" ? "" : " " + chip.cls)} title={error ?? undefined} onClick={open}>
        {chip.name}
      </span>
      <ModeMenu row={row} onError={setError} />
    </>
  );
}
