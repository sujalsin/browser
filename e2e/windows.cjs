// Windows that pages open and close (payment and sign-in flows), pop-ups nobody asked for,
// Esc in a full-screen video, and a load that fails once.
const { app } = require('electron')
const path = require('path')
process.env.BROWSER_E2E = '1'
process.env.BROWSER_ENGINE_FEED = 'http://127.0.0.1:8765/none.json'
require(path.join(__dirname, '..', 'out', 'main', 'index.js'))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let failures = 0
const check = (l, c, x = '') => { if (!c) failures++; console.log(`T ${c ? 'PASS' : 'FAIL'}  ${l}${x ? '  — ' + x : ''}`) }
process.on('unhandledRejection', (e) => { console.log('T FAIL  script error', String((e && e.stack) || e).slice(0, 400)); app.exit(1) })
const A = 'http://127.0.0.1:8765'
// A real click: the browser only lets a page open a window after real input.
const click = async (wc, id) => {
  const [x, y] = await wc.executeJavaScript(`(() => { const b = document.getElementById(${JSON.stringify(id)}).getBoundingClientRect(); return [Math.round(b.x + b.width / 2), Math.round(b.y + b.height / 2)] })()`)
  wc.focus()
  wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 })
  wc.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 })
  await sleep(1400)
}
app.whenReady().then(async () => {
  await sleep(3500)
  const s = globalThis.__shell
  const tabs = () => s.snapshot().tabs
  const heard = (wc) => wc.executeJavaScript('window.events.join()')
  const littles = () => [...s.littles]
  const closeLittles = async () => { for (const l of littles()) l.win.close(); await sleep(300) }

  // ── a pinned "university portal" ──
  const portal = s.openTab(A + '/portal.html'); await sleep(1200)
  s.handleAction({ type: 'tab.togglePin', id: portal.id }); await sleep(300)
  const pw = s.webContentsForTab(portal.id)

  await click(pw, 'pay')
  check('pinned tab → payment window with a size: a window of its own, linked to the portal', littles().length === 1 && (await littles()[0].pageWebContents.executeJavaScript('window.hadOpener')) === true && (await heard(pw)) === 'paid:button', await heard(pw))
  // That window opens another one (a receipt): a second window, the first stays as it is.
  const payWc = littles()[0].pageWebContents, born = await payWc.executeJavaScript('window.born')
  await click(payWc, 'more')
  check('a pop-up window opening another: a second window, the first one untouched', littles().length === 2 && (await payWc.executeJavaScript('window.born')) === born && payWc.getURL().includes('from=button'), `${littles().length} windows`)
  await closeLittles()

  await click(pw, 'tab')
  let pv = s.previewView && s.previewView.webContents
  check('pinned tab → window.open without a size: shown in Peek, and still linked to the portal', !!s.snapshot().preview && pv && (await pv.executeJavaScript('window.hadOpener')) === true && (await heard(pw)).endsWith('paid:tab'), await heard(pw))
  const bornPeek = await pv.executeJavaScript('window.born')
  await click(pv, 'more')
  check('Peek page opening a window: a window of its own; the Peek page is not replaced', littles().length === 1 && !!s.snapshot().preview && (await pv.executeJavaScript('window.born')) === bornPeek)
  await closeLittles()
  const before = tabs().length
  s.previewToTab(); await sleep(600)
  const moved = tabs().find((t) => t.id === s.snapshot().activeTabId)
  const movedWc = s.webContentsForTab(moved.id)
  check('"Open in New Tab" moves the very page into a tab (nothing reloads)', tabs().length === before + 1 && !s.snapshot().preview && movedWc === pv && (await movedWc.executeJavaScript('window.born')) === bornPeek && moved.url.includes('from=tab'), moved.url)
  s.closeTab(moved.id); s.activate(portal.id); await sleep(400)

  await click(pw, 'submit')
  const formTab = tabs().find((t) => t.url.includes('from=form'))
  check('pinned tab → form sent to a named window: a real tab, not Peek', !!formTab && !s.snapshot().preview && (await heard(pw)).endsWith('paid:form'), await heard(pw))
  if (formTab) s.closeTab(formTab.id)
  s.activate(portal.id); await sleep(400)

  await click(pw, 'selfclose'); await sleep(900)
  check('a payment page that closes itself: its Peek goes away, the portal stays', !s.snapshot().preview && !!tabs().find((t) => t.id === portal.id) && s.views.has(portal.id) && (await heard(pw)).endsWith('paid:selfclose'), await heard(pw))

  // ── a tab opened from a link outlives the tab it came from ──
  const from = s.openTab(A + '/portal.html'); await sleep(1200)
  await click(s.webContentsForTab(from.id), 'tab')
  let child = tabs().find((t) => t.id === s.snapshot().activeTabId)
  const childBorn = await s.webContentsForTab(child.id).executeJavaScript('window.born')
  check('a link opens in a new tab', child.id !== from.id && child.url.includes('from=tab'))
  s.closeTab(from.id); await sleep(900)
  check('closing the tab it was opened from leaves the new tab open, page untouched', !!tabs().find((t) => t.id === child.id) && s.views.has(child.id) && (await s.webContentsForTab(child.id).executeJavaScript('window.born')) === childBorn, JSON.stringify(tabs().map((t) => t.url.replace(A, ''))))
  // The same when the first tab only goes to sleep.
  const from2 = s.openTab(A + '/portal.html'); await sleep(1200)
  await click(s.webContentsForTab(from2.id), 'tab')
  child = tabs().find((t) => t.id === s.snapshot().activeTabId)
  s.sleepTab(from2.id); await sleep(900)
  check('…and so does the first tab going to sleep', !!tabs().find((t) => t.id === child.id) && s.views.has(child.id) && !s.views.has(from2.id))
  // A payment window stays too when its page's tab sleeps in the background.
  s.activate(from2.id); await sleep(1200)
  await click(s.webContentsForTab(from2.id), 'pay')
  s.activate(child.id); await sleep(300); s.sleepTab(from2.id); await sleep(900)
  check('a pop-up window is not closed because the tab behind it went to sleep', littles().length === 1)
  await closeLittles()
  for (const t of [child.id, from2.id]) s.closeTab(t)
  s.activate(portal.id); await sleep(400)

  // ── windows nobody asked for ──
  const auto = s.openTab(A + '/portal.html?auto'); await sleep(3000)
  const rt = () => s.snapshot().runtime[auto.id]
  check('a page opening a window by itself (no click) is stopped', !tabs().some((t) => t.url.includes('from=timer')) && littles().length === 0 && !s.snapshot().preview && JSON.stringify(rt().popups) === JSON.stringify([A + '/pay.html?from=timer&close=1']), JSON.stringify(rt().popups))
  const chip = await s.win.webContents.executeJavaScript(`document.querySelector('.popups-btn')?.title || ''`)
  check('the address field says so and offers it', /pop-up was blocked/.test(chip), chip)
  // "Always Allow Pop-ups from this site", as chosen from that menu.
  const { Menu } = require('electron'); let menu = null
  Menu.prototype.popup = function () { menu = this }
  s.popupMenu()
  const labels = menu.items.map((i) => i.label)
  check('its menu offers to open it, or to always allow the site', labels.some((l) => l.startsWith('Open 127.0.0.1:8765/pay.html')) && labels.some((l) => l.startsWith('Always Allow Pop-ups from 127.0.0.1')), JSON.stringify(labels))
  menu.items.find((i) => i.label.startsWith('Always Allow')).click(); await sleep(300)
  check('allowing clears the notice and is listed under Site Permissions', !rt().popups && s.query({ type: 'permissions.list' }).some((p) => p.permission === 'popups' && p.allowed))
  await s.webContentsForTab(auto.id).loadURL(A + '/portal.html?auto&again'); await sleep(900)
  const autoWc = s.webContentsForTab(auto.id)
  await sleep(1600)
  check('after allowing, the same page may open its window', (await autoWc.executeJavaScript('window.events.join()')).includes('paid:timer'), await autoWc.executeJavaScript('window.events.join()'))
  for (const p of s.query({ type: 'permissions.list' })) s.handleAction({ type: 'permissions.forget', partition: p.partition, origin: p.origin, permission: p.permission })
  await sleep(1200)

  // ── a page closing its own tab ──
  const mine = s.openTab(A + '/pay.html'); await sleep(900)
  await s.webContentsForTab(mine.id).loadURL(A + '/portal.html?timeout'); await sleep(2800)
  check('a tab you opened and browsed in is not closed by its page; the page is loaded again', !!tabs().find((t) => t.id === mine.id) && s.views.has(mine.id), JSON.stringify(tabs().map((t) => t.url.replace(A, ''))))
  const said = await s.win.webContents.executeJavaScript(`document.querySelector('.url-text.notice')?.textContent || ''`)
  check('…and the address field says what happened', /tried to close its tab/.test(said), said)
  await sleep(2600)
  check('a page that does it again straight away is let go (no endless reloading)', !tabs().find((t) => t.id === mine.id))
  const fresh = s.openTab(A + '/portal.html?timeout'); await sleep(2800)
  check('a tab that has only shown one page may be closed by it, as in Chrome', !tabs().find((t) => t.id === fresh.id))

  // ── Little Arc ──
  s.openLittle(A + '/pay.html?from=little', true); await sleep(1500)
  const lw = littles()[0].pageWebContents, bornL = await lw.executeJavaScript('window.born')
  await click(lw, 'more')
  check('Little Arc page opening a window: a second window; its own page is not replaced', littles().length === 2 && (await lw.executeJavaScript('window.born')) === bornL && lw.getURL().includes('from=little'))
  await closeLittles()

  // ── Esc in a full-screen video ──
  const video = s.openTab(A + '/fs.html'); await sleep(1200)
  const vw = s.webContentsForTab(video.id)
  await click(vw, 'go')
  check('the page went full screen and has the keyboard', s.snapshot().htmlFullscreen === true && vw.isFocused())
  s.win.webContents.focus(); await sleep(200)
  s.win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' }); await sleep(1200)
  check('Esc leaves full screen even when the keyboard is with the sidebar, not the page', s.snapshot().htmlFullscreen === false)
  await click(vw, 'go')
  vw.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' }); await sleep(1200)
  check('…and when it is with the page', s.snapshot().htmlFullscreen === false)

  // ── a load that fails once ──
  const flaky = s.openTab(A + '/flaky'); await sleep(3500)
  const fr = s.snapshot().runtime[flaky.id]
  check('a connection cut on the first try is retried quietly; the page opens', !fr.error && (await s.webContentsForTab(flaky.id).executeJavaScript('document.title')) === 'Flaky page', JSON.stringify(fr.error || null))

  console.log(failures ? `FAILED ${failures}` : 'ALL PASS'); app.exit(failures ? 1 : 0)
})
