import { PaneHead } from "../kit";
import "./appearance.css";
import { LogoSection } from "./dens";
import { FontRows } from "./fonts";
import { PersonalityRow } from "./logo";
import { ScaleRow } from "./scale";
import { SidebarsSection } from "./sidebars";
import { StatusSection } from "./status";
import { ThemeSection } from "./theme";

/** Settings > Appearance: theme, colours, size, fonts and logo. */
export function AppearancePane() {
  return (
    <>
      <PaneHead title="Appearance" desc="Theme, colours, size, fonts and logo." />
      <ThemeSection />
      <ScaleRow />
      <FontRows />
      <StatusSection />
      <LogoSection />
      <PersonalityRow />
      <SidebarsSection />
    </>
  );
}
