import { useEffect, useRef } from "preact/hooks";

/** Den's small box for Claude Code's transcript search, drawn as `ft-find` shows the search line. Enter sends, Escape closes. */
export function FindBox({
  left,
  top,
  width,
  onSend,
  onClose,
}: {
  left: number;
  top: number;
  width: number;
  onSend: (text: string) => void;
  onClose: () => void;
}) {
  const box = useRef<HTMLInputElement>(null);

  useEffect(() => {
    box.current?.focus();
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  return (
    <div id="ix-ftfind" class="den-view-find" style={{ left: left + "px", top: top + "px", width: width + "px" }}>
      <span class="v17in-trtop">
        {"Transcript (ctrl+o)\u00a0\u00a0"}
        <span class="v17in-trs">/</span>
      </span>
      <input
        ref={box}
        type="text"
        class="den-view-find-in"
        aria-label="Find in this conversation"
        spellcheck={false}
        autocomplete="off"
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            onClose();
            return;
          }
          if (event.key === "Enter") {
            event.preventDefault();
            onSend(box.current?.value ?? "");
          }
        }}
      />
    </div>
  );
}
