/** The rows of the model and effort menus, exactly as the mockup lists them. */
export interface ModelRow {
  name: string;
  color: string;
}

export const MODELS: ModelRow[] = [
  { name: "Opus 5.5", color: "var(--accent)" },
  { name: "Sonnet 5.5", color: "#6A9BCC" },
  { name: "Haiku 5.5", color: "#4EBA65" },
  { name: "Fable 5.2", color: "#AF87FF" },
];

export const EFFORTS = ["low", "medium", "high", "xhigh", "max", "auto"];

/** Fast mode exists for these models only; without one the row and its separator hide. */
export const FAST_MODELS = ["Opus 5.5", "Fable 5.2"];

export const ALL_TITLE = "Every session: switches all running sessions now, and new sessions start with it";
