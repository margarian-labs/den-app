import { createPortal } from "preact";
import { useRef } from "preact/hooks";
import type { AccountInfo } from "../ipc";
import { saveSettings } from "../state/actions";
import { useStore } from "../state/store";
import { useFillDen, useHost } from "./host";
import { pressKey } from "./press";

function CheckIcon() {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <circle cx="8" cy="8" r="6.5" stroke-width="1.4" />
      <path d="M5.2 8.2l2 2 3.6-4" />
    </svg>
  );
}

function TodoIcon() {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true">
      <circle cx="8" cy="8" r="6.5" stroke-dasharray="2.4 2.4" />
    </svg>
  );
}

function TrayIcon() {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <rect x="1.8" y="2.8" width="12.4" height="10.4" rx="2" />
      <path d="M1.8 9.6h12.4" />
      <circle cx="12" cy="11.4" r=".5" fill="currentColor" />
    </svg>
  );
}

const accountNames = (accounts: AccountInfo[]): string => {
  const names = accounts.map((account) => account.name);
  if (names.length <= 1) return names[0] ?? "";
  return names.slice(0, -1).join(", ") + " and " + names[names.length - 1];
};

/** The welcome, shown once before the first session (the mockup's `#ix-lg-welcome`). */
export function Welcome({ claude }: { claude: string }) {
  const center = useHost(".v17-center");
  const accounts = useStore((s) => s.accounts);
  const workspaces = useStore((s) => s.workspaces);
  const body = useRef<HTMLDivElement>(null);
  useFillDen(body);
  const close = (): void => void saveSettings({ seen: { welcome: true } });
  if (center === null) return null;
  const needsWorkspace = !workspaces.some((workspace) => workspace.folders.length > 0);
  return createPortal(
    <div class="ix-lgs v17lg-fr" role="region" aria-label="Welcome to Den">
      <div class="v17lg-body" ref={body}>
        <span data-den="128" />
        <div class="v17lg-h">Welcome to Den</div>
        <div class="v17lg-sub">A few quick checks, then you are ready.</div>
        <ul class="v17lg-checks">
          <li class="v17lg-ck">
            <span class="v17lg-ck-ic">
              <CheckIcon />
            </span>
            <span class="v17lg-ck-t">
              <b>Claude Code found</b>
              <span class="v17lg-ck-path">{claude}</span>
            </span>
          </li>
          {accounts.length > 0 && (
            <li class="v17lg-ck">
              <span class="v17lg-ck-ic">
                <CheckIcon />
              </span>
              <span class="v17lg-ck-t">
                <b>Accounts found</b>
                <span>{accountNames(accounts)}</span>
              </span>
            </li>
          )}
          {needsWorkspace && (
            <li class="v17lg-ck v17lg-ck-todo">
              <span class="v17lg-ck-ic">
                <TodoIcon />
              </span>
              <span class="v17lg-ck-t">
                <b>Add a workspace</b>
                <span>A folder that holds your repos. You can also do it later in the sidebar.</span>
              </span>
            </li>
          )}
          <li class="v17lg-ck v17lg-ck-hint">
            <span class="v17lg-ck-ic">
              <TrayIcon />
            </span>
            <span class="v17lg-ck-t">
              <b>Show Den in the taskbar corner</b>
              <span>Windows may hide new tray icons. Switch Den on in the taskbar corner settings so you see it.</span>
            </span>
          </li>
        </ul>
        <div class="v17lg-btns">
          <span class="v17lg-btn-p" role="button" tabindex={0} onClick={close} onKeyDown={(event) => pressKey(event, close)}>
            Get started
          </span>
        </div>
        <span class="wfs-skip" role="button" tabindex={0} onClick={close} onKeyDown={(event) => pressKey(event, close)}>
          Skip for now
        </span>
      </div>
    </div>,
    center,
  );
}
