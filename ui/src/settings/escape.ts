import { useEffect, useRef } from "preact/hooks";

type Handler = () => void;

const stack: Handler[] = [];

/** Registered while the module loads, so a menu or editor open in the dialog wins Escape before the app's own key handler. */
function install(): void {
  window.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Escape" || stack.length === 0) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      stack[stack.length - 1]?.();
    },
    true,
  );
}

/** Handles Escape while `active`: the newest registration closes first. */
export function useEscape(active: boolean, close: () => void): void {
  const current = useRef(close);
  current.current = close;
  useEffect(() => {
    if (!active) return undefined;
    const handler = (): void => current.current();
    stack.push(handler);
    return () => {
      const at = stack.indexOf(handler);
      if (at >= 0) stack.splice(at, 1);
    };
  }, [active]);
}

install();
