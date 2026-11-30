/** Every terminal add-on Den installs; other parts of slice 8 push theirs here. */
import type { Addon } from "./addons";
import { links } from "./links";
import { previews } from "./previews";
import { zoom } from "./zoom";

export const ADDONS: Addon[] = [links, zoom, previews];
