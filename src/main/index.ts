import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { app, components, ipcMain, nativeTheme, powerMonitor, session } from 'electron'
import { existsSync } from 'node:fs'
import { join, parse } from 'node:path'
import { ElectronChromeExtensions } from 'electron-chrome-extensions'
import { IPC, type Action, type PersistedState, type Query } from '../shared/types'
import { chromeUserAgent } from '../shared/identity'
import { attachIdentityHeaders } from './identity'
import { QUARANTINE_ATTRIBUTE, quarantineValue } from '../shared/quarantine'
import { fromInterface } from './interface-guard'
import { EngineCheck } from './engine-check'
import { GESTURE_CHANNEL } from '../shared/window-open'
import { Updater } from './updater'
import { SWIPE_CHANNEL, SWIPE_ENABLED_CHANNEL, isSwipeDirection } from '../shared/swipe'
import { KEY_FILE } from './key-check'
import { KeyGuard } from './key-guard'
import { isOpenableLink } from '../shared/interface-url'
import { setupExtensions } from './extensions'
import { installMenu } from './menu'
import { Downloads } from './downloads'
import { Passwords } from './passwords'
import { installPermissionHandlers, loadPermissions } from './permissions'
import { BrowserDB } from './db'
import { BrowserShell } from './shell'
import { Shields } from './shields'
import { flushState, loadState } from './store'

app.setName('Browser')

// The built app locks its cookies with a key from the keychain. A development
// copy (`npm run dev`) has no such lock, and the engine throws away every
// locked cookie it cannot read. So once the built app has locked this profile,
// a development copy keeps to a profile of its own.
if (!app.isPackaged && !app.commandLine.hasSwitch('user-data-dir') && existsSync(join(app.getPath('userData'), KEY_FILE))) {
  app.setPath('userData', join(app.getPath('appData'), 'Browser Dev'))
  console.warn('Development copy: using the separate profile "Browser Dev". Your everyday profile belongs to the built app and is left alone.')
}

// Some sites turn away a browser whose user agent names a product they don't
// know, so pages get a plain Chrome-style one. Google's sign-in is the reverse:
// it wants the unedited one (see shared/identity.ts), so keep that too.
const OWN_USER_AGENT = app.userAgentFallback
app.userAgentFallback = chromeUserAgent(OWN_USER_AGENT)

// Chromium features that this app would advertise to websites but cannot
// deliver, because the part the browser has to show is missing in Electron.
// Sites test for the feature and, finding it, rely on it; with it switched off
// they fall back to a way that works.
//
//   FedCm: "Sign in with Google" through an account chooser drawn by the
//   browser. Google's sign-in library uses it when a site asks to (Viki does);
//   the request then fails and the button does nothing. Without it the library
//   opens Google's sign-in window instead.
app.commandLine.appendSwitch('disable-features', 'FedCm')

// A built copy of the app never opens a debugging door. Started with one of
// these switches (which any program on this computer could do), Chromium
// would let that program drive every tab and read every signed-in session.
// The development copy keeps them: the automated tests rely on them.
if (app.isPackaged) {
  for (const name of ['remote-debugging-port', 'remote-debugging-pipe', 'remote-debugging-address', 'remote-debugging-targets', 'remote-allow-origins']) {
    app.commandLine.removeSwitch(name)
  }
}

let shell: BrowserShell | null = null
let db: BrowserDB | null = null
let extensionsReady = false
const pendingUrls: string[] = []

function openExternalUrl(url: string) {
  if (!shell || !extensionsReady) {
    pendingUrls.push(url)
    return
  }
  // A site with a rule goes to its space, as a tab there.
  if (shell.openLinkInItsSpace(url)) {
    if (shell.win.isMinimized()) shell.win.restore()
    shell.win.focus()
    return
  }
  // Like Arc: links from other apps open in a Little Arc window (setting).
  if (shell.settings.littleArcForLinks) {
    shell.openLittle(url, true)
    return
  }
  shell.leavePrivate()
  shell.openTab(url)
  if (shell.win.isMinimized()) shell.win.restore()
  shell.win.focus()
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', (_e, argv) => {
    const url = argv.find(isOpenableLink)
    if (url) openExternalUrl(url)
    else shell?.win.focus()
  })
  // macOS: links opened from other apps when this is the default browser.
  app.on('open-url', (event, url) => {
    event.preventDefault()
    // Other apps can hand over anything; only ordinary web addresses are opened.
    if (isOpenableLink(url)) openExternalUrl(url)
  })
  // Password-protected sites and proxies: without this, Electron just fails the request.
  app.on('login', (event, _wc, _details, authInfo, callback) => {
    if (!shell) return
    event.preventDefault()
    shell.requestAuth({ host: authInfo.port ? `${authInfo.host}:${authInfo.port}` : authInfo.host, realm: authInfo.realm, isProxy: authInfo.isProxy }, callback)
  })
  app.whenReady().then(start)
}

/** Paths of downloads in progress, so two at once never get the same name. */
const reservedPaths = new Set<string>()

function uniquePath(dir: string, filename: string): string {
  const { name, ext } = parse(filename)
  let candidate = join(dir, filename)
  for (let i = 1; existsSync(candidate) || reservedPaths.has(candidate); i++) candidate = join(dir, `${name} (${i})${ext}`)
  reservedPaths.add(candidate)
  return candidate
}

function setupSession(partition: string, downloads: Downloads, isPrivate: boolean) {
  const ses = session.fromPartition(partition)
  ses.setUserAgent(app.userAgentFallback)
  attachIdentityHeaders(ses, OWN_USER_AGENT)
  // Our script at the start of every page and frame: Shields' scriptlets, saved passwords.
  ses.registerPreloadScript({ id: 'page-start', type: 'frame', filePath: join(__dirname, '../preload/page.js') })
  installPermissionHandlers(ses, partition, !isPrivate)
  ses.setSpellCheckerLanguages(['en-US'])
  // Save downloads straight to ~/Downloads, like other browsers.
  ses.on('will-download', (_e, item) => {
    const path = uniquePath(app.getPath('downloads'), item.getFilename())
    item.setSavePath(path)
    downloads.track(item, path, isPrivate)
    item.once('done', (_event, state) => {
      reservedPaths.delete(path)
      if (state === 'completed') markDownloaded(path)
    })
  })
}

/**
 * Mark a finished download as "came from the internet", so macOS checks it
 * (Gatekeeper) the first time it is opened. Left alone if the mark is already
 * there. A failure here must never get in the way of the download itself.
 */
function markDownloaded(path: string) {
  if (process.platform !== 'darwin') return
  execFile('/usr/bin/xattr', ['-p', QUARANTINE_ATTRIBUTE, path], (missing) => {
    if (!missing) return
    execFile('/usr/bin/xattr', ['-w', QUARANTINE_ATTRIBUTE, quarantineValue(Date.now(), randomUUID()), path], (err) => {
      if (err) console.warn('Could not mark the download for Gatekeeper:', err.message)
    })
  })
}

/**
 * Widevine (the copy-protection module Netflix, Spotify, Disney+ … require).
 * This Electron build installs and updates it through Chromium's component
 * updater. Installed copies are ready almost instantly; a first-time download
 * continues in the background, so startup never waits longer than `maxWaitMs`.
 */
function widevineReady(maxWaitMs: number): Promise<void> {
  // `components` only exists in the Widevine-enabled Electron build.
  if (!components) return Promise.resolve()
  const ready = components
    .whenReady()
    .then(() => undefined)
    .catch((err: unknown) => console.warn('Widevine is not available yet (protected video will not play):', err))
  return Promise.race([ready, new Promise<void>((resolve) => setTimeout(resolve, maxWaitMs))])
}

const H264_PRELOAD_ID = 'prefer-h264'

/** Turn the "prefer H.264 video" page script on or off for a session (applies to new page loads). */
function applyH264(partition: string, on: boolean) {
  const ses = session.fromPartition(partition)
  const registered = ses.getPreloadScripts().some((p) => p.id === H264_PRELOAD_ID)
  if (on && !registered) {
    ses.registerPreloadScript({ id: H264_PRELOAD_ID, type: 'frame', filePath: join(__dirname, '../preload/h264.js') })
  } else if (!on && registered) {
    ses.unregisterPreloadScript(H264_PRELOAD_ID)
  }
}

async function start() {
  // Before any profile is opened: is the key that locks sign-ins and saved
  // passwords available, and the same as before? If not, stop here, where
  // nothing can be lost yet (see key-check.ts).
  const keyGuard = new KeyGuard()
  if (!(await keyGuard.open())) {
    app.quit()
    return
  }
  const state = loadState()
  // Light/dark for the browser UI and for pages that support it.
  nativeTheme.themeSource = state.settings.appearance
  const rendererUrl = process.env.ELECTRON_RENDERER_URL ?? `file://${join(__dirname, '../renderer/index.html')}`

  // History, downloads and site permissions. A broken database must not stop the browser.
  try {
    db = new BrowserDB(join(app.getPath('userData'), 'Browser.sqlite'))
    // Keep 90 days of history, like Chrome; do it once startup has settled.
    setTimeout(() => db?.prune(Date.now() - 90 * 86_400_000), 30_000)
  } catch (err) {
    console.error('Could not open the history database:', err)
  }

  loadPermissions(db)
  const downloads = new Downloads(db)
  downloads.onChange = () => shell?.downloadsChanged()
  downloads.onRetry = (url) => shell?.activeWebContents()?.downloadURL(url)
  const passwords = new Passwords(db)
  // Tells you when the engine has security fixes this copy does not have yet.
  const engine = new EngineCheck(
    () => (shell?.settings ?? state.settings).checkEngineUpdates,
    () => shell?.engineChanged(),
  )
  engine.start()
  // The browser's own updates, from releases made with `npm run release`. Same daily switch as the engine check.
  const updater = new Updater({
    enabled: () => (shell?.settings ?? state.settings).checkEngineUpdates,
    onChange: () => shell?.engineChanged(),
    quit: () => app.quit(),
  })
  updater.start()
  // Waking from sleep: the network takes a moment; then pages that could not be reached are tried again.
  powerMonitor.on('resume', () => setTimeout(() => shell?.retryFailedLoads(), 2500))

  // Shields read settings from whichever window state is current.
  const shields = new Shields(() => (shell ? shell.shieldsSettings : state.shields))

  // Our own UI loads extension icons via crx:// in the default session.
  ElectronChromeExtensions.handleCRXProtocol(session.defaultSession)

  // One-time setup per profile (session partition); several spaces can share one.
  const prepared = new Map<string, Promise<void>>()
  // The interface's own session: it fetches the site icons shown in the sidebar.
  attachIdentityHeaders(session.defaultSession, OWN_USER_AGENT, { everyRequest: true })

  const prepareSession = (partition: string, opts: { private?: boolean } = {}): Promise<void> => {
    let ready = prepared.get(partition)
    if (!ready) {
      setupSession(partition, downloads, !!opts.private)
      applyH264(partition, (shell?.settings ?? state.settings).preferH264)
      shields.attach(session.fromPartition(partition))
      // Private browsing runs without extensions, like Chrome's incognito.
      ready = opts.private
        ? Promise.resolve()
        : // One time per profile: lock the cookies that were stored before locking existed.
          keyGuard
            .protect(partition, session.fromPartition(partition))
            .then(() => setupExtensions(partition))
            .catch((err) => console.error('Extension setup failed:', err))
      prepared.set(partition, ready)
    }
    return ready
  }
  const startupSessions = [...new Set(state.spaces.map((sp) => sp.partition))].map((p) => prepareSession(p))

  // The interface's controls answer only to the interface: the right view AND,
  // inside it, our own document (see interface-guard.ts).
  ipcMain.handle(IPC.getState, (event) => {
    if (!shell || !shell.isUIWebContents(event.sender) || !fromInterface(event, rendererUrl)) return null
    return shell.snapshot()
  })
  ipcMain.handle(IPC.query, (event, q: Query) => {
    if (!shell || !shell.isUIWebContents(event.sender) || !fromInterface(event, rendererUrl) || !q || typeof q.type !== 'string') return null
    return shell.query(q)
  })
  // Key events of every view (pages, sidebar, overlay), for the one thing that
  // has to hear a key being let go wherever the keyboard happens to be: ⌃Tab.
  app.on('web-contents-created', (_event, wc) => {
    wc.on('before-input-event', (_e, input) => shell?.keyEvent(input))
  })
  // A real click or key press in a page: what entitles it to open a window.
  ipcMain.on(GESTURE_CHANNEL, (event) => shell?.noteGesture(event.sender))
  // Two-finger swipe, reported by the page it happened in.
  ipcMain.on(SWIPE_CHANNEL, (event, direction: unknown) => {
    if (shell && isSwipeDirection(direction)) shell.swipe(event.sender, direction)
  })
  ipcMain.handle(SWIPE_ENABLED_CHANNEL, () => shell?.swipeEnabled() ?? false)
  ipcMain.on(IPC.action, (event, action: Action) => {
    if (!shell || !fromInterface(event, rendererUrl) || !action || typeof action !== 'object' || typeof action.type !== 'string') return
    const little = shell.littleFor(event.sender)
    if (little) return shell.handleLittleAction(little, action)
    if (!shell.isUIWebContents(event.sender)) return
    shell.handleAction(action)
  })

  const createShell = (s: PersistedState) => {
    const created = new BrowserShell(s, rendererUrl)
    created.attachShields(shields)
    created.db = db
    created.downloads = downloads
    created.attachPasswords(passwords)
    created.engine = engine
    created.updater = updater
    created.prepareSession = prepareSession
    created.onSettingsChanged = (settings) => {
      nativeTheme.themeSource = settings.appearance
      for (const partition of new Set(s.spaces.map((sp) => sp.partition))) applyH264(partition, settings.preferH264)
      installMenu(() => shell)
    }
    created.win.on('closed', () => {
      if (shell === created) shell = null
    })
    // Automated smoke tests drive the shell directly.
    if (process.env.BROWSER_E2E) Object.assign(globalThis, { __shell: created, __shields: shields })
    return created
  }

  // Show the window right away; pages wait until extensions (e.g. Bitwarden)
  // are loaded so their content scripts are in place.
  shell = createShell(state)
  installMenu(() => shell)

  // Load extensions and the cached ad-block engine in parallel, before any page loads.
  await Promise.all([shields.init().catch((err) => console.error('Shields init failed:', err)), widevineReady(3000), ...startupSessions])

  if (!shell) return
  shell.restoreActiveTab()
  // First run: open something useful.
  if (!state.tabs.length && !pendingUrls.length) {
    shell.openTab('https://chromewebstore.google.com/detail/bitwarden-password-manager/nngceckbapebfimnlniiiahkandclblb')
  }
  extensionsReady = true
  for (const url of pendingUrls.splice(0)) openExternalUrl(url)

  app.on('activate', () => {
    if (!shell) {
      shell = createShell(loadState())
      shell.restoreActiveTab()
    }
  })
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

app.on('before-quit', () => flushState())
app.on('will-quit', () => {
  try {
    db?.close()
  } catch {
    /* already closed */
  }
  db = null
})
