import { useEffect, useLayoutEffect, useState } from "preact/hooks";

interface DenApi {
  fill(scope?: Element): void;
}

/** A portal target that the app draws before this area mounts (".v17-app", ".v17-center"). */
export function useHost(selector: string): HTMLElement | null {
  const [host, setHost] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    setHost(document.querySelector<HTMLElement>(selector));
  }, []);
  return host;
}

/** Den.fill looks for slots below the scope; a portalled layer mounts after the page's first fill. */
export function useFillDen(ref: { current: HTMLElement | null }): void {
  useEffect(() => {
    const den = (window as unknown as { Den?: DenApi }).Den;
    if (ref.current && den) den.fill(ref.current);
  });
}
