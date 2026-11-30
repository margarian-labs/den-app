/** One action row of the Actions group. `form` picks which fields its form shows. */
export interface ActionRow {
  name: string;
  note: string | null;
  title: string;
  form: "goal" | "loop" | "command" | "export" | null;
}

/** The rows this part owns, in the mockup's order ("Export conversation" stays hidden for now). */
export const ACTIONS: ActionRow[] = [
  {
    name: "Set a goal",
    note: "Claude keeps working until it is done",
    title: "Set a goal - Claude keeps working until it is done",
    form: "goal",
  },
  {
    name: "Start a loop",
    note: "Runs a prompt again and again",
    title: "Start a loop - Runs a prompt again and again",
    form: "loop",
  },
  {
    name: "Run a command in background",
    note: "Runs in a hidden terminal; output in Agents",
    title: "Run a command in background - Runs in a hidden terminal; output in Agents",
    form: "command",
  },
];

/** The mockup matches the row name (its `data-t`), only the name, case-insensitive. An empty query shows none. */
export function matching(query: string): ActionRow[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return ACTIONS.filter((row) => row.name.toLowerCase().includes(q));
}
