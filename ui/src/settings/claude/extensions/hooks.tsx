import type { ClaudeConfig } from "../../../ipc";
import { SectionHead } from "./sections";
import { scopeTitle } from "./parts";

type Hook = ClaudeConfig["hooks"][number];

/** Hooks: event, matcher, command and scope, read-only, as the mockup lists them. */
export function HookRows({ hooks }: { hooks: Hook[] }) {
  if (hooks.length === 0) return null;
  return (
    <>
      <SectionHead title="Hooks" />
      {hooks.map((hook, index) => (
        <div key={index} class="v17st-row">
          <div class="v17st-rl">
            <div class="v17st-lab">
              {hook.event}
              <span class="v17sc-chips">
                {hook.matcher !== null && hook.matcher !== "" && <span class="v17sc-chip" title="Matcher">{hook.matcher}</span>}
                <span class="v17sc-chip">{scopeTitle(hook.scope)}</span>
              </span>
            </div>
            <div class="v17st-desc">
              <span class="v17sc-key" title={hook.command}>
                {hook.command}
              </span>
            </div>
          </div>
        </div>
      ))}
    </>
  );
}
