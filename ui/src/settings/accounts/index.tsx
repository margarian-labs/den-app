import { useEffect, useState } from "preact/hooks";
import type { AccountInfo } from "../../ipc";
import { listAccounts, removeAccount, signAccount } from "../../ipc";
import { setState, useStore } from "../../state/store";
import { PaneHead } from "../kit";
import { AddAccount } from "./add";
import { SignOutAsk } from "./ask";
import { Btn } from "./bits";
import { AccountCard } from "./card";
import { dotColour, headDesc, useRemoteControl } from "./state";
import "./accounts.css";

const COLS = 120;
const ROWS = 30;

/** Settings > Accounts: the Claude logins Den can start sessions with. */
export function AccountsPane() {
  const accounts = useStore((s) => s.accounts);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ask, setAsk] = useState<string | null>(null);
  const rc = useRemoteControl(accounts);

  const check = (): void => {
    setChecking(true);
    listAccounts()
      .then((next) => {
        setState({ accounts: next });
        setError(null);
      })
      .catch((failure: unknown) => setError(String(failure)))
      .finally(() => setChecking(false));
  };

  // Opening the pane reads each account's sign-in status, which takes a few seconds.
  useEffect(check, []);

  const sign = (account: AccountInfo, signIn: boolean): void => {
    setError(null);
    signAccount(account.id, signIn, COLS, ROWS).catch((failure: unknown) => setError(String(failure)));
  };

  const onSign = (account: AccountInfo): void => {
    if (account.signedIn === false) sign(account, true);
    else setAsk(account.id);
  };

  const remove = (account: AccountInfo): void => {
    setError(null);
    removeAccount(account.id)
      .then((next) => setState({ accounts: next }))
      .catch((failure: unknown) => setError(String(failure)));
  };

  const asked = accounts.find((account) => account.id === ask) ?? null;

  return (
    <>
      <PaneHead title="Accounts" desc={headDesc(accounts.length)} />
      <div class="v17sc-accts">
        {accounts.map((account, index) => (
          <AccountCard
            key={account.id}
            account={account}
            colour={dotColour(account, index)}
            rc={rc.rows[account.id]}
            onSign={() => onSign(account)}
            onRemove={account.id === "default" ? null : () => remove(account)}
            onRc={(on) => rc.set(account.id, on)}
          />
        ))}
      </div>
      <AddAccount />
      <div class="v17st-note den-accounts-note">
        <span>Claude Code's own sign-in opens in a window of its own. When you have finished there, press</span>
        <Btn onClick={check} title="Reads each account's sign-in status again">
          {checking ? "Checking..." : "Check again"}
        </Btn>
      </div>
      {error !== null && <div class="v17st-note den-accounts-fail">{error}</div>}
      {asked !== null && (
        <SignOutAsk
          target={document.querySelector(".v17st-ov")}
          name={asked.name}
          error={error}
          onCancel={() => setAsk(null)}
          onConfirm={() => {
            setAsk(null);
            sign(asked, false);
          }}
        />
      )}
    </>
  );
}
