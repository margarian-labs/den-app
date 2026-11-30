import { createPortal } from "preact";
import { useEffect, useState } from "preact/hooks";
import { terminalOf } from "../centre/terminal-view";
import { actSession, listImages } from "../ipc";
import { getState, setState, useStore } from "../state/store";
import { Toast, useToast } from "../statusbar/ctx/toast";
import { imageUrl } from "../terminal/previews";
import { copyPicture } from "./copy";
import "./picture.css";

/** The dock's toast spot, as the tray uses it. */
function ToastLayer({ text }: { text: string | null }) {
  const body = document.querySelector(".v17-body");
  if (text === null || !(body instanceof HTMLElement)) return null;
  return createPortal(<Toast text={text} />, body);
}

/** The picture of one session's transcript, shown large (a click on `[Image #N]` opens it). */
export function Picture() {
  const picture = useStore((s) => s.picture);
  if (picture === null) return null;
  return <Big key={`${picture.claudeSessionId}:${picture.index}`} claudeSessionId={picture.claudeSessionId} index={picture.index} />;
}

function Big({ claudeSessionId, index }: { claudeSessionId: string; index: number }) {
  const [url, setUrl] = useState<string | null>(null);
  const [source, setSource] = useState<string | null>(null);
  const toast = useToast();

  useEffect(() => {
    let live = true;
    void imageUrl(claudeSessionId, index).then((found) => {
      if (live) setUrl(found);
    });
    void listImages(claudeSessionId)
      .then((rows) => {
        if (live) setSource(rows.find((row) => row.index === index)?.source ?? null);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [claudeSessionId, index]);

  const close = (): void => {
    setState({ picture: null });
    const terminal = getState().sessions[claudeSessionId]?.terminal;
    if (terminal != null) terminalOf(terminal)?.focus();
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const copy = (): void => {
    if (url === null) return;
    void copyPicture(url)
      .then(() => toast.show("Image copied.", 4000))
      .catch(() => toast.show("Could not copy the picture.", 5000));
  };

  const again = (): void => {
    const terminal = getState().sessions[claudeSessionId]?.terminal;
    if (source === null || terminal == null) return;
    void actSession(terminal, { kind: "mention", paths: [source] }).catch(() => undefined);
  };

  return (
    <>
      <div class="v17ft-big">
        {url !== null && <img src={url} alt="" />}
        <div class="v17ft-bt">
          <span class="ix-ft-pic-name">{`Image #${index}`}</span>
          <span class="v17ft-sp"></span>
          <span class="v17ft-b ix-ft-pic-b" data-a="copy" tabindex="0" onClick={copy}>
            Copy
          </span>
          {source !== null && (
            <span class="v17ft-b ix-ft-pic-b" data-a="again" tabindex="0" onClick={again}>
              Use again
            </span>
          )}
          <span class="v17ft-b ix-ft-pic-b" data-a="close" tabindex="0" onClick={close}>
            Close<span class="v17ft-kbd">Esc</span>
          </span>
        </div>
      </div>
      <ToastLayer text={toast.text} />
    </>
  );
}
