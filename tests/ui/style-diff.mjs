import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { APP_PAGE, collectErrors, launchEdge, navigate, parseSize, safeExpression, sleep, toUrl } from './shot.mjs';
import { attach } from '../cdp.mjs';

const DEFAULT_OUT = process.env.DEN_OUT || path.join(os.tmpdir(), 'den-checks');
const DEFAULT_PROPS = [
  'font-family', 'font-size', 'font-weight', 'line-height', 'letter-spacing', 'color', 'background-color',
  'border-top-color', 'border-radius', 'padding', 'gap', 'height',
];

function splitSelectors(text) {
  const parts = [];
  let depth = 0;
  let current = '';
  for (const ch of text) {
    if (ch === '(' || ch === '[') depth++;
    if (ch === ')' || ch === ']') depth--;
    if (ch === ',' && depth === 0) {
      parts.push(current.trim());
      current = '';
    } else current += ch;
  }
  parts.push(current.trim());
  return parts.filter(Boolean);
}

const expandProps = (list) => list.flatMap((p) => (p === 'padding' ? ['padding-top', 'padding-right', 'padding-bottom', 'padding-left'] : [p]));

async function measure(page, selectors, props) {
  const script = `((selectors, props) => {
    const half = (n) => Math.round(n * 2) / 2;
    const out = {};
    for (const sel of selectors) {
      let el = null;
      try { el = document.querySelector(sel); } catch (e) { out[sel] = { error: String(e.message) }; continue; }
      if (!el) { out[sel] = null; continue; }
      const cs = getComputedStyle(el);
      const box = el.getBoundingClientRect();
      const values = {};
      for (const p of props) values[p] = p === 'height' ? String(half(box.height)) : p === 'width' ? String(half(box.width)) : cs.getPropertyValue(p);
      out[sel] = values;
    }
    return out;
  })(${JSON.stringify(selectors)}, ${JSON.stringify(props)})`;
  return page.evaluate(script);
}

async function main() {
  const { values } = parseArgs({
    options: {
      mock: { type: 'string' },
      app: { type: 'string' },
      sel: { type: 'string' },
      props: { type: 'string' },
      size: { type: 'string', default: '1600x1000' },
      out: { type: 'string', default: DEFAULT_OUT },
    },
  });
  if (!values.mock || !values.app || !values.sel) {
    console.error('usage: node tests/ui/style-diff.mjs --mock "<mockup html path>?<query>" --app <scenario> --sel ".a,.b" [--props "font-size,color,..."] [--size 1600x1000]');
    process.exit(2);
  }
  const size = parseSize(values.size);
  const selectors = splitSelectors(values.sel);
  const props = expandProps(values.props ? values.props.split(',').map((p) => p.trim()).filter(Boolean) : DEFAULT_PROPS);
  const errors = [];
  let edge = null;
  let page = null;
  let mock = null;
  let app = null;
  let note = null;
  try {
    edge = await launchEdge(values.out, size);
    page = await attach(edge.port);
    collectErrors(page, errors);
    await navigate(page, toUrl(values.mock), size.width, size.height);
    await sleep(800);
    mock = await measure(page, selectors, props);
    await navigate(page, toUrl(APP_PAGE) + '?fake=' + encodeURIComponent(values.app), size.width, size.height);
    try {
      await page.waitFor(safeExpression('window.denReady === true'), { timeoutMs: 3000 });
    } catch {
      note = 'app: window.denReady never became true, measured anyway';
    }
    await sleep(300);
    app = await measure(page, selectors, props);
  } catch (error) {
    console.error('style-diff failed: ' + (error && error.message ? error.message : String(error)));
  } finally {
    if (page) await Promise.race([page.close().catch(() => {}), sleep(1000)]);
    if (edge) await edge.stop();
  }
  if (!mock || !app) process.exit(2);

  const diffs = [];
  for (const sel of selectors) {
    const m = mock[sel];
    const a = app[sel];
    if (!m || !a || m.error || a.error) {
      diffs.push([sel, '(element)', m ? (m.error ? 'error: ' + m.error : 'found') : 'MISSING', a ? (a.error ? 'error: ' + a.error : 'found') : 'MISSING']);
      continue;
    }
    for (const p of props) if (m[p] !== a[p]) diffs.push([sel, p, m[p], a[p]]);
  }
  if (note) console.error(note);
  if (errors.length > 0) console.error('page errors:\n  ' + errors.join('\n  '));
  if (diffs.length === 0) {
    console.log('no differences for ' + selectors.length + ' selector(s)');
    return;
  }
  const head = ['selector', 'property', 'mock', 'app'];
  const widths = head.map((h, i) => Math.max(h.length, ...diffs.map((r) => String(r[i]).length)));
  const line = (r) => r.map((c, i) => String(c).padEnd(widths[i])).join('  ');
  console.log(line(head));
  console.log(widths.map((w) => '-'.repeat(w)).join('  '));
  diffs.forEach((r) => console.log(line(r)));
  console.log(diffs.length + ' difference(s)');
  process.exitCode = 1;
}

await main();
