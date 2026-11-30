import { PaneHead } from "../../kit";
import { HookRows } from "./hooks";
import { FolderRows, McpRows, PluginRows } from "./sections";
import { useConfig } from "./useConfig";
import "./extensions.css";

/** Settings > Extensions: MCP servers, plugins, skills, commands, agents and hooks. */
export function ExtensionsPane() {
  const { config, error } = useConfig();
  return (
    <>
      <PaneHead title="Extensions" desc="MCP servers, plugins, skills, agents and hooks." />
      {error !== null && <div class="v17st-note den-extensions-error">{error}</div>}
      {config !== null && (
        <>
          <McpRows servers={config.mcp} />
          <PluginRows plugins={config.plugins} />
          <FolderRows folders={config.folders} />
          <HookRows hooks={config.hooks} />
          {config.hooks.length > 0 && (
            <div class="v17st-note">Read only here. Den adds its own hooks through --settings; yours keep working.</div>
          )}
        </>
      )}
    </>
  );
}
