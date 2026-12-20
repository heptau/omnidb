// Minimal Chrome DevTools Protocol client (browser-level websocket, flattened sessions).
export class CDP {
  constructor(ws) { this.ws = ws; this.id = 0; this.pending = new Map(); this.listeners = [];
    ws.onmessage = (e) => { const m = JSON.parse(e.data);
      if (m.id && this.pending.has(m.id)) { const {res, rej} = this.pending.get(m.id); this.pending.delete(m.id); m.error ? rej(new Error(m.error.message)) : res(m.result) }
      else this.listeners.forEach(l => l(m)) } }
  static async connect(port) {
    const v = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
    const ws = new WebSocket(v.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r); return new CDP(ws) }
  send(method, params = {}, sessionId) { const id = ++this.id;
    return new Promise((res, rej) => { this.pending.set(id, {res, rej}); this.ws.send(JSON.stringify({id, method, params, sessionId})) }) }
  on(fn) { this.listeners.push(fn) }
  async newPage(ctx) {
    const {targetId} = await this.send('Target.createTarget', {url: 'about:blank', browserContextId: ctx});
    const {sessionId} = await this.send('Target.attachToTarget', {targetId, flatten: true});
    await this.send('Emulation.setFocusEmulationEnabled', {enabled: true}, sessionId); await this.send('Page.enable', {}, sessionId); await this.send('Runtime.enable', {}, sessionId); await this.send('Page.bringToFront', {}, sessionId);
    const pg = new Page(this, sessionId); pg.targetId = targetId; return pg }
}
export class Page {
  constructor(c, s) { this.c = c; this.s = s; this.dialogs = []; this.errors = [];
    c.on(m => { if (m.sessionId !== s) return;
      if (m.method === 'Page.javascriptDialogOpening') { this.dialogs.push(m.params.type + ': ' + m.params.message); c.send('Page.handleJavaScriptDialog', {accept: true}, s) }
      if (m.method === 'Runtime.exceptionThrown') this.errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
      if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') this.errors.push(m.params.args.map(a => a.value ?? a.description).join(' ')) }) }
  async goto(url) { const p = new Promise(r => { const f = m => { if (m.sessionId === this.s && m.method === 'Page.loadEventFired') r() }; this.c.on(f) });
    const nav = await this.c.send('Page.navigate', {url}, this.s); if (nav.errorText) console.log('   navigate error', url, nav.errorText); await p; await sleep(300) }
  async eval(expr) { const r = await this.c.send('Runtime.evaluate', {expression: expr, awaitPromise: true, returnByValue: true}, this.s);
    if (r.exceptionDetails) throw new Error('eval: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text) + '\n' + expr.slice(0, 200)); return r.result.value }
  async waitFor(expr, ms = 15000) { const t0 = Date.now(); for (;;) { try { const v = await this.eval(expr); if (v) return v } catch {} if (Date.now() - t0 > ms) throw new Error('timeout waiting for: ' + expr); await sleep(150) } }
  async initScript(src) { await this.c.send('Page.addScriptToEvaluateOnNewDocument', {source: src}, this.s) }
  async close() { await this.c.send('Target.closeTarget', {targetId: this.targetId}) }
  async front() { await this.c.send('Page.bringToFront', {}, this.s) }
  async url() { return this.eval('location.href') }
  async authenticator() { await this.c.send('WebAuthn.enable', {enableUI: false}, this.s);
    const r = await this.c.send('WebAuthn.addVirtualAuthenticator', {options: {protocol: 'ctap2', ctap2Version: 'ctap2_1', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true}}, this.s);
    this.authId = r.authenticatorId; return r.authenticatorId }
  async credentials() { return (await this.c.send('WebAuthn.getCredentials', {authenticatorId: this.authId}, this.s)).credentials }
}
export const sleep = ms => new Promise(r => setTimeout(r, ms));
let n = 0, failed = 0;
export function check(name, ok, extra = '') { n++; if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '  ' + extra}`) }
export const summary = () => { console.log(`\n${n - failed}/${n} passed`); return failed }
