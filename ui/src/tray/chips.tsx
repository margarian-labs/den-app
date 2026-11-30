import type { TrayFile } from "../state/store";

export const lastPart = (path: string): string => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

export const imageOf = (path: string): boolean => /\.(png|jpg|jpeg|gif|webp)$/i.test(path);

/** The file thumbnail, copied from v1-interactive.html (w21, the tray's chips). */
function FileIcon() {
  return (
    <svg viewBox="0 0 34 24" aria-hidden="true">
      <rect width="34" height="24" rx="4" fill="#232323" />
      <rect x="8" y="5" width="18" height="14" rx="2" fill="#3a3a3a" />
      <path d="M11 9h12M11 12h12M11 15h8" stroke="#999999" stroke-width="1.2" stroke-linecap="round" />
    </svg>
  );
}

/** The picture thumbnail, copied from v1-interactive.html (w21). */
function ImageIcon() {
  return (
    <svg viewBox="0 0 34 24" aria-hidden="true">
      <rect width="34" height="24" rx="4" fill="#232323" />
      <circle cx="10" cy="8.5" r="2.4" fill="#FFC107" />
      <path d="M2 19l9-7 6 4.5L24 12l8 6v2H2z" fill="#505050" />
    </svg>
  );
}

export function Chip({ file, onType, onRemove }: { file: TrayFile; onType: () => void; onRemove: () => void }) {
  return (
    <span class="v17ft-chip" title={`${file.path} - click to type it again`} onClick={onType}>
      {file.image ? <ImageIcon /> : <FileIcon />}
      <span class="ix-ft-tray-nm">{lastPart(file.path)}</span>
      <span
        class="v17ft-chip-x"
        title="Take it off the tray. Your prompt keeps its text."
        onClick={(event) => {
          event.stopPropagation();
          onRemove();
        }}
      >
        {"\u00D7"}
      </span>
    </span>
  );
}
