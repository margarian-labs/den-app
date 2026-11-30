import { useEffect, useState } from "preact/hooks";
import type { ClaudeConfig } from "../../../ipc";
import { readClaudeConfig } from "../../../ipc";
import { rowOfTerminal, useStore } from "../../../state/store";

export interface ConfigState {
  config: ClaudeConfig | null;
  error: string | null;
}

/** Claude Code's config for the selected session's folder; null until the first answer. */
export function useConfig(): ConfigState {
  const rev = useStore((s) => s.claudeConfigRev);
  const selected = useStore((s) => s.selected);
  const [config, setConfig] = useState<ClaudeConfig | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const cwd = selected === null ? null : (rowOfTerminal(selected)?.cwd ?? null);
    let dropped = false;
    void readClaudeConfig(null, cwd)
      .then((next) => {
        if (dropped) return;
        setConfig(next);
        setError(null);
      })
      .catch((reason: unknown) => {
        if (!dropped) setError(String(reason));
      });
    return () => {
      dropped = true;
    };
  }, [rev, selected]);
  return { config, error };
}
