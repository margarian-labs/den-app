import { useState } from "preact/hooks";
import type { FileRow } from "../../ipc";
import { openPath } from "../../ipc";
import { Chevron } from "./chev";

function target(cwd: string, path: string): string {
  const full = /^[a-zA-Z]:/.test(path) ? path : cwd.replace(/[\\/]+$/, "") + "\\" + path.replace(/^[\\/]+/, "");
  return full.replace(/\//g, "\\");
}

function split(path: string): { name: string; folder: string } {
  const at = Math.max(path.lastIndexOf("\\"), path.lastIndexOf("/"));
  return at < 0 ? { name: path, folder: "" } : { name: path.slice(at + 1), folder: path.slice(0, at) };
}

function plural(n: number): string {
  return n + (n === 1 ? " file" : " files");
}

/** The Files touched block: folded by default, header shows files and +/- counts. */
export function FilesSection({ rows, cwd }: { rows: FileRow[]; cwd: string }) {
  const [unfolded, setUnfolded] = useState(false);
  const added = rows.reduce((sum, row) => sum + row.added, 0);
  const removed = rows.reduce((sum, row) => sum + row.removed, 0);
  return (
    <section class={"v17s-ws den-activity-files" + (unfolded ? "" : " v17s-folded")}>
      <div
        class="v17s-whd"
        title={"Files touched - " + plural(rows.length) + ", +" + added + " -" + removed + (unfolded ? " (click to hide)" : " (click to show)")}
        onClick={() => setUnfolded((was) => !was)}
      >
        <Chevron />
        <span class="v17s-wn">Files touched</span>
        <span class="v17i-cp" title={plural(rows.length)}>
          {rows.length}
        </span>
        <span class="v17s-cnt">
          <span class="v17i-add">+{added}</span> <span class="v17i-del">-{removed}</span>
        </span>
      </div>
      <div class="v17s-rows">
        {rows.map((row) => {
          const parts = split(row.path);
          return (
            <div key={row.path} class="v17s-sr v17s-sr-past" onClick={() => void openPath(target(cwd, row.path)).catch(() => undefined)}>
              <span class="v17d-dot v17d-st-past" />
              <div class="v17s-sr-m">
                <div class="v17s-l1">
                  <span class="v17s-nm">{parts.name}</span>
                  <span class="v17s-tm">
                    <span class="v17i-add">+{row.added}</span> <span class="v17i-del">-{row.removed}</span>
                  </span>
                </div>
                {parts.folder && (
                  <div class="v17s-l2">
                    <span class="v17s-st">{parts.folder}</span>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
