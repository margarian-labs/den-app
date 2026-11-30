import type { ComponentType } from "preact";
import { AboutPane } from "./about";
import { AccountsPane } from "./accounts";
import { AppearancePane } from "./appearance";
import { ContextPane } from "./claude/context";
import { ExtensionsPane } from "./claude/extensions";
import { FilesPane } from "./claude/files";
import { MemoryPane } from "./claude/memory";
import { PermissionsPane } from "./claude/permissions";
import { GeneralPane } from "./general";
import { NewSessionsPane } from "./newsess";
import { NotificationsPane } from "./notif";
import { ShortcutsPane } from "./shortcuts";
import { TerminalPane } from "./terminal";

/** One component per pane id (the mockup's `data-g`). */
export const PANES: Record<string, ComponentType> = {
  general: GeneralPane,
  accounts: AccountsPane,
  newsess: NewSessionsPane,
  appearance: AppearancePane,
  terminal: TerminalPane,
  notif: NotificationsPane,
  shortcuts: ShortcutsPane,
  context: ContextPane,
  permissions: PermissionsPane,
  memory: MemoryPane,
  extensions: ExtensionsPane,
  files: FilesPane,
  about: AboutPane,
};
