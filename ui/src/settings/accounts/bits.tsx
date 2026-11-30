import type { ComponentChild } from "preact";

/** The mockup's `.v17d-btn v17st-btn` click target; Enter and Space press it. */
export function Btn({
  children,
  title,
  primary,
  onClick,
}: {
  children: ComponentChild;
  title?: string;
  primary?: boolean;
  onClick: () => void;
}) {
  return (
    <span
      class={"v17d-btn v17st-btn" + (primary ? " v17d-primary" : "")}
      role="button"
      tabindex={0}
      title={title}
      onClick={onClick}
      onKeyDown={(event: KeyboardEvent) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onClick();
        }
      }}
    >
      {children}
    </span>
  );
}
