function modelChip(model: string): string {
  if (/haiku/i.test(model)) return "v17i-mod v17i-mod-haiku";
  if (/sonnet/i.test(model)) return "v17i-mod v17i-mod-sonnet";
  return "v17i-mod";
}

export function Head(props: {
  dot: string;
  name: string;
  chip: string | null;
  elapsed: string;
  running: boolean;
  onClose: () => void;
}) {
  return (
    <div class="v17ap-hd">
      <span class={"v17d-dot " + props.dot} />
      <span class="v17ap-nm">{props.name}</span>
      {props.chip !== null && <span class={modelChip(props.chip)}>{props.chip}</span>}
      <span class="v17ap-sp" />
      <span class={"v17ap-tm" + (props.running ? " v17ap-run" : "")}>{props.elapsed}</span>
      <span class="v17ap-x" title="Close (Esc)" onClick={props.onClose}>
        <svg
          viewBox="0 0 16 16"
          width="12"
          height="12"
          fill="none"
          stroke="currentColor"
          stroke-width="1.7"
          stroke-linecap="round"
          aria-hidden="true"
        >
          <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />
        </svg>
      </span>
    </div>
  );
}
