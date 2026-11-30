import { saveSettings, setLook } from "../../state/actions";
import { useStore } from "../../state/store";
import { Row, SubHead, Toggle } from "../kit";
import { claudeThemeFor, THEMES } from "./data";
import { press } from "./press";

/** The Theme section: the 8 preview tiles, the match switch and the Claude Code theme switch. */
export function ThemeSection() {
  const theme = useStore((s) => s.look.theme) ?? "dark";
  const match = useStore((s) => s.look.matchDen) ?? false;
  const follows = useStore((s) => s.look.claudeThemeFollows) ?? true;

  const pick = (id: string): void => {
    if (id === theme) return;
    setLook({ theme: id });
    if (follows) void saveSettings({ terminal: { claudeTheme: claudeThemeFor(id) } });
  };

  const setFollows = (on: boolean): void => {
    setLook({ claudeThemeFollows: on });
    void saveSettings({ terminal: { claudeTheme: on ? claudeThemeFor(theme) : null } });
  };

  return (
    <>
      <SubHead title="Theme" />
      <div class="v17st-themes">
        {THEMES.map((t) => {
          const on = t.id === theme;
          return (
            <span
              key={t.id}
              class={"v17st-theme-tile" + (on ? " v17st-tton" : "")}
              data-den-keep=""
              style={{ "--tp": t.tp, "--tr": t.tr, "--tx": t.tx }}
              tabindex={0}
              role="button"
              aria-pressed={on ? "true" : "false"}
              onClick={() => pick(t.id)}
              onKeyDown={press(() => pick(t.id))}
            >
              <span class="v17st-tmw">
                <i />
                <i />
              </span>
              <span class="v17st-tname">{t.name}</span>
            </span>
          );
        })}
      </div>
      <Row label="Match the Den colour to the theme" desc="Off: Den suggests. On: it switches by itself, with Undo.">
        <Toggle on={match} onChange={(on) => setLook({ matchDen: on })} label="Match the Den colour to the theme" />
      </Row>
      <Row label="Claude Code's theme follows the app theme" desc="Only in Den's sessions. Your own terminal keeps its theme.">
        <Toggle on={follows} onChange={setFollows} label="Claude Code's theme follows the app theme" />
      </Row>
    </>
  );
}
