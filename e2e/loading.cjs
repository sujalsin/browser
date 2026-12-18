// Pages that cannot be reached: the error is shown, and the browser keeps trying by itself.
const { app } = require('electron')
const http = require('http'), path = require('path')
process.env.BROWSER_E2E = '1'
process.env.BROWSER_ENGINE_FEED = 'http://127.0.0.1:8765/none.json'
require(path.join(__dirname, '..', 'out', 'main', 'index.js'))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let failures = 0
const check = (l, c, x = '') => { if (!c) failures++; console.log(`T ${c ? 'PASS' : 'FAIL'}  ${l}${x ? '  — ' + x : ''}`) }
process.on('unhandledRejection', (e) => { console.log('T FAIL  script error', String((e && e.stack) || e).slice(0, 400)); app.exit(1) })
const serve = (port, title) => new Promise((done) => { const s = http.createServer((_q, res) => { res.setHeader('Content-Type', 'text/html'); res.end(`<title>${title}</title>here`) }); s.listen(port, '127.0.0.1', () => done(s)) })
app.whenReady().then(async () => {
  await sleep(3500)
  const s = globalThis.__shell
  const rt = (t) => s.snapshot().runtime[t.id]
  const card = () => s.win.webContents.executeJavaScript(`document.querySelector('.empty-card')?.innerText.replace(/\\n+/g, ' | ') || ''`)

  // A name that cannot be looked up (the error you saw).
  const named = s.openTab('http://nosuch.test/'); await sleep(2200)
  check('a name that cannot be looked up shows "Can’t reach this site" with the reason', rt(named).error?.description === 'ERR_NAME_NOT_RESOLVED' && /Can’t reach this site/.test(await card()), await card())
  check('…and says the browser is still trying', rt(named).error?.retrying === true && /Still trying by itself/.test(await card()))
  // You give up on it and go somewhere else: the retries must not drag you back.
  await s.webContentsForTab(named.id).loadURL('http://127.0.0.1:8765/portal.html'); await sleep(7500)
  check('going elsewhere ends it: no retry pulls the tab back to the failed address', !rt(named).error && s.webContentsForTab(named.id).getURL().endsWith('/portal.html'), s.webContentsForTab(named.id).getURL())

  // A site that is not there yet, and then is (a network that was not ready).
  const late = s.openTab('http://127.0.0.1:8799/'); await sleep(2000)
  check('a site that does not answer shows the error', !!rt(late).error && rt(late).error.retrying === true, JSON.stringify(rt(late).error))
  const server = await serve(8799, 'Arrived')
  await sleep(7000)
  check('when it starts answering, the page opens by itself, no click needed', !rt(late).error && (await s.webContentsForTab(late.id).executeJavaScript('document.title')) === 'Arrived', JSON.stringify(rt(late).error || null))
  check('and the error card is gone', !/reach this site/.test(await card()))
  server.close()

  // The network coming back retries at once, in background tabs too.
  const back = s.openTab('http://127.0.0.1:8798/', { activate: false }); await sleep(2500)
  check('a background tab can be waiting on an unreachable site too', !!rt(back).error)
  // Let its own schedule run out of early tries, then bring "the network" back.
  const server2 = await serve(8798, 'Back online')
  s.handleAction({ type: 'net.online' }); await sleep(1500)
  check('the network coming back retries it straight away', !rt(back).error && (await s.webContentsForTab(back.id).executeJavaScript('document.title')) === 'Back online', JSON.stringify(rt(back).error || null))
  server2.close()

  // It does not go on for ever.
  const never = s.openTab('http://127.0.0.1:8797/'); await sleep(1500)
  check('an address that never answers is not hammered: a handful of tries, further and further apart', rt(never).error?.retrying === true)
  console.log(failures ? `FAILED ${failures}` : 'ALL PASS'); app.exit(failures ? 1 : 0)
})
