/** One add-on switch on Settings > Terminal, saved in `look.terminalView` by id. */
export interface AddOn {
  id: string;
  label: string;
  desc: string;
}

export const ADD_ONS: AddOn[] = [
  {
    id: "tray",
    label: "Attachment tray",
    desc: "Files and images you drop or add, at the terminal's bottom edge.",
  },
  {
    id: "previews",
    label: "Image previews",
    desc: "The pictures you sent, on the image line and in the tray.",
  },
  {
    id: "links",
    label: "Clickable links",
    desc: "A web address opens in your browser, a file in Explorer.",
  },
  {
    id: "zoom",
    label: "Text size with Ctrl and the mouse wheel",
    desc: "Den's font only, for this session.",
  },
  {
    id: "find",
    label: "Find in this conversation",
    desc: "Opens Claude Code's transcript search.",
  },
];
