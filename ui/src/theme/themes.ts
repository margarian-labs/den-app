/** The 8 themes and the 9 Den colours, in the mockup's order. */

export interface ThemeInfo {
  id: string;
  name: string;
  /** The id the engine knows: Dark is its off state. */
  std: string;
  light: boolean;
}

export const THEMES: ThemeInfo[] = [
  { id: "dark", name: "Dark", std: "neutral", light: false },
  { id: "black", name: "Black", std: "black", light: false },
  { id: "midnight", name: "Midnight", std: "midnight", light: false },
  { id: "forest", name: "Forest", std: "forest", light: false },
  { id: "plum", name: "Plum", std: "plum", light: false },
  { id: "light", name: "Light", std: "light", light: true },
  { id: "paper", name: "Paper", std: "paper", light: true },
  { id: "frost", name: "Frost", std: "frost", light: true },
];

export interface DenColour {
  id: string;
  name: string;
  /** Logo gradient ends. */
  a: string;
  b: string;
  /** The text shade on dark and on light themes. */
  dk: string;
  lt: string;
  /** --accent-tint and --accent-shimmer on dark themes. */
  tint: string;
  shim: string;
}

export const DEN_COLOURS: DenColour[] = [
  { id: "sunset", name: "Sunset", a: "#D2483A", b: "#F2A03D", dk: "#E3763D", lt: "#B24B02", tint: "#F2B89C", shim: "#ED9C75" },
  { id: "honey", name: "Honey", a: "#B4722A", b: "#B87D07", dk: "#CB8315", lt: "#965F05", tint: "#F9AE4F", shim: "#EAA13F" },
  { id: "rose", name: "Rose", a: "#AA6C9D", b: "#C26E9D", dk: "#C677AC", lt: "#9C5185", tint: "#F7A4DA", shim: "#E896CC" },
  { id: "raspberry", name: "Raspberry", a: "#C45E94", b: "#DF5B8A", dk: "#FB78B0", lt: "#B83B76", tint: "#FFA1C5", shim: "#FEA0C5" },
  { id: "lilac", name: "Lilac", a: "#90789C", b: "#A27DA3", dk: "#E3C0EB", lt: "#7F6087", tint: "#E3C0EB", shim: "#F7D9FE" },
  { id: "moss", name: "Moss", a: "#7C8727", b: "#968B02", dk: "#989912", lt: "#6F6F01", tint: "#C1C34C", shim: "#B3B53D" },
  { id: "aqua", name: "Aqua", a: "#03908B", b: "#059A86", dk: "#0BDAC9", lt: "#04786E", tint: "#0BDAC9", shim: "#42F1E0" },
  { id: "iceblue", name: "Ice blue", a: "#3B8AA3", b: "#2096A7", dk: "#7DE2FA", lt: "#057488", tint: "#7DE2FA", shim: "#C0F2FF" },
  { id: "sand", name: "Sand", a: "#A27856", b: "#B07F55", dk: "#D8B79D", lt: "#82654D", tint: "#D8B79D", shim: "#EFCDB3" },
];

/** Two shades that differ from their column. */
const EXCEPTIONS: Record<string, string> = { "forest/rose": "#C778AD", "paper/moss": "#6D6E05" };

export const byId = <T extends { id: string }>(list: T[], id: string | undefined): T | undefined =>
  id === undefined ? undefined : list.find((x) => x.id === id);

export const shade0 = (p: DenColour, t: ThemeInfo): string => EXCEPTIONS[t.id + "/" + p.id] || (t.light ? p.lt : p.dk);

export const isTheme = (id: string | undefined): boolean => THEMES.some((t) => t.id === id);
export const isDen = (id: string | undefined): boolean => DEN_COLOURS.some((p) => p.id === id);
