import { Note, PaneHead, Row } from "../../kit";
import { OpenButton, ruleFiles, scopeTitle } from "./parts";
import { RuleGroup } from "./rules";
import { useConfig } from "./useConfig";
import "./permissions.css";

const KINDS = ["allow", "ask", "deny"];

/** Settings > Permissions: Claude Code's rules, read-only. */
export function PermissionsPane() {
  const { config, error } = useConfig();
  return (
    <>
      <PaneHead title="Permissions" desc="What Claude may do without asking." />
      <Note>Read-only in Den for now. Open the file to change a rule.</Note>
      {error !== null && <div class="v17st-note den-permissions-error">{error}</div>}
      {config !== null && (
        <>
          {ruleFiles(config).map((file) => (
            <Row key={file.scope} label={scopeTitle(file.scope) + " settings"} desc={file.path}>
              <OpenButton path={file.path} />
            </Row>
          ))}
          {KINDS.map((kind) => (
            <RuleGroup key={kind} kind={kind} rules={config.permissions.filter((rule) => rule.kind === kind)} />
          ))}
        </>
      )}
    </>
  );
}
