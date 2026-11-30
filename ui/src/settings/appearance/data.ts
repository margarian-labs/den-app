export interface ThemeTile {
  id: string;
  name: string;
  /** The tile preview's panel, raised and text colours (the mockup's inline --tp, --tr, --tx). */
  tp: string;
  tr: string;
  tx: string;
  light: boolean;
}

/** The mockup's order and preview colours. */
export const THEMES: ThemeTile[] = [
  { id: "dark", name: "Dark", tp: "#161616", tr: "#1F1F1F", tx: "#ECECEC", light: false },
  { id: "black", name: "Black", tp: "#050505", tr: "#0A0A0A", tx: "#ECECEC", light: false },
  { id: "midnight", name: "Midnight", tp: "#0C1628", tr: "#141F32", tx: "#E8ECF3", light: false },
  { id: "forest", name: "Forest", tp: "#071B10", tr: "#102419", tx: "#E8EEEA", light: false },
  { id: "plum", name: "Plum", tp: "#1E0F21", tr: "#28182A", tx: "#EFEAF0", light: false },
  { id: "light", name: "Light", tp: "#ECECEC", tr: "#FFFFFF", tx: "#242424", light: true },
  { id: "paper", name: "Paper", tp: "#F4EBDC", tr: "#FFFFFF", tx: "#27241E", light: true },
  { id: "frost", name: "Frost", tp: "#E2EEFB", tr: "#FFFFFF", tx: "#202529", light: true },
];

export const themeById = (id: string | undefined): ThemeTile => THEMES.find((t) => t.id === id) ?? THEMES[0];

/** The Den colour the mockup recommends for each theme. */
export const REC: Record<string, string> = {
  dark: "sunset",
  black: "sunset",
  midnight: "iceblue",
  forest: "aqua",
  plum: "raspberry",
  light: "raspberry",
  paper: "honey",
  frost: "rose",
};

export interface DenSwatch {
  id: string;
  name: string;
  /** The logo gradient's ends. */
  a: string;
  b: string;
  /** The solid accent (the dark themes' shade, the mockup's at-rest values). */
  accent: string;
  rgb: string;
  on: string;
}

export const DENS: DenSwatch[] = [
  { id: "sunset", name: "Sunset", a: "#D2483A", b: "#F2A03D", accent: "#E3763D", rgb: "227, 118, 61", on: "#FFFFFF" },
  { id: "honey", name: "Honey", a: "#B4722A", b: "#B87D07", accent: "#CB8315", rgb: "203, 131, 21", on: "#141414" },
  { id: "rose", name: "Rose", a: "#AA6C9D", b: "#C26E9D", accent: "#C677AC", rgb: "198, 119, 172", on: "#141414" },
  { id: "raspberry", name: "Raspberry", a: "#C45E94", b: "#DF5B8A", accent: "#FB78B0", rgb: "251, 120, 176", on: "#141414" },
  { id: "lilac", name: "Lilac", a: "#90789C", b: "#A27DA3", accent: "#E3C0EB", rgb: "227, 192, 235", on: "#141414" },
  { id: "moss", name: "Moss", a: "#7C8727", b: "#968B02", accent: "#989912", rgb: "152, 153, 18", on: "#141414" },
  { id: "aqua", name: "Aqua", a: "#03908B", b: "#059A86", accent: "#0BDAC9", rgb: "11, 218, 201", on: "#141414" },
  { id: "iceblue", name: "Ice blue", a: "#3B8AA3", b: "#2096A7", accent: "#7DE2FA", rgb: "125, 226, 250", on: "#141414" },
  { id: "sand", name: "Sand", a: "#A27856", b: "#B07F55", accent: "#D8B79D", rgb: "216, 183, 157", on: "#141414" },
];

export const denById = (id: string | undefined): DenSwatch => DENS.find((p) => p.id === id) ?? DENS[0];

export const PERSONALITIES: { id: string; label: string }[] = [
  { id: "playful", label: "Playful" },
  { id: "calm", label: "Calm" },
  { id: "still", label: "Still" },
];

/** The status bar items the app draws, in the mockup's order. */
export const STATUS_ITEMS: { id: string; label: string }[] = [
  { id: "branch", label: "Branch" },
  { id: "folder", label: "Folder" },
  { id: "model", label: "Model" },
  { id: "effort", label: "Effort" },
  { id: "mode", label: "Mode" },
  { id: "context", label: "Context" },
  { id: "time", label: "Time" },
  { id: "cost", label: "Cost" },
];

export const FONT_SIZES: string[] = ["12", "13", "14", "15", "16"];

/** "light" for Light, Paper and Frost; "dark" for the rest. */
export function claudeThemeFor(theme: string | undefined): "light" | "dark" {
  return themeById(theme).light ? "light" : "dark";
}
