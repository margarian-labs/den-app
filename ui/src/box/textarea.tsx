import { useEffect } from "preact/hooks";
import type { BoxMode } from "./mode";

/** The sheet's text area (`.v17ft-ta`). Its text is written when a new box opens (a new token or
 *  text), so a trip to the user's editor and back keeps what was typed. */
export function TextArea({
  area,
  token,
  text,
  mode,
}: {
  area: { current: HTMLTextAreaElement | null };
  token: string;
  text: string;
  mode: BoxMode;
}) {
  useEffect(() => {
    if (area.current !== null) area.current.value = text;
  }, [token, text]);
  return (
    <textarea
      ref={area}
      class={"v17ft-ta" + (mode === "editor" ? " ix-hide" : "")}
      spellcheck={false}
      aria-label="Your prompt"
    />
  );
}
