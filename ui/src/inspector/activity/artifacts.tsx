import { useState } from "preact/hooks";
import type { Artifact } from "../../ipc";
import { openPath } from "../../ipc";
import { Chevron } from "./chev";

/** A local path starts with a drive letter, like C:\ or D:/. */
function isLocal(url: string): boolean {
  return /^[a-zA-Z]:/.test(url);
}

/** The Artifacts block: one row per artifact; only a local path opens. */
export function ArtifactsSection({ rows }: { rows: Artifact[] }) {
  const [folded, setFolded] = useState(false);
  return (
    <section class={"v17s-ws den-activity-art" + (folded ? " v17s-folded" : "")}>
      <div class="v17s-whd" title={"Artifacts - " + rows.length + " published in this session"} onClick={() => setFolded((was) => !was)}>
        <Chevron />
        <span class="v17s-wn">Artifacts</span>
        <span class="v17s-cnt">{rows.length}</span>
      </div>
      <div class="v17s-rows">
        {rows.map((artifact, index) => (
          <div
            key={artifact.title + index}
            class="v17s-sr"
            title={artifact.title}
            onClick={() => {
              if (isLocal(artifact.url)) void openPath(artifact.url).catch(() => undefined);
            }}
          >
            <span class="v17d-dot v17d-st-done" />
            <div class="v17s-sr-m">
              <div class="v17s-l1">
                <span class="v17s-nm">{artifact.title}</span>
              </div>
              <div class="v17s-l2">
                <span class="v17s-st">
                  <span class="v17in-lnk">Open</span>
                </span>
              </div>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
