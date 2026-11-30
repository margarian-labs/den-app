import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";

const requested = Number(new URLSearchParams(location.search).get("n"));
const n = requested === 6 ? 6 : 1;
const LINES = 5000;
const CHUNK = 500;
const COLORS = [31, 32, 34];

const grid = document.getElementById("grid");
for (const el of [document.documentElement, document.body]) {
  Object.assign(el.style, { margin: "0", height: "100%", background: "#1e1e1e", overflow: "hidden" });
}
Object.assign(grid.style, {
  display: "grid",
  gridTemplateColumns: `repeat(${n === 6 ? 3 : 1}, 1fr)`,
  gridAutoRows: "1fr",
  width: "100%",
  height: "100%",
});

function line(t, i) {
  const color = COLORS[i % 3];
  const bold = i % 20 === 0 ? "1;" : "";
  const filler = "lorem ipsum dolor sit amet ".repeat(5 + ((i * 7 + t) % 4));
  return `\x1b[${bold}${color}m[${t}:${String(i).padStart(5, "0")}]\x1b[0m ${filler}value=${(i * 2654435761 + t) % 100000}\r\n`;
}

function fill(term, t) {
  return new Promise((resolve) => {
    let next = 0;
    const step = () => {
      if (next >= LINES) return resolve();
      let text = "";
      for (const end = next + CHUNK; next < end; next++) text += line(t, next);
      term.write(text, step);
    };
    step();
  });
}

const jobs = [];
for (let t = 0; t < n; t++) {
  const cell = document.createElement("div");
  Object.assign(cell.style, { overflow: "hidden", minWidth: "0", minHeight: "0" });
  grid.appendChild(cell);
  const term = new Terminal({ cols: 100, rows: 30, scrollback: 5000, allowProposedApi: false });
  if (n === 1) {
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(cell);
    fit.fit();
  } else {
    term.open(cell);
  }
  jobs.push(fill(term, t));
}

Promise.all(jobs).then(() => {
  document.title = `baseline ready n=${n}`;
});
