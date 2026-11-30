import { AgentPopup } from "./agentpopup";
import { Centre } from "./centre";
import { FirstStart, HooksNotice } from "./firststart";
import { Inspector } from "./inspector";
import { SessionList } from "./sessionlist";
import { Settings } from "./settings";
import { Sidebar } from "./sidebar";
import { StatusBar } from "./statusbar";
import { ThemeSync } from "./theme/sync";
import { TopBar } from "./topbar";

/** The window. Each area owns its folder; this file only places them. */
export function App() {
  return (
    <section class="v17 den-root">
      <div class="v17-app">
        <TopBar />
        <div class="v17-body">
          <Sidebar />
          <div class="v17-maincol">
            <div class="v17-bodyrow">
              <main class="v17-center">
                <Centre />
              </main>
              <Inspector />
            </div>
            <StatusBar />
          </div>
        </div>
        <SessionList />
        <AgentPopup />
        <Settings />
        <FirstStart />
        <HooksNotice />
        <ThemeSync />
      </div>
    </section>
  );
}
