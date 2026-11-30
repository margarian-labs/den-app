import { rowOfTerminal, useStore } from "../../state/store";
import "./activity.css";
import { ArtifactsSection } from "./artifacts";
import { FilesSection } from "./files";
import { ActivitySection } from "./section";

/** Activity, Artifacts and Files, from the selected session's inspector. */
export function ActivityBlock() {
  const s = useStore((state) => state);
  const row = s.selected === null ? undefined : rowOfTerminal(s.selected, s);
  const inspector = row ? s.inspectors[row.claudeSessionId] : undefined;
  return (
    <>
      {inspector !== undefined && inspector.activity.length > 0 && <ActivitySection rows={inspector.activity} />}
      {inspector !== undefined && inspector.artifacts.length > 0 && <ArtifactsSection rows={inspector.artifacts} />}
      {row !== undefined && inspector !== undefined && inspector.files.length > 0 && (
        <FilesSection rows={inspector.files} cwd={row.cwd} />
      )}
    </>
  );
}
