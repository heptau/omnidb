import { spawn, execFileSync } from 'node:child_process';
import https from 'node:https'; import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os';
import { CDP, sleep, check, summary } from './cdp.mjs';

// End-to-end test of passkey sign-in against Chrome's virtual authenticator.
//
//   node e2e/passkeys.mjs            (from go-server/; needs Go, openssl and Chrome)
//
// Env: CHROME=/path/to/chrome, OMNIDB_BIN=/path/to/prebuilt omnidb-server.
// Everything (data dir, Chrome profile, TLS cert, binary) lives in a fresh temp dir; ~/.omnidb is never touched.
const SRC = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'omnidb-e2e-'));
const HOME = path.join(DIR, 'home'); const PROFILE = path.join(DIR, 'profile'); fs.mkdirSync(HOME); fs.mkdirSync(PROFILE);
const PW = 'e2e-admin-pw-1';
const CHROME = process.env.CHROME || ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => fs.existsSync(p));
if (!CHROME) { console.error('Chrome not found; set CHROME=/path/to/chrome'); process.exit(2) }
const BIN = process.env.OMNIDB_BIN || path.join(DIR, 'omnidb-server');
if (!process.env.OMNIDB_BIN) execFileSync('go', ['build', '-o', BIN, '.'], { cwd: SRC, stdio: 'inherit' });
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', path.join(DIR, 'key.pem'), '-out', path.join(DIR, 'cert.pem'),
  '-subj', '/CN=omnidb.test', '-days', '2', '-addext', 'subjectAltName=DNS:omnidb.test'], { stdio: 'ignore' });
const procs = [];
const cleanup = () => { procs.forEach(p => { try { p.kill() } catch {} }); try { fs.rmSync(DIR, { recursive: true, force: true }) } catch {} };
process.on('exit', cleanup);

execFileSync(BIN, ['--set-password', 'admin', '-d', HOME], { input: PW + '\n', stdio: ['pipe', 'ignore', 'ignore'] });
const server = spawn(BIN, ['-p', '18765', '-d', HOME], { stdio: 'ignore' }); procs.push(server);

// TLS reverse proxies mimicking the documented nginx config (Host rewritten to localhost:PORT).
const tls = { key: fs.readFileSync(path.join(DIR, 'key.pem')), cert: fs.readFileSync(path.join(DIR, 'cert.pem')) };
function proxy(port, forwardHost) {
  https.createServer(tls, (req, res) => {
    const h = { ...req.headers, host: 'localhost:18765', 'x-forwarded-proto': 'https' };
    if (forwardHost) h['x-forwarded-host'] = req.headers.host;
    const up = http.request({ host: '127.0.0.1', port: 18765, path: req.url, method: req.method, headers: h }, r => { res.writeHead(r.statusCode, r.headers); r.pipe(res) });
    up.on('error', () => res.writeHead(502).end()); req.pipe(up);
  }).listen(port);
}
proxy(18443, false); proxy(18444, true);

const chrome = spawn(CHROME, [
  '--headless=new', '--no-sandbox', '--remote-debugging-port=9333', `--user-data-dir=${PROFILE}`, '--no-first-run', '--no-default-browser-check',
  '--ignore-certificate-errors', '--host-resolver-rules=MAP omnidb.test 127.0.0.1', 'about:blank'], { stdio: 'ignore' }); procs.push(chrome);
for (let i = 0; i < 50; i++) { try { await fetch('http://127.0.0.1:9333/json/version'); break } catch { await sleep(200) } }
for (let i = 0; i < 50; i++) { try { await fetch('http://localhost:18765/omnidb_login/'); break } catch { await sleep(200) } }
const cdp = await CDP.connect(9333);

const ctx = async () => (await cdp.send('Target.createBrowserContext', { disposeOnDetach: true })).browserContextId;
const POST = (p, o) => `(async()=>{const c=document.cookie.split('; ').find(x=>x.startsWith('omnidb_csrftoken='));const r=await fetch('${p}',{method:'POST',body:new URLSearchParams({data:JSON.stringify(${JSON.stringify(o)})}),headers:{'X-CSRFToken':c?c.split('=')[1]:''}});return await r.json()})()`;
async function uiLogin(page, base, user, pw) {
  await page.goto(base + '/omnidb_login/');
  await page.waitFor(`!!document.getElementById('txt_user')`);
  await page.eval(`(()=>{const u=document.getElementById('txt_user'),p=document.getElementById('txt_pwd');u.value=${JSON.stringify(user)};p.value=${JSON.stringify(pw)};document.getElementById('bt_sign_in').click()})()`);
  await page.waitFor(`location.pathname.startsWith('/workspace')`);
  await page.waitFor(`!!window.switchSection`);
}
const openPasskeysPane = page => page.eval(`(()=>{window.switchSection('settings');window.selectSettingsCategory('passkeys');window.loadPasskeysPane?.();document.getElementById('settings_category_passkeys').click()})()`);
const rows = page => page.eval(`document.querySelectorAll('#passkeys_list_body tr').length`);
const hasModal = page => page.eval(`!!document.querySelector('.modal.show')`);

try {
  // ---- 1. Registration (Settings > Passkeys) -------------------------------------------------
  console.log('\n# 1. Registration');
  const admin = await cdp.newPage(await ctx()); await admin.authenticator();
  const L = 'http://localhost:18765';
  await uiLogin(admin, L, 'admin', PW);
  check('admin signs in with the password (no passkey yet)', true);
  await admin.waitFor(`!!document.querySelector('.modal.show')`, 8000).catch(() => {});
  check('"add a passkey" prompt appears', await hasModal(admin));
  await admin.eval(`document.getElementById('modal_message_cancel').click()`); await sleep(800);
  await admin.goto(L + '/workspace/'); await admin.waitFor(`!!window.switchSection`); await sleep(2500);
  check('prompt does not return after Cancel + reload', !(await hasModal(admin)));

  await openPasskeysPane(admin); await sleep(500);
  await admin.eval(`document.getElementById('passkeys_name').value='Laptop';document.getElementById('button_add_passkey').click()`);
  await admin.waitFor(`document.querySelectorAll('#passkeys_list_body tr').length===1`).catch(() => {});
  check('passkey registered and listed', (await rows(admin)) === 1, 'rows=' + await rows(admin));
  check('list row shows the name', await admin.eval(`document.querySelector('#passkeys_list_body tr td').textContent==='Laptop'`));
  check('virtual authenticator holds one credential', (await admin.credentials()).length === 1);
  check('last used shows "never" yet', await admin.eval(`document.querySelectorAll('#passkeys_list_body tr td')[2].textContent.length>0`));

  await admin.eval(`document.getElementById('button_add_passkey').click()`); await sleep(2500);
  await admin.eval(`document.querySelector('#modal_message_ok')?.click()`);
  check('registering the same authenticator again adds no duplicate', (await rows(admin)) === 1, 'rows=' + await rows(admin));
  await sleep(500);

  // ---- 2. Sign-in and enforcement ------------------------------------------------------------
  console.log('\n# 2. Sign-in and enforcement');
  await admin.eval(`fetch('/logout/')`); await sleep(500); await admin.goto(L + '/omnidb_login/');
  await admin.waitFor(`location.pathname.startsWith('/workspace')`).catch(() => {});
  check('autofill (conditional UI): login page signs in with the passkey by itself', (await admin.url()).includes('/workspace'), await admin.url());
  // From here on switch the background request off so the explicit button path is tested on its own.
  await admin.initScript(`PublicKeyCredential.isConditionalMediationAvailable = async () => false`);
  await admin.waitFor(`!!window.switchSection`);
  await admin.eval(`fetch('/logout/')`); await sleep(500); await admin.goto(L + '/omnidb_login/'); await sleep(1500);
  check('with autofill off the login page stays put', (await admin.url()).includes('omnidb_login'), await admin.url());
  await admin.waitFor(`!!document.getElementById('bt_passkey_sign_in')`); await sleep(2500);
  const good = await admin.eval(POST('/sign_in/', { p_username: 'admin', p_pwd: PW }));
  check('correct password for an enforced account is refused (-3)', good.v_data === -3, JSON.stringify(good));
  const bad = await admin.eval(POST('/sign_in/', { p_username: 'admin', p_pwd: 'nope' }));
  check('wrong password still gets the generic failure (-1)', bad.v_data === -1, JSON.stringify(bad));
  check('passkey button is visible', await admin.eval(`getComputedStyle(document.getElementById('bt_passkey_sign_in')).display!=='none'`));
  await admin.eval(`document.getElementById('bt_passkey_sign_in').click()`);
  await admin.waitFor(`location.pathname.startsWith('/workspace')`).catch(() => {});
  check('"Sign in with a passkey" signs in with no typing', (await admin.url()).includes('/workspace'), await admin.url());
  const cred = (await admin.credentials())[0];
  check('authenticator sign count increased', cred.signCount >= 1, 'signCount=' + cred.signCount);
  await admin.waitFor(`!!window.switchSection`); await openPasskeysPane(admin); await sleep(1200);
  check('"last used" is filled in', await admin.eval(`document.querySelectorAll('#passkeys_list_body tr td')[2].textContent!==''`));
  check('conditional-UI request alone caused no page errors', admin.errors.filter(e => !/ERR_CONNECTION|favicon/.test(e)).length === 0, admin.errors.join(' | '));

  // Removing a passkey (confirm dialog), then re-adding.
  await admin.eval(`document.querySelector('#passkeys_list_body button').click()`); await sleep(500);
  await admin.eval(`document.getElementById('modal_message_ok').click()`);
  await admin.waitFor(`document.querySelectorAll('#passkeys_list_body tr').length===0`).catch(() => {});
    check('removing the only passkey empties the list', (await rows(admin)) === 0);
  await admin.eval(`document.getElementById('passkeys_name').value='Again';document.getElementById('button_add_passkey').click()`);
  await admin.waitFor(`document.querySelectorAll('#passkeys_list_body tr').length===1`).catch(() => {});
  check('a passkey can be added again afterwards', (await rows(admin)) === 1);

  // ---- 3. Administration ---------------------------------------------------------------------
  console.log('\n# 3. Administration');
  const nu = await admin.eval(`(async()=>{const c=document.cookie.split('; ').find(x=>x.startsWith('omnidb_csrftoken='));const r=await fetch('/new_user/',{method:'POST',body:new URLSearchParams({data:JSON.stringify({p_data:[['bob','bob-pass-12345']]})}),headers:{'X-CSRFToken':c.split('=')[1]}});return r.json()})()`);
  check('user bob created', !nu.v_error, JSON.stringify(nu));
  const bobPage = await cdp.newPage(await ctx()); await bobPage.authenticator();
  await uiLogin(bobPage, L, 'bob', 'bob-pass-12345');
  await bobPage.waitFor(`!!document.querySelector('.modal.show')`, 8000).catch(() => {});
  check('bob (no passkey) signs in with the password and is offered one', await hasModal(bobPage));
  await bobPage.eval(`document.getElementById('modal_message_ok').click()`); await sleep(800);
  await bobPage.waitFor(`document.getElementById('passkeys_add_row')&&getComputedStyle(document.getElementById('passkeys_add_row')).display!=='none'`).catch(() => {});
  await bobPage.eval(`document.getElementById('passkeys_name').value='Bob phone';document.getElementById('button_add_passkey').click()`);
  await bobPage.waitFor(`document.querySelectorAll('#passkeys_list_body tr').length===1`).catch(() => {});
  check('"OK" in the prompt opens Settings > Passkeys and bob can add one', (await rows(bobPage)) === 1);
  const probe = await cdp.newPage(await ctx()); await probe.goto(L + '/omnidb_login/'); await sleep(500);
  check('bob: password refused once he has a passkey', (await probe.eval(POST('/sign_in/', { p_username: 'bob', p_pwd: 'bob-pass-12345' }))).v_data === -3);

  // Manage Users UI: toggle "Require passkey" and "Remove all passkeys" for bob.
  await admin.eval(`(()=>{window.switchSection('settings');window.selectSettingsCategory('account');document.getElementById('button_open_users').click()})()`);
  await admin.waitFor(`!!document.getElementById('omnidb_user_select')`);
  const bobIdx = await admin.eval(`[...document.querySelectorAll('#omnidb_user_select option')].find(o=>o.textContent.trim()==='bob').value`);
  const pickBob = () => admin.eval(`(()=>{const s=document.getElementById('omnidb_user_select');s.value='${bobIdx}';s.dispatchEvent(new Event('change',{bubbles:true}))})()`);
  await pickBob(); await admin.waitFor(`document.querySelector('#omnidb_user_content input.form-check-input')`);
  await sleep(500);
  check('Manage Users shows bob with 1 passkey', await admin.eval(`document.getElementById('omnidb_user_content').innerText.includes('1')`));
  await admin.eval(`document.querySelector('#omnidb_user_content input.form-check-input').click()`); await sleep(1200);
  check('"Require passkey" off: bob can use the password', (await probe.eval(POST('/sign_in/', { p_username: 'bob', p_pwd: 'bob-pass-12345' }))).v_data === 0);
  await pickBob(); await sleep(1000);
  await admin.eval(`document.querySelector('#omnidb_user_content input.form-check-input').click()`); await sleep(1200);
  check('"Require passkey" on again: password refused', (await probe.eval(POST('/sign_in/', { p_username: 'bob', p_pwd: 'bob-pass-12345' }))).v_data === -3);
  await pickBob(); await sleep(1000);
  await admin.eval(`[...document.querySelectorAll('#omnidb_user_content button')].find(b=>b.classList.contains('btn-danger')&&b.textContent.length>3&&!b.id).click()`); await sleep(600);
  await admin.eval(`document.getElementById('modal_message_ok').click()`); await sleep(1200);
  check('"Remove all passkeys": password works again', (await probe.eval(POST('/sign_in/', { p_username: 'bob', p_pwd: 'bob-pass-12345' }))).v_data === 0);

  // ---- 4. Invitations ------------------------------------------------------------------------
  console.log('\n# 4. Invitations');
  await admin.eval(`(()=>{const i=document.querySelector('#omnidb_invite_box input');i.value='carol';document.querySelector('#omnidb_invite_box button').click()})()`);
  await admin.waitFor(`document.querySelector('#omnidb_invite_box input[readonly]')`);
  const link = await admin.eval(`document.querySelector('#omnidb_invite_box input[readonly]').value`);
  check('invitation link is shown (with #invite=)', /#invite=.{20,}/.test(link), link);
  const inv = await cdp.newPage(await ctx()); await inv.authenticator();
  await inv.goto(link); await inv.waitFor(`getComputedStyle(document.getElementById('invite_block')).display!=='none'`);
  check('link opens the invitation page for carol', await inv.eval(`document.getElementById('invite_text').textContent.includes('carol')`));
  check('token is removed from the address bar', !(await inv.url()).includes('invite='));
  await inv.eval(`document.getElementById('bt_invite_register').click()`);
  await inv.waitFor(`location.pathname.startsWith('/workspace')`).catch(() => {});
  check('creating the passkey signs carol in', (await inv.url()).includes('/workspace'), await inv.url());
  await inv.waitFor(`!!window.switchSection`);
  const cl = await inv.eval(POST('/passkey/list', {}));
  check('carol is signed in as carol with 1 passkey', cl.v_data?.passkeys?.length === 1, JSON.stringify(cl));
  const again = await cdp.newPage(await ctx()); await again.goto(link); await sleep(1500);
  check('the used link no longer works', await again.eval(`getComputedStyle(document.getElementById('invite_block')).display==='none'`));
  const carolPw = await probe.eval(POST('/sign_in/', { p_username: 'carol', p_pwd: 'x' }));
  check('carol (invited) cannot be guessed in with a password', carolPw.v_data === -1);

  // ---- 5. Recovery CLI -----------------------------------------------------------------------
  console.log('\n# 5. Recovery');
  execFileSync(BIN, ['--set-password', 'carol', '-d', HOME], { input: 'carol-new-pass-1\n', stdio: ['pipe', 'ignore', 'ignore'] });
  check('carol: new password refused while a passkey is enforced', (await probe.eval(POST('/sign_in/', { p_username: 'carol', p_pwd: 'carol-new-pass-1' }))).v_data === -3);
  execFileSync(BIN, ['--reset-passkeys', 'carol', '-d', HOME], { stdio: 'ignore' });
  check('--reset-passkeys: password works again', (await probe.eval(POST('/sign_in/', { p_username: 'carol', p_pwd: 'carol-new-pass-1' }))).v_data === 0);

  // ---- 6. HTTPS reverse proxy ----------------------------------------------------------------
  console.log('\n# 6. HTTPS reverse proxy (Host rewritten to localhost, like the documented nginx example)');
  for (const pg of [bobPage, probe, inv, again, undefined].filter(Boolean)) await pg.close().catch(() => {});
  const mk = async (name) => { await admin.eval(`(async()=>{const c=document.cookie.split('; ').find(x=>x.startsWith('omnidb_csrftoken='));await fetch('/new_user/',{method:'POST',body:new URLSearchParams({data:JSON.stringify({p_data:[['${name}','${name}-pass-12345']]})}),headers:{'X-CSRFToken':c.split('=')[1]}})})()`); };
  await mk('dave'); await mk('erin');
  const viaProxy = async (base, user) => {
    const p = await cdp.newPage(await ctx()); await p.authenticator();
    await uiLogin(p, base, user, user + '-pass-12345'); await p.front(); await sleep(800);
    await p.eval(`document.getElementById('modal_message_cancel')?.click()`);
    await openPasskeysPane(p); await p.waitFor(`document.getElementById('button_add_passkey')?.offsetParent`); await sleep(500);
    await p.eval(`document.getElementById('passkeys_name').value='p';document.getElementById('button_add_passkey').click()`);
    await p.waitFor(`document.querySelectorAll('#passkeys_list_body tr').length===1||!!document.querySelector('.modal.show')`, 8000).catch(() => {}); await p.eval(`document.querySelector('#modal_message_ok')?.click()`);
    await sleep(1500);
    return { p, n: await rows(p) };
  };
  const a = await viaProxy('https://omnidb.test:18443', 'dave');
  await a.p.close();
  check('proxy WITHOUT X-Forwarded-Host: passkey cannot be registered (bound to "localhost")', a.n === 0, 'rows=' + a.n);
  const b = await viaProxy('https://omnidb.test:18444', 'erin');
    check('proxy WITH X-Forwarded-Host: passkey registers', b.n === 1, 'rows=' + b.n);
  await b.p.eval(`fetch('/logout/')`); await sleep(500); await b.p.goto('https://omnidb.test:18444/omnidb_login/');
  await b.p.waitFor(`location.pathname.startsWith('/workspace')`).catch(() => {});
  check('... and signs in over HTTPS through the proxy', (await b.p.url()).includes('/workspace'), await b.p.url());
  const ci = await cdp.newPage(await ctx()); await ci.goto('https://omnidb.test:18444/omnidb_login/'); await sleep(500);
  check('login page over HTTPS is a secure context', await ci.eval(`window.isSecureContext`));
} catch (e) {
  check('script ran to completion', false, e.stack);
}
const failed = summary();
cleanup();
process.exit(failed ? 1 : 0);
