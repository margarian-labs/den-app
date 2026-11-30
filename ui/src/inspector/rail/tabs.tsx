import type { ComponentChildren } from "preact";
import type { Plan } from "../../ipc";
import { AgentsIcon, BtwIcon, ProgressIcon } from "./icons";

/** The plan's done share for the ring: completed steps over all steps, 0 without a plan. */
export function progressPercent(plan: Plan | null): number {
  if (!plan || plan.steps.length === 0) return 0;
  const done = plan.steps.filter((step) => step.status === "completed").length;
  return Math.round((done / plan.steps.length) * 100);
}

/** "Progress - plan step N of M" while a step runs; plain "Progress" otherwise. */
export function progressTitle(plan: Plan | null): string {
  if (!plan) return "Progress";
  const at = plan.steps.findIndex((step) => step.status === "in_progress");
  return at >= 0 ? `Progress - plan step ${at + 1} of ${plan.steps.length}` : "Progress";
}

export function agentsTitle(running: number): string {
  return running > 0 ? `Agents - ${running} running` : "Agents";
}

/** One rail tab: icon block, label, and the selected look while its flyout is open. */
export function RailTab({
  name,
  label,
  title,
  selected,
  onPick,
  children,
}: {
  name: string;
  label: string;
  title: string;
  selected: boolean;
  onPick: (name: string) => void;
  children: ComponentChildren;
}) {
  return (
    <button
      type="button"
      class={"v17rz-tab" + (selected ? " v17rz-sel" : "")}
      data-rz={label}
      title={title}
      onClick={() => onPick(name)}
    >
      {children}
      <span class="v17rz-tl">{label}</span>
    </button>
  );
}

export function ProgressIconBlock({ plan }: { plan: Plan | null }) {
  return (
    <span class="v17rz-ring" style={{ "--p": String(progressPercent(plan)) }}>
      <ProgressIcon />
    </span>
  );
}

export function AgentsIconBlock({ running }: { running: number }) {
  return (
    <span class="v17rz-tic">
      <AgentsIcon />
      {running > 0 ? <span class="v17rz-bd v17rz-bd-work">{running}</span> : null}
    </span>
  );
}

export function BtwIconBlock() {
  return (
    <span class="v17rz-tic">
      <BtwIcon />
    </span>
  );
}
