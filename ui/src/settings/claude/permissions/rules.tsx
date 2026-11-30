import type { ClaudeConfig } from "../../../ipc";
import { scopeTitle } from "./parts";

type Rule = ClaudeConfig["permissions"][number];

const MARKS: Record<string, string> = { allow: "var(--ok)", ask: "var(--warn)", deny: "var(--err)" };
const TITLES: Record<string, string> = { allow: "Allow", ask: "Ask", deny: "Deny" };

/** One kind's rules: the mockup's dot heading, then its rules box. Empty kinds draw nothing. */
export function RuleGroup({ kind, rules }: { kind: string; rules: Rule[] }) {
  if (rules.length === 0) return null;
  return (
    <>
      <div class="v17st-sub v17sc-blk">
        <span class="v17sc-bdot" style={{ background: MARKS[kind] }} />
        {TITLES[kind]}
      </div>
      <div class="v17sc-rules">
        {rules.map((rule, index) => (
          <div key={index} class="v17sc-rule">
            <span>{rule.rule}</span>
            <span class="v17sc-chip den-permissions-scope">{scopeTitle(rule.scope)}</span>
          </div>
        ))}
      </div>
    </>
  );
}
