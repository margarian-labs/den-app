import fs from 'fs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function attach(port, { match, timeoutMs = 15000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let target = null;
  for (;;) {
    try {
      const r = await fetch('http://127.0.0.1:' + port + '/json/list');
      const list = await r.json();
      target = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl && (!match || t.url.includes(match)));
    } catch {}
    if (target) break;
    if (Date.now() >= deadline) {
      throw new Error('attach: no page target on port ' + port + (match ? ' with a url containing ' + JSON.stringify(match) : '') + ' within ' + timeoutMs + ' ms');
    }
    await sleep(200);
  }

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.addEventListener('open', () => res(), { once: true });
    ws.addEventListener('error', () => rej(new Error('attach: could not open ' + target.webSocketDebuggerUrl)), { once: true });
  });

  let id = 0;
  const pending = new Map();
  const handlers = new Map();
  let closed = false;
  let closeWaiters = [];

  const settleClose = () => {
    closed = true;
    for (const p of pending.values()) p.rej(new Error('socket closed'));
    pending.clear();
    for (const res of closeWaiters) res();
    closeWaiters = [];
  };

  ws.addEventListener('close', settleClose);
  ws.addEventListener('message', (m) => {
    const d = JSON.parse(m.data);
    if (d.id !== undefined && pending.has(d.id)) {
      const p = pending.get(d.id);
      pending.delete(d.id);
      d.error ? p.rej(new Error(JSON.stringify(d.error))) : p.res(d.result);
    } else if (d.method) {
      for (const h of handlers.get(d.method) || []) h(d.params);
    }
  });

  function send(method, params = {}) {
    if (closed || ws.readyState !== WebSocket.OPEN) return Promise.reject(new Error('socket closed'));
    return new Promise((res, rej) => {
      const i = ++id;
      pending.set(i, { res, rej });
      try {
        ws.send(JSON.stringify({ id: i, method, params }));
      } catch (e) {
        pending.delete(i);
        rej(new Error('socket closed'));
      }
    });
  }

  function on(event, handler) {
    if (!handlers.has(event)) handlers.set(event, []);
    handlers.get(event).push(handler);
  }

  async function evaluate(expression) {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception && r.exceptionDetails.exception.description || r.exceptionDetails.text);
    return r.result.value;
  }

  async function waitFor(expression, { timeoutMs: waitMs = 10000, everyMs = 100 } = {}) {
    const end = Date.now() + waitMs;
    for (;;) {
      const value = await evaluate(expression);
      if (value) return value;
      if (Date.now() >= end) throw new Error('waitFor: ' + expression + ' stayed ' + JSON.stringify(value) + ' for ' + waitMs + ' ms');
      await sleep(everyMs);
    }
  }

  async function key(keyName, code, keyCode, { modifiers = 0, text } = {}) {
    const ev = { key: keyName, code, windowsVirtualKeyCode: keyCode, modifiers };
    await send('Input.dispatchKeyEvent', { type: text === undefined ? 'rawKeyDown' : 'keyDown', text, ...ev });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...ev });
  }

  async function type(text) {
    await send('Input.insertText', { text });
  }

  async function paste(text) {
    await send('Input.insertText', { text });
  }

  async function screenshot(file) {
    const r = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
  }

  function close() {
    if (closed || ws.readyState === WebSocket.CLOSED) return Promise.resolve();
    return new Promise((res) => {
      closeWaiters.push(res);
      ws.close();
    });
  }

  await send('Page.enable');
  await send('Runtime.enable');

  return { send, on, evaluate, close, waitFor, key, type, paste, screenshot };
}
