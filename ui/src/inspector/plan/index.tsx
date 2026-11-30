import type { Inspector } from "../../ipc";
import { rowOfTerminal, useStore } from "../../state/store";
import { ChainBlock, chainParts } from "./chain";
import { PlanSection } from "./plan";
import "./plan.css";

/** The goal or loop chip of the Plan header; one chip at a time. */
function chipText(inspector: Inspector): string | null {
  if (inspector.goal !== null) return "Goal: " + inspector.goal;
  if (inspector.loopEvery !== null) return "Loop every " + inspector.loopEvery;
  return null;
}

/** Chain and Plan blocks, the goal or loop chip, at the top of the Progress pane. */
export function PlanBlock() {
  const s = useStore((state) => state);
  const row = s.selected === null ? undefined : rowOfTerminal(s.selected, s);
  if (row === undefined) return null;
  const inspector: Inspector | undefined = s.inspectors[row.claudeSessionId];
  const chain = row.chain;
  const chip = inspector === undefined ? null : chipText(inspector);
  const hasPlan = inspector !== undefined && (inspector.plan !== null || chip !== null);
  if (chain === null && !hasPlan) return null;
  return (
    <>
      {chain !== null && <ChainBlock chain={chain} parts={chainParts(s.sessions, chain)} current={row} />}
      {inspector !== undefined && hasPlan && <PlanSection plan={inspector.plan} chip={chip} />}
    </>
  );
}
