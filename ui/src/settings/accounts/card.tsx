import type { AccountInfo } from "../../ipc";
import { openPath } from "../../ipc";
import { Toggle } from "../kit";
import { Btn } from "./bits";
import type { RcRow } from "./state";
import { statusLine } from "./state";

/** One account card: name, plan, email and sign-in state, folder, Sign in/out, and Remote Control. */
export function AccountCard({
  account,
  colour,
  rc,
  onSign,
  onRemove,
  onRc,
}: {
  account: AccountInfo;
  colour: string;
  rc: RcRow | undefined;
  onSign: () => void;
  onRemove: (() => void) | null;
  onRc: (on: boolean) => void;
}) {
  const signedOut = account.signedIn === false;
  const dir = account.configDir;
  return (
    <div class="v17st-acct v17sc-acct">
      <div class="v17st-acct-h">
        <span class="v17st-dot" style={{ background: colour }} />
        <b>{account.name}</b>
        {account.plan !== null && <span class="v17sc-plan">{account.plan}</span>}
      </div>
      <div class="v17st-desc">{statusLine(account)}</div>
      <div class="v17sc-prow">
        {dir !== null && (
          <span class="v17st-path" title={dir}>
            {dir}
          </span>
        )}
        <div class="v17st-acct-a">
          {dir !== null && (
            <Btn onClick={() => void openPath(dir).catch(() => undefined)} title="Opens the folder in Explorer">
              Open folder
            </Btn>
          )}
          <Btn onClick={onSign} title={signedOut ? "Sign in through Claude Code" : "Sign out through Claude Code"}>
            {signedOut ? "Sign in" : "Sign out"}
          </Btn>
          {onRemove !== null && (
            <Btn onClick={onRemove} title="Forget this account; its files stay">
              Remove
            </Btn>
          )}
        </div>
      </div>
      <div class="v17sc-rc">
        <span class="v17st-lab">Remote Control at startup</span>
        <span class="v17sc-tag">this account only</span>
        <span class="v17sc-tag">sets remoteControlAtStartup in Claude Code</span>
        <span class="v17sc-grow" />
        <Toggle on={rc?.on ?? false} onChange={onRc} label={"Remote Control at startup for " + account.name} />
      </div>
      {rc?.error != null && <div class="den-accounts-err">{rc.error}</div>}
    </div>
  );
}
