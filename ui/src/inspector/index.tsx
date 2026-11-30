import { useEffect } from "preact/hooks";
import { getInspector } from "../ipc";
import type { Inspector as InspectorData } from "../ipc";
import { rowOfTerminal, setState, useStore } from "../state/store";
import { ActivityBlock } from "./activity";
import { AgentsTab } from "./agents";
import { BtwTab } from "./btw";
import { Edge } from "./edge";
import "./inspector.css";
import { PlanBlock } from "./plan";
import { InspectorRail } from "./rail";
import { useInspectorResize } from "./resize";
import { Tabs } from "./tabs";

const DEFAULT_WIDTH = 350;

/** Agents that count for the tab badge: running, and never background shell tasks. */
export function agentsRunning(inspector: InspectorData | undefined): number {
  if (!inspector) return 0;
  return inspector.agents.filter((agent) => agent.state === "running" && agent.kind !== "shell").length;
}

export function tabOf(value: string | undefined): string {
  return value === "agents" || value === "btw" ? value : "progress";
}

/** The right sidebar: Progress, Agents and BTW tabs, width drag, fold. `flyout` draws it floated next to the folded rail. */
export function Inspector({ flyout = false }: { flyout?: boolean }) {
  const s = useStore((state) => state);
  const { width: live, begin } = useInspectorResize();
  const row = s.selected === null ? undefined : rowOfTerminal(s.selected, s);
  const id = row?.claudeSessionId ?? null;

  useEffect(() => {
    if (id === null) return;
    let cancelled = false;
    void getInspector(id)
      .then((inspector) => {
        if (!cancelled && inspector) setState((state) => ({ inspectors: { ...state.inspectors, [id]: inspector } }));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [id]);

  if (row === undefined || !id) return null;
  if (s.look.rightFolded === true && !flyout) return <InspectorRail />;

  const tab = tabOf(s.look.rightTab);
  const inspector = s.inspectors[id];
  const width = live ?? s.look.rightWidth ?? DEFAULT_WIDTH;

  return (
    <aside class={"v17-insp den-insp" + (flyout ? " den-inspector-flyout" : "")} style={{ "--v17-rw": width + "px" }}>
      <Tabs tab={tab} agents={agentsRunning(inspector)} />
      <div class="v17s-wwrap" data-pane={tab}>
        <div class="v17s-wscroll">
          {tab === "agents" ? (
            <AgentsTab />
          ) : tab === "btw" ? (
            <BtwTab />
          ) : (
            <>
              <PlanBlock />
              <ActivityBlock />
            </>
          )}
        </div>
      </div>
      <Edge width={width} begin={begin} />
    </aside>
  );
}
