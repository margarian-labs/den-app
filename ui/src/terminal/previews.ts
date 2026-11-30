import type { IBufferRange, ILink, ILinkProvider } from "@xterm/xterm";
import { readImage } from "../ipc";
import { getState, rowOfTerminal, setState, subscribe } from "../state/store";
import type { Addon } from "./addons";
import { guard, guarded } from "./addons";

const NAME = "previews";

/** `[Image #N]` as Claude Code prints it under the prompt. */
const IMAGE = /\[Image #(\d+)\]/g;

/** What the previews add-on does for one terminal's picture link, keyed by terminal id. */
export interface ImageLinkHandler {
  hover(index: number, range: IBufferRange): void;
  leave(): void;
  activate(index: number): void;
}

/** Claude Code turns `[Image #N]` into a link to its own copy, `...\images\N.png`; the links add-on
 *  hands those to the terminal's handler here, so the picture shows instead of a file tip. */
export const imageLinks = new Map<number, ImageLinkHandler>();

/** N from Claude Code's link to a picture it was sent (`file:///.../images/N.png`), else null. */
export function imageIndex(uri: string): number | null {
  const found = /^file:.*[\\/]images[\\/](\d+)\.(png|jpe?g|gif|webp)$/i.exec(uri);
  return found ? Number(found[1]) : null;
}

/** The picture of a session and index, loaded once and kept for the page's lifetime. */
const urls = new Map<string, string>();

/** The `data:` URL of one picture, or null while the session has no transcript. */
export async function imageUrl(claudeSessionId: string, index: number): Promise<string | null> {
  const key = `${claudeSessionId}:${index}`;
  const loaded = urls.get(key);
  if (loaded !== undefined) return loaded;
  const url = await readImage(claudeSessionId, index).catch(() => null);
  if (url !== null) urls.set(key, url);
  return url;
}

/** The small preview under an `[Image #N]` line, and the click that shows it large. */
export const previews: Addon = {
  name: NAME,

  install({ terminal, id, host }) {
    let preview: HTMLElement | null = null;
    let wanted = false;
    let seq = 0;

    /** Hides the preview and makes a load in flight belong to nothing. */
    const take = (): void => {
      wanted = false;
      seq += 1;
      preview?.remove();
      preview = null;
    };

    const area = (): HTMLElement | null => host.closest<HTMLElement>(".den-centre") ?? host.parentElement;

    /** Places the box under cell (x, y) of the xterm screen, in the zoomed centre's own pixels. Both are 1-based. */
    const place = (box: HTMLElement, x: number, y: number): void => {
      const scope = area();
      const screen = terminal.element?.querySelector<HTMLElement>(".xterm-screen");
      const app = document.querySelector(".v17");
      if (!scope || !screen || !app) return;
      const zoom = Number(getComputedStyle(app).zoom) || 1;
      const a = scope.getBoundingClientRect();
      const s = screen.getBoundingClientRect();
      const line = y - 1 - terminal.buffer.active.viewportY;
      const left = s.left - a.left + (x - 1) * (s.width / Math.max(1, terminal.cols));
      const top = s.top - a.top + (line + 1) * (s.height / Math.max(1, terminal.rows));
      box.style.left = `${Math.max(0, left / zoom)}px`;
      box.style.top = `${Math.max(0, top / zoom) + 6}px`;
    };

    const draw = (index: number, url: string | null, range: IBufferRange): void => {
      const scope = area();
      if (!scope) return;
      preview?.remove();
      const box = document.createElement("div");
      box.className = "v17ft-prev";
      if (url !== null) {
        const img = document.createElement("img");
        img.src = url;
        img.alt = "";
        box.append(img);
      }
      const cap = document.createElement("div");
      cap.className = "ix-ft-pic-cap";
      cap.textContent = url === null ? `Image #${index} shows after you send` : `Image #${index}, click to enlarge`;
      box.append(cap);
      scope.append(box);
      preview = box;
      place(box, range.start.x, range.start.y);
    };

    const show = (index: number, range: IBufferRange): void => {
      const row = rowOfTerminal(id, getState());
      if (!row) return;
      const token = seq;
      void imageUrl(row.claudeSessionId, index).then((url) => {
        if (token === seq && wanted) guard(NAME, () => draw(index, url, range));
      });
    };

    const open = (index: number): void => {
      const row = rowOfTerminal(id, getState());
      if (!row) return;
      take();
      setState({ picture: { claudeSessionId: row.claudeSessionId, index } });
    };

    imageLinks.set(id, {
      hover: (index, range) => {
        wanted = true;
        show(index, range);
      },
      leave: take,
      activate: open,
    });

    const linksOf = (y: number): ILink[] => {
      const text = terminal.buffer.active.getLine(y - 1)?.translateToString(true) ?? "";
      const links: ILink[] = [];
      IMAGE.lastIndex = 0;
      for (let found = IMAGE.exec(text); found !== null; found = IMAGE.exec(text)) {
        const index = Number(found[1]);
        const start = found.index;
        const range: IBufferRange = { start: { x: start + 1, y }, end: { x: start + found[0].length, y } };
        links.push({
          range,
          text: found[0],
          activate: guarded(NAME, () => open(index)),
          hover: guarded(NAME, () => {
            wanted = true;
            show(index, range);
          }),
          leave: take,
        });
      }
      return links;
    };

    const provider: ILinkProvider = {
      provideLinks(y, callback) {
        const links = guard(NAME, () => linksOf(y)) ?? [];
        callback(links.length > 0 ? links : undefined);
      },
    };

    const subscription = terminal.registerLinkProvider(provider);
    const offScroll = terminal.onScroll(take);
    const offStore = subscribe(() => {
      if (getState().selected !== id) take();
    });
    return () => {
      imageLinks.delete(id);
      subscription.dispose();
      offScroll.dispose();
      offStore();
      take();
    };
  },
};
