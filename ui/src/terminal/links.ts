import type { IBufferRange, ILinkHandler } from "@xterm/xterm";
import { openLink } from "../ipc";
import type { Addon } from "./addons";
import { guarded } from "./addons";
import { imageIndex, imageLinks } from "./previews";
import type { ImageLinkHandler } from "./previews";
import "./links.css";

const NAME = "links";

/** Only web addresses, files and plain paths; a link that is anything else is left alone. */
function allowed(target: string): boolean {
  const scheme = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(target);
  if (!scheme) return target.length > 0;
  const name = scheme[1]!.toLowerCase();
  if (name === "http" || name === "https" || name === "file") return true;
  return /^[a-zA-Z]:[\\/]/.test(target);
}

/** The mockup's tip text: a file path with backslashes, a web address as it is. */
const shown = (target: string): string => (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(target) ? target : target.replace(/\//g, "\\"));

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** The target first, a click opens it: the mockup's tip near the pointer (v1-interactive.html A1). */
export const links: Addon = {
  name: NAME,

  install({ terminal, id, host, cwd }) {
    const picture = (uri: string): { index: number; handler: ImageLinkHandler } | null => {
      const index = imageIndex(uri);
      const handler = index === null ? undefined : imageLinks.get(id);
      return index !== null && handler ? { index, handler } : null;
    };
    let tip: HTMLElement | null = null;

    const hide = (): void => {
      tip?.remove();
      tip = null;
    };

    const area = (): HTMLElement | null => host.closest<HTMLElement>(".den-centre") ?? host.parentElement;

    /** Places the tip by the pointer, in the area's own (pre-zoom) pixels, kept inside its width. */
    const place = (box: HTMLElement, parent: HTMLElement, event: MouseEvent): void => {
      const app = document.querySelector(".v17");
      const zoom = app ? Number(getComputedStyle(app).zoom) || 1 : 1;
      const r = parent.getBoundingClientRect();
      const left = Math.max(4, Math.min((event.clientX - r.left) / zoom + 12, r.width / zoom - box.offsetWidth - 4));
      box.style.left = `${left}px`;
      box.style.top = `${(event.clientY - r.top) / zoom + 16}px`;
    };

    const show = guarded(NAME, (event: MouseEvent, text: string, note: string) => {
      const parent = area();
      if (!parent) return;
      hide();
      const box = document.createElement("div");
      box.className = "v17ft-tip";
      box.append(document.createTextNode(shown(text)));
      const span = document.createElement("span");
      span.textContent = note;
      box.append(span);
      parent.append(box);
      tip = box;
      place(box, parent, event);
    });

    const handler: ILinkHandler = {
      allowNonHttpProtocols: true,
      activate: guarded(NAME, (event: MouseEvent, text: string) => {
        hide();
        const pic = picture(text);
        if (pic) return pic.handler.activate(pic.index);
        if (!allowed(text)) return;
        void openLink(cwd(), text).catch((error: unknown) => show(event, text, message(error)));
      }),
      hover: guarded(NAME, (event: MouseEvent, text: string, range: IBufferRange) => {
        const pic = picture(text);
        if (pic) return pic.handler.hover(pic.index, range);
        if (allowed(text)) show(event, text, "click to open");
      }),
      leave: guarded(NAME, () => {
        imageLinks.get(id)?.leave();
        hide();
      }),
    };

    terminal.options.linkHandler = handler;
    return () => {
      terminal.options.linkHandler = null;
      hide();
    };
  },
};
