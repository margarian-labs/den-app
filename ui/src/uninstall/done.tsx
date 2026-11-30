/** What the done view shows after Remove Den: the result, or what failed. */
export interface DoneState {
  /** Set when the call failed: the message replaces the result lines. */
  message: string | null;
  undone: number;
  kept: string[];
  failed: { name: string; reason: string }[];
  denStays: boolean;
}

/** The same done view for a failed call. */
export function failedView(message: string): DoneState {
  return { message, undone: 0, kept: [], failed: [], denStays: false };
}

export function DoneView({ state, onClose }: { state: DoneState; onClose: () => void }) {
  return (
    <>
      <div class="wun-t">Den is removed</div>
      {state.message ? (
        <div class="wun-p">{state.message}</div>
      ) : (
        <>
          <div class="wun-p">Undone: {state.undone} items.</div>
          {state.kept.length > 0 && <div class="wun-p">Kept: {state.kept.join(", ")}.</div>}
          {state.failed.map((item) => (
            <div key={item.name} class="wun-p">
              Not undone: {item.name}. {item.reason}
            </div>
          ))}
          {state.denStays && (
            <div class="wun-p">{"Den's own files stay, because they hold the backups of what is left."}</div>
          )}
        </>
      )}
      <div class="wun-b wun-end">
        <span class="v17d-btn v17st-btn v17d-primary wun-close" role="button" tabindex={0} onClick={onClose}>
          Close
        </span>
      </div>
    </>
  );
}
