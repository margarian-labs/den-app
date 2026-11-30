import { build } from "esbuild";
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));
const at = (p) => root + p;
const bundle = (entry, outfile) =>
  build({
    entryPoints: [at(entry)],
    outfile: at(outfile),
    bundle: true,
    format: "iife",
    platform: "browser",
    target: "chrome120",
    jsx: "automatic",
    jsxImportSource: "preact",
    loader: { ".svg": "text" },
    minify: false,
    logLevel: "warning",
  });
const copyIfPresent = (from, to) => existsSync(at(from)) && cpSync(at(from), at(to));

try {
  rmSync(at("dist"), { recursive: true, force: true });
  mkdirSync(at("dist/dev"), { recursive: true });
  await bundle(existsSync(at("src/main.tsx")) ? "src/main.tsx" : "src/main.ts", "dist/main.js");
  await bundle("dev/baseline.js", "dist/dev/baseline.js");
  if (existsSync(at("dev/panel.ts"))) await bundle("dev/panel.ts", "dist/dev/panel.js");
  if (existsSync(at("dev/fake-core.ts"))) await bundle("dev/fake-core.ts", "dist/dev/fake-core.js");
  cpSync(at("dev/baseline.html"), at("dist/dev/baseline.html"));
  copyIfPresent("dev/index.html", "dist/dev/index.html");
  copyIfPresent("dev/panel.css", "dist/dev/panel.css");
  copyIfPresent("dev/app.html", "dist/dev/app.html");
  cpSync(at("node_modules/@xterm/xterm/css/xterm.css"), at("dist/dev/xterm.css"));
  cpSync(at("node_modules/@xterm/xterm/css/xterm.css"), at("dist/xterm.css"));
  cpSync(at("index.html"), at("dist/index.html"));
} catch (error) {
  console.error(error);
  process.exit(1);
}
