import type { ClaudeConfig } from "../../../ipc";
import { OpenButton, ReadOnlyToggle, ScopeChip } from "./parts";

type Mcp = ClaudeConfig["mcp"][number];
type Plugin = ClaudeConfig["plugins"][number];
type Folder = ClaudeConfig["folders"][number];

/** The mockup's sub-heading with its quiet scope chips. */
export function SectionHead({ title }: { title: string }) {
  return <div class="v17st-sub v17sc-blk">{title}</div>;
}

/** MCP servers: the name, its kind and the scope tag (the mockup's Show button is left out). */
export function McpRows({ servers }: { servers: Mcp[] }) {
  if (servers.length === 0) return null;
  return (
    <>
      <SectionHead title="MCP servers" />
      {servers.map((server, index) => (
        <div key={index} class="v17st-row">
          <div class="v17st-rl">
            <div class="v17st-lab">
              {server.name}
              <span class="v17sc-chips">
                <ScopeChip scope={server.scope} />
              </span>
            </div>
            {server.kind !== null && <div class="v17st-desc">{server.kind}</div>}
          </div>
        </div>
      ))}
    </>
  );
}

/** Plugins: the name, a switch look that only shows on or off, and the scope tag. */
export function PluginRows({ plugins }: { plugins: Plugin[] }) {
  if (plugins.length === 0) return null;
  return (
    <>
      <SectionHead title="Plugins" />
      {plugins.map((plugin, index) => (
        <div key={index} class="v17st-row v17st-row-sm">
          <div class="v17st-rl">
            <div class="v17st-lab">
              {plugin.name}
              <span class="v17sc-chips">
                <ScopeChip scope={plugin.scope} />
              </span>
            </div>
          </div>
          <div class="v17st-ctl">
            <ReadOnlyToggle on={plugin.enabled} />
          </div>
        </div>
      ))}
    </>
  );
}

const FOLDER_TITLES: Record<string, string> = { skills: "Skills", commands: "Commands", agents: "Agents" };
const FOLDER_ORDER = ["skills", "commands", "agents"];

/** Skills, commands and agents: one row per folder, its names, and an Open folder button. */
export function FolderRows({ folders }: { folders: Folder[] }) {
  const rows = folders
    .filter((folder) => folder.kind in FOLDER_TITLES)
    .sort((a, b) => FOLDER_ORDER.indexOf(a.kind) - FOLDER_ORDER.indexOf(b.kind));
  if (rows.length === 0) return null;
  return (
    <>
      <SectionHead title="Skills, commands and agents" />
      {rows.map((folder, index) => (
        <div key={index} class="v17st-row">
          <div class="v17st-rl">
            <div class="v17st-lab">{FOLDER_TITLES[folder.kind]}</div>
            {folder.names.length > 0 && <div class="v17st-desc">{folder.names.join(", ")}</div>}
          </div>
          <div class="v17st-ctl">
            <OpenButton path={folder.path} label="Open folder" />
          </div>
        </div>
      ))}
    </>
  );
}
