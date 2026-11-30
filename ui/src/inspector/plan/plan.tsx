import { useEffect, useState } from "preact/hooks";
import type { Plan, PlanStep } from "../../ipc";
import { Chevron } from "./icons";
import { duration, running } from "./time";

/** The live timer only while a step runs; otherwise one snapshot is enough. */
function useLiveNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [active]);
  return now;
}

/** A done step's length, a running one's live timer, "-" for pending. */
function stepTime(step: PlanStep, now: number): string {
  if (step.status === "completed" && step.started !== null && step.ended !== null) return duration(step.ended - step.started);
  if (step.status === "in_progress" && step.started !== null) return running(now - step.started);
  return "-";
}

/** One plan step: the mockup's mark, the text and its time. */
function StepRow({ step, now }: { step: PlanStep; now: number }) {
  const done = step.status === "completed";
  const current = step.status === "in_progress";
  const live = current && step.started !== null;
  const tm = stepTime(step, now);
  const cls = done ? "v17s-sr v17s-sr-done" : current ? "v17s-sr v17s-sr-need v17i-cur" : "v17s-sr v17s-sr-sleep";
  const dot = done ? "v17d-st-done" : current ? "v17d-st-need" : "v17d-st-sleep";
  const word = done ? "done in " + tm : current ? "current step" : "not started";
  return (
    <div class={cls} title={step.text + " - " + word}>
      <span class={"v17d-dot " + dot} />
      <div class="v17s-sr-m">
        <div class="v17s-l1">
          <span class="v17s-nm">{step.text}</span>
          <span class={"v17s-tm" + (live ? " v17i-live" : "")}>{tm}</span>
        </div>
      </div>
    </div>
  );
}

/** The Plan section: header with the done count and the goal or loop chip, the bar, the steps. */
export function PlanSection({ plan, chip }: { plan: Plan | null; chip: string | null }) {
  const [folded, setFolded] = useState(false);
  const steps = plan?.steps ?? [];
  const done = steps.filter((step) => step.status === "completed").length;
  const tot = steps.length;
  const live = steps.some((step) => step.status === "in_progress" && step.started !== null && step.ended === null);
  const now = useLiveNow(live);
  const count = done + " of " + tot + " steps done";
  const pct = tot === 0 ? 0 : Math.round((done * 100) / tot);
  return (
    <section class={"v17s-ws den-plan-plan" + (folded ? " v17s-folded" : "")}>
      <div class="v17s-whd" title={plan === null ? "Plan" : "Plan - " + count} onClick={() => setFolded(!folded)}>
        <Chevron />
        <span class="v17s-wn">Plan</span>
        {chip !== null && (
          <span class="v17i-tag v17in-ell den-plan-gchip" title={chip}>
            {chip}
          </span>
        )}
        {plan !== null && (
          <span class="v17s-cnt">
            {done}/{tot}
          </span>
        )}
      </div>
      {plan !== null && plan.name !== null && (
        <div class="v17i-sub">
          <b>{plan.name}</b>
        </div>
      )}
      {plan !== null && (
        <div class="v17s-pb v17i-plan-pb" title={count}>
          <i style={{ width: pct + "%" }} />
        </div>
      )}
      {plan !== null && (
        <div class="v17s-rows">
          {steps.map((step) => (
            <StepRow key={step.id} step={step} now={now} />
          ))}
        </div>
      )}
    </section>
  );
}
