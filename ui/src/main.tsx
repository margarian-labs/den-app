import { render } from "preact";
import { App } from "./app";
import { connect } from "./ipc";
import { apply, init } from "./state/store";
import { bootTheme } from "./theme";
import { Uninstall } from "./uninstall";
import "./styles/mockup.css";
import "./styles/app.css";
import { installWindowState } from "./window-state";

async function boot(root: HTMLElement): Promise<void> {
  bootTheme();
  if (new URLSearchParams(location.search).has("uninstall")) {
    render(<Uninstall />, root);
    return;
  }
  installWindowState();
  const early: Parameters<typeof apply>[0][] = [];
  let ready = false;
  const snapshot = await connect((event) => (ready ? apply(event) : early.push(event)));
  init(snapshot);
  ready = true;
  for (const event of early) apply(event);
  render(<App />, root);
  (window as unknown as { denReady: boolean }).denReady = true;
}

const root = document.getElementById("root") as HTMLElement;
boot(root).catch((error) => {
  root.textContent = String(error);
  root.className = "den-boot-error";
});
