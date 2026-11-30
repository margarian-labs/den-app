import "./addons.css";
import type { Terminal } from "@xterm/xterm";
import type { TerminalId } from "../ipc";

/** What an add-on gets: the terminal it adds to, its id, the element it is drawn in, the fit and the session folder. */
export interface AddonContext {
  terminal: Terminal;
  id: TerminalId;
  host: HTMLElement;
  fit: () => void;
  cwd: () => string | null;
}

/** One terminal add-on; `install` answers its clean-up. */
export interface Addon {
  name: string;
  install(context: AddonContext): () => void;
}

/** The add-ons that threw; each stays off for the page's lifetime. */
const broken = new Set<string>();

const NOTE_CLASS = "den-addon-note";
const NOTE_TEXT_CLASS = "den-addon-note-t";
const NOTE_CLOSE_CLASS = "den-addon-note-x";

/** True once that add-on has thrown. */
export function failed(name: string): boolean {
  return broken.has(name);
}

/** Runs an add-on's code so that one that throws is switched off instead of breaking the terminal. */
export function guard<T>(name: string, run: () => T): T | undefined {
  try {
    if (new URLSearchParams(location.search).get("addonthrow") === name) {
      throw new Error(`test throw for the ${name} add-on`);
    }
    return run();
  } catch (error) {
    if (!broken.has(name)) {
      broken.add(name);
      console.error(`Den: the ${name} add-on failed`, error);
      noteFailure(name);
    }
    return undefined;
  }
}

/** An event handler that runs through `guard` and does nothing once its add-on has failed. */
export function guarded<A extends unknown[]>(name: string, fn: (...args: A) => void): (...args: A) => void {
  return (...args) => {
    if (broken.has(name)) return;
    guard(name, () => fn(...args));
  };
}

/** One quiet line at the top right of the terminal area; the close button takes it away. */
export function noteFailure(name: string): void {
  const note = document.querySelector<HTMLElement>(`.${NOTE_CLASS}`) ?? addNote();
  const text = note.querySelector<HTMLElement>(`.${NOTE_TEXT_CLASS}`);
  if (text) text.textContent = `The ${name} add-on stopped working and is off. The terminal works as before.`;
}

function addNote(): HTMLElement {
  const host = document.querySelector(".den-centre") ?? document.querySelector(".v17-app") ?? document.body;
  const note = document.createElement("div");
  note.className = NOTE_CLASS;
  const text = document.createElement("span");
  text.className = NOTE_TEXT_CLASS;
  const close = document.createElement("span");
  close.className = NOTE_CLOSE_CLASS;
  close.title = "Close";
  close.append(closeMark());
  close.addEventListener("click", () => note.remove());
  note.append(text, close);
  host.append(note);
  return note;
}

/** The mockup's small close mark (as on `.v17st-x` and `.v17t-x`). */
function closeMark(): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("width", "12");
  svg.setAttribute("height", "12");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.7");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", "M4.5 4.5l7 7M11.5 4.5l-7 7");
  svg.append(path);
  return svg;
}
