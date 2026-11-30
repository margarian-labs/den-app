import { stopJob } from "../ipc";

export function Foot(props: { running: boolean; stop: number | null; copy: string }) {
  const stop = props.stop;
  return (
    <div class="v17ap-ft">
      {props.running ? "Read-only \u00b7 updates live" : "Read-only"}
      <span class="v17ap-sp" />
      {stop !== null && (
        <span class="v17ap-btn v17ap-stop" onClick={() => void stopJob(stop).catch(() => undefined)}>
          Stop task
        </span>
      )}
      <span class="v17ap-btn" onClick={() => void navigator.clipboard.writeText(props.copy).catch(() => undefined)}>
        Copy
      </span>
    </div>
  );
}
