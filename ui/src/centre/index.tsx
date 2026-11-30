import { useEffect } from "preact/hooks";
import { BoxSheet } from "../box";
import { Picture } from "../picture";
import { DropVeil, Tray } from "../tray";
import { installKeys } from "../keys";
import { StartPage } from "../start";
import { useStore } from "../state/store";
import "./centre.css";
import { SessionStops } from "./stop";
import { TerminalView } from "./terminal-view";

export function Centre() {
  const tabs = useStore((s) => s.tabs);
  const selected = useStore((s) => s.selected);
  useEffect(installKeys, []);
  return (
    <div class="den-centre">
      {selected === null && <StartPage key="start" />}
      {tabs.map((id) => (
        <TerminalView key={id} id={id} visible={id === selected} />
      ))}
      {selected !== null && <SessionStops id={selected} />}
      {selected !== null && <Tray />}
      <DropVeil />
      <BoxSheet />
      <Picture />
    </div>
  );
}
