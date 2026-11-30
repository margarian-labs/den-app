import { DenMark } from "../../brand/den";
import { PaneHead } from "../kit";

/** Settings > About: what Den is and what it is not. */
export function AboutPane() {
  return (
    <>
      <PaneHead title="About" />
      <div class="v17lg-about">
        <DenMark size={128} mood="" />
        <div class="v17lg-about-t">
          <b class="v17lg-about-name">Den</b>
          <div class="v17st-desc">Windows desktop app around the Claude Code CLI</div>
          <div class="v17st-desc">Tauri 2 &#183; WebView2 &#183; xterm.js</div>
          <p class="v17lg-disc">Unofficial. Not affiliated with, endorsed by, or sponsored by Anthropic. Claude and Claude Code are trademarks of Anthropic, PBC.</p>
        </div>
      </div>
    </>
  );
}
