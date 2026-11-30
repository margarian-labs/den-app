import { setState } from "../state/store";
import { NAV, type NavItem } from "./tabs";

function NavEntry({ nav, on, pick }: { nav: NavItem; on: boolean; pick: (id: string) => void }) {
  return (
    <div
      class={"v17st-ni" + (nav.inside ? " v17sc-in" : "") + (on ? " v17st-non" : "")}
      data-g={nav.id}
      tabindex={0}
      onClick={() => pick(nav.id)}
      onKeyDown={(event: KeyboardEvent) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          pick(nav.id);
        }
      }}
    >
      <span class="v17st-ni-ico">{nav.icon}</span>
      {nav.label}
    </div>
  );
}

/** The dialog's left nav: the pane items in order, with the CLAUDE CODE heading before Context. */
export function Nav({ pane }: { pane: string }) {
  const pick = (id: string): void => setState({ overlay: { kind: "settings", pane: id } });
  const top = NAV.filter((nav) => !nav.inside && nav.id !== "about");
  const claude = NAV.filter((nav) => nav.inside);
  const about = NAV.find((nav) => nav.id === "about");
  return (
    <nav class="v17st-nav">
      <div class="v17st-title">Settings</div>
      {top.map((nav) => (
        <NavEntry key={nav.id} nav={nav} on={nav.id === pane} pick={pick} />
      ))}
      <div class="v17sc-nh">CLAUDE CODE</div>
      {claude.map((nav) => (
        <NavEntry key={nav.id} nav={nav} on={nav.id === pane} pick={pick} />
      ))}
      {about && <NavEntry nav={about} on={about.id === pane} pick={pick} />}
    </nav>
  );
}
