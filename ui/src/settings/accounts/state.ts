import { useEffect, useState } from "preact/hooks";
import type { AccountInfo } from "../../ipc";
import { readClaudeConfig, writeClaudeConfig } from "../../ipc";
import { useStore } from "../../state/store";

const DOTS = ["var(--work)", "#6A9BCC", "#AF87FF"];

/** The card dot's colour: the mockup's dot per known account name, else by position. */
export function dotColour(account: AccountInfo, index: number): string {
  if (account.name === "Work") return "var(--work)";
  if (account.name === "Personal") return "#6A9BCC";
  if (account.name === "Client") return "var(--merged)";
  return DOTS[index % DOTS.length];
}

/** "alex@example.com - signed in"; a null status (not read yet) shows the quiet "checking...". */
export function statusLine(account: AccountInfo): string {
  const state = account.signedIn === null ? "checking..." : account.signedIn ? "signed in" : "signed out";
  return account.email === null ? state : account.email + " \u00b7 " + state;
}

/** The pane head's line, as the mockup words it by account count. */
export function headDesc(count: number): string {
  if (count === 1) return "Your Claude login. Each session runs as one account.";
  const words: Record<number, string> = { 2: "two", 3: "three" };
  const n = words[count];
  return n === undefined
    ? "Your Claude logins. Each session runs as one of them."
    : "Your " + n + " Claude logins. Each session runs as one of them.";
}

/** One account's Remote Control row: the value read, and the last failure. */
export interface RcRow {
  on: boolean;
  error: string | null;
}

const readOne = async (id: string): Promise<boolean> => {
  const config = await readClaudeConfig(id, null);
  const entry = config.values.find((value) => value.key === "remoteControlAtStartup" && value.scope === "user");
  return entry !== undefined && entry.value === true;
};

/** Reads Claude Code's `remoteControlAtStartup` per account and writes it on a flip. */
export function useRemoteControl(accounts: AccountInfo[]): {
  rows: Record<string, RcRow>;
  set: (id: string, on: boolean) => void;
} {
  const rev = useStore((s) => s.claudeConfigRev);
  const [rows, setRows] = useState<Record<string, RcRow>>({});
  const ids = accounts.map((account) => account.id).join("\n");

  useEffect(() => {
    let live = true;
    for (const id of ids === "" ? [] : ids.split("\n")) {
      readOne(id)
        .then((on) => {
          if (live) setRows((old) => ({ ...old, [id]: { on, error: null } }));
        })
        .catch((failure: unknown) => {
          if (live) setRows((old) => ({ ...old, [id]: { on: false, error: String(failure) } }));
        });
    }
    return () => {
      live = false;
    };
  }, [ids, rev]);

  const set = (id: string, on: boolean): void => {
    const previous = rows[id]?.on ?? false;
    setRows((old) => ({ ...old, [id]: { on, error: null } }));
    writeClaudeConfig(id, null, { scope: "user", key: "remoteControlAtStartup", value: on })
      .then(() => readOne(id).then((value) => ({ value })))
      .then(({ value }) => setRows((old) => ({ ...old, [id]: { on: value, error: null } })))
      .catch((failure: unknown) => {
        setRows((old) => ({ ...old, [id]: { on: previous, error: String(failure) } }));
      });
  };

  return { rows, set };
}
