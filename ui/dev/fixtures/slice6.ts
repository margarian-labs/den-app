import type { SessionInfo } from "../../src/ipc";
import { restSessions, scenario, sessionId, src } from "./base";
import type { Scenario } from "./base";
import { agentsInspector, btwInspector, emptyInspector, fullInspector, goalInspector, loopInspector } from "./inspectors";

const FIRST = sessionId(1);

const change = (n: number, patch: Partial<SessionInfo>): SessionInfo[] =>
  restSessions().map((s) => (s.claudeSessionId === sessionId(n) ? { ...s, ...patch } : s));

const withInspector = (inspector: ReturnType<typeof fullInspector>): Scenario =>
  scenario(restSessions(), { inspectors: { [FIRST]: inspector } });

export const insp = (): Scenario => withInspector(fullInspector(FIRST));
export const inspempty = (): Scenario => withInspector(emptyInspector(FIRST));
export const agents = (): Scenario => withInspector(agentsInspector(FIRST));
export const btw = (): Scenario => withInspector(btwInspector(FIRST));
export const goal = (): Scenario => withInspector(goalInspector(FIRST));
export const loop = (): Scenario => withInspector(loopInspector(FIRST));

export const busy = (): Scenario => scenario(change(1, { pending: "compact" }));

const chainSessions = (): SessionInfo[] =>
  restSessions().map((s) => {
    if (s.claudeSessionId === sessionId(5)) return { ...s, name: "order export plan", cwd: src("api-server"), chain: { id: sessionId(5), part: 1, parts: 3 } };
    if (s.claudeSessionId === sessionId(4)) {
      return { ...s, name: "order-export-fix (continued)", chain: { id: sessionId(5), part: 2, parts: 3 } };
    }
    if (s.claudeSessionId === FIRST) return { ...s, name: "CSV export for orders (continued)", chain: { id: sessionId(5), part: 3, parts: 3 } };
    return s;
  });

export const chain = (): Scenario => scenario(chainSessions());

export const handoffask = (): Scenario =>
  scenario(
    change(1, {
      state: "needsYou",
      request: { kind: "handoff", recommended: true, asked: Date.now() },
    }),
  );

export const handoff = (): Scenario =>
  scenario(
    change(4, {
      lastContextTokens: 182000,
      handoff: {
        folder: "C:\\Users\\alex\\.claude\\handoffs\\2026-11-29-csv-export",
        startLine: "continue csv-export from C:\\Users\\alex\\.claude\\handoffs\\2026-11-29-csv-export\\HANDOFF.md",
      },
    }),
  );

export const chrome = (): Scenario => scenario(change(1, { chrome: true, remoteControl: false }));
