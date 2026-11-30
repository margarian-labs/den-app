import { setLook } from "../state/actions";

/** The Progress | Agents | BTW switch; the Agents item carries the running agent count when there is one. */
export function Tabs({ tab, agents }: { tab: string; agents: number }) {
  const item = (name: string, label: string) => (
    <span
      class={"v17b-seg-item" + (tab === name ? " v17b-seg-on" : "")}
      data-tab={label}
      title={name === "agents" ? (agents > 0 ? `${agents} agent${agents === 1 ? "" : "s"} running now` : "No agents running") : undefined}
      onClick={() => setLook({ rightTab: name })}
    >
      {label}
      {name === "agents" && agents > 0 && <span class="v17ag-count">{agents}</span>}
    </span>
  );
  return (
    <div class="v17b-seg v17i-seg">
      {item("progress", "Progress")}
      {item("agents", "Agents")}
      {item("btw", "BTW")}
    </div>
  );
}
