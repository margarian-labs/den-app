import { createPortal } from "preact";
import { useEscape } from "../escape";

/** The confirm the pane shows before a sign-out: the mockup's account box over the dialog. */
export function SignOutAsk({
  target,
  name,
  error,
  onCancel,
  onConfirm,
}: {
  target: Element | null;
  name: string;
  error: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  useEscape(true, onCancel);
  const box = (
    <div class="v17sc-ov2">
      <div class="v17-acct" role="dialog" aria-label={"Sign out of " + name}>
        <div class="v17-acct-t">Sign out of {name}?</div>
        <p class="v17-acct-p">
          Signs this account out through Claude Code's own sign-out, which opens in a window of its own. Its files stay on this PC.
        </p>
        <div class="v17-acct-b">
          <span
            class="v17-acct-no"
            role="button"
            tabindex={0}
            onClick={onCancel}
            onKeyDown={(event: KeyboardEvent) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                onCancel();
              }
            }}
          >
            Cancel
          </span>
          <span
            class="v17-acct-go"
            role="button"
            tabindex={0}
            onClick={onConfirm}
            onKeyDown={(event: KeyboardEvent) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                onConfirm();
              }
            }}
          >
            Sign out
          </span>
        </div>
        {error !== null && <div class="den-accounts-err">{error}</div>}
      </div>
    </div>
  );
  return target === null ? box : createPortal(box, target);
}
