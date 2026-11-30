import type { JSX } from "preact";

/** One nav item: the icon (the mockup's svg) and the label. */
export interface NavItem {
  id: string;
  label: string;
  icon: JSX.Element;
  inside: boolean;
}

const svg = (children: JSX.Element): JSX.Element => (
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    {children}
  </svg>
);

export const NAV: NavItem[] = [
  {
    id: "general",
    label: "General",
    inside: false,
    icon: svg(
      <>
        <path d="M2.5 4.5h7M12.5 4.5h1M2.5 11.5h1M6.5 11.5h7" />
        <circle cx="11" cy="4.5" r="1.5" />
        <circle cx="5" cy="11.5" r="1.5" />
      </>,
    ),
  },
  {
    id: "accounts",
    label: "Accounts",
    inside: false,
    icon: svg(
      <>
        <circle cx="8" cy="5.5" r="2.7" />
        <path d="M2.8 13.5c.7-2.5 2.8-3.8 5.2-3.8s4.5 1.3 5.2 3.8" />
      </>,
    ),
  },
  {
    id: "newsess",
    label: "New sessions",
    inside: false,
    icon: svg(
      <>
        <rect x="2.5" y="2.5" width="11" height="11" rx="2.2" />
        <path d="M8 5.5v5M5.5 8h5" />
      </>,
    ),
  },
  {
    id: "appearance",
    label: "Appearance",
    inside: false,
    icon: svg(
      <>
        <rect x="2" y="3" width="12" height="9" rx="1.6" />
        <path d="M5.5 14h5M8 12v2" />
      </>,
    ),
  },
  {
    id: "terminal",
    label: "Terminal",
    inside: false,
    icon: svg(
      <>
        <rect x="2" y="3" width="12" height="10" rx="1.8" />
        <path d="M4.8 6.6 6.8 8.4 4.8 10.2M8.4 10.4h2.8" />
      </>,
    ),
  },
  {
    id: "notif",
    label: "Notifications",
    inside: false,
    icon: svg(
      <>
        <path d="M8 1.8a4.2 4.2 0 0 0-4.2 4.2v2.6L2.5 11h11l-1.3-2.4V6A4.2 4.2 0 0 0 8 1.8Z" />
        <path d="M6.4 13.2a1.7 1.7 0 0 0 3.2 0" />
      </>,
    ),
  },
  {
    id: "shortcuts",
    label: "Shortcuts",
    inside: false,
    icon: svg(
      <>
        <rect x="1.8" y="4" width="12.4" height="8" rx="1.6" />
        <path d="M4.5 6.6h.01M7 6.6h.01M9.5 6.6h.01M12 6.6h.01M5 9.4h6" />
      </>,
    ),
  },
  {
    id: "context",
    label: "Context",
    inside: true,
    icon: svg(<path d="M2.5 4h11M2.5 8h11M2.5 12h6.5" />),
  },
  {
    id: "permissions",
    label: "Permissions",
    inside: true,
    icon: svg(
      <>
        <path d="M8 1.8 3 3.6v4c0 3 2 5 5 6.6 3-1.6 5-3.6 5-6.6v-4Z" />
        <path d="m5.8 8 1.6 1.6 3-3" />
      </>,
    ),
  },
  {
    id: "memory",
    label: "Memory",
    inside: true,
    icon: svg(
      <>
        <path d="M3.5 2.5h7l2 2v9h-9Z" />
        <path d="M6 7h4M6 10h4" />
      </>,
    ),
  },
  {
    id: "extensions",
    label: "Extensions",
    inside: true,
    icon: svg(
      <>
        <path d="M6 2.5v2.2M10 2.5v2.2" />
        <rect x="4" y="4.7" width="8" height="4.6" rx="1.5" />
        <path d="M8 9.3v2.4a1.8 1.8 0 0 1-1.8 1.8H5" />
      </>,
    ),
  },
  {
    id: "files",
    label: "Files",
    inside: true,
    icon: svg(
      <>
        <path d="M2 11.5V4.5A1.5 1.5 0 0 1 3.5 3h2.6l1.4 1.6h5A1.5 1.5 0 0 1 14 6.1V11.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5Z" />
        <path d="M5 9h6" />
      </>,
    ),
  },
  {
    id: "about",
    label: "About",
    inside: false,
    icon: svg(
      <>
        <circle cx="8" cy="8" r="6" />
        <path d="M8 7.3v3.6M8 5.1h.01" />
      </>,
    ),
  },
];
