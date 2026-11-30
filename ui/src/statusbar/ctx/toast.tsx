import { useEffect, useRef, useState } from "preact/hooks";

/** The mockup's short message (#ix-toast), shown over the terminal and hidden again. */
export function useToast(): { text: string | null; show: (text: string, ms: number) => void } {
  const [text, setText] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const show = (next: string, ms: number): void => {
    setText(next);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setText(null), ms);
  };
  return { text, show };
}

export function Toast({ text }: { text: string | null }) {
  if (text === null) return null;
  return (
    <div id="ix-toast" class="ix-toast den-ctx-toast ix-show">
      {text}
    </div>
  );
}
