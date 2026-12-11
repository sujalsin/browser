import { app, net } from 'electron'
import { execFile, spawn } from 'node:child_process'
import { createHash, createPublicKey, verify as verifySignature } from 'node:crypto'
import { constants, createWriteStream } from 'node:fs'
import { access, chmod, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { MANIFEST_NAME, SIGNATURE_NAME, isUpdate, parseManifest, type BuildInfo, type ReleaseAsset, type ReleaseManifest, type UpdateState } from '../shared/update'

/**
 * The browser updating itself from a release you made (see shared/update.ts
 * for the idea and the rules). Nothing is installed without your click, and
 * nothing is installed that does not carry your signature.
 */

/** The automated tests stand in for GitHub, the build and the installed app; a built app never reads these. */
const TESTING = !app.isPackaged && process.env.BROWSER_UPDATE_TEST === '1'
const BUILD: BuildInfo = TESTING && process.env.BROWSER_UPDATE_BUILD ? (JSON.parse(process.env.BROWSER_UPDATE_BUILD) as BuildInfo) : __BUILD__
const DAY = 24 * 60 * 60 * 1000
const APP_NAME = 'Browser.app'
const BUNDLE_ID = 'dev.local.browser'

interface GitHubAsset {
  name?: unknown
  browser_download_url?: unknown
}

const run = (cmd: string, args: string[]) =>
  new Promise<string>((done, fail) => execFile(cmd, args, { timeout: 120_000, maxBuffer: 8 * 2 ** 20 }, (err, out) => (err ? fail(err) : done(String(out)))))

/** The app this process runs from: …/Browser.app. */
function installedApp(): string {
  if (TESTING && process.env.BROWSER_UPDATE_TARGET) return process.env.BROWSER_UPDATE_TARGET
  return resolve(process.execPath, '..', '..', '..')
}

export class Updater {
  state: UpdateState
  private manifest: ReleaseManifest | null = null
  private assetUrls = new Map<string, string>()
  private busy = false

  constructor(private readonly host: { enabled(): boolean; onChange(): void; quit(): void }) {
    const target = installedApp()
    const supported =
      TESTING ||
      (app.isPackaged &&
        process.platform === 'darwin' &&
        !!BUILD.repo &&
        !!BUILD.updateKey &&
        target.endsWith(`/${APP_NAME}`) &&
        // Opened straight from a download, macOS runs a hidden copy elsewhere; there is nothing to replace.
        !target.includes('/AppTranslocation/'))
    this.state = { supported, phase: 'idle', builtAt: BUILD.builtAt, commit: BUILD.commit }
  }

  /** First look once start-up has settled, then daily. */
  start(): void {
    if (!this.state.supported) return
    setTimeout(() => void this.check(), 120_000).unref()
    setInterval(() => void this.check(), DAY).unref()
  }

  private set(patch: Partial<UpdateState>) {
    this.state = { ...this.state, ...patch }
    this.host.onChange()
  }

  private feed(): string {
    return (TESTING && process.env.BROWSER_UPDATE_FEED) || `https://api.github.com/repos/${BUILD.repo}/releases/latest`
  }

  /** Downloads come from GitHub over https, nothing else (the tests use their own stand-in). */
  private allowed(url: unknown): url is string {
    if (typeof url !== 'string') return false
    if (TESTING) return /^http:\/\/(localhost|127\.0\.0\.1):\d+\//.test(url)
    return url.startsWith(`https://github.com/${BUILD.repo}/releases/download/`)
  }

  private async small(url: string, max = 64 * 1024): Promise<Buffer> {
    const res = await net.fetch(url, { credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(20_000) })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const bytes = Buffer.from(await res.arrayBuffer())
    if (bytes.length > max) throw new Error('unexpectedly large')
    return bytes
  }

  /** `force`: you pressed Check Now. */
  async check(force = false): Promise<UpdateState> {
    if (!this.state.supported || this.busy || (!force && !this.host.enabled())) return this.state
    if (this.state.phase === 'downloading' || this.state.phase === 'installing') return this.state
    this.busy = true
    this.set({ phase: 'checking', error: undefined })
    try {
      const res = await net.fetch(this.feed(), { credentials: 'omit', cache: 'no-store', headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(20_000) })
      // No release published yet is not an error.
      if (res.status === 404) return this.done(null)
      if (!res.ok) throw new Error(`GitHub answered ${res.status}`)
      const release = (await res.json()) as { assets?: GitHubAsset[] } | null
      const urls = new Map<string, string>()
      for (const a of Array.isArray(release?.assets) ? release.assets : []) if (typeof a.name === 'string' && this.allowed(a.browser_download_url)) urls.set(a.name, a.browser_download_url)
      const manifestUrl = urls.get(MANIFEST_NAME)
      const signatureUrl = urls.get(SIGNATURE_NAME)
      // A release without a signed list is not one of ours to install.
      if (!manifestUrl || !signatureUrl) return this.done(null)
      const [bytes, signature] = await Promise.all([this.small(manifestUrl), this.small(signatureUrl, 1024)])
      const signed = verifySignature(null, bytes, createPublicKey(BUILD.updateKey), Buffer.from(signature.toString('utf8').trim(), 'base64'))
      if (!signed) throw new Error('the release is not signed with your release key, so it was ignored')
      const manifest = parseManifest(bytes.toString('utf8'))
      const arch = process.arch
      if (!manifest || !isUpdate(manifest, BUILD, arch)) return this.done(null)
      const asset = manifest.assets[arch as 'arm64' | 'x64']!
      if (!urls.has(asset.name)) return this.done(null)
      this.assetUrls = urls
      return this.done(manifest, asset)
    } catch (err) {
      // Offline, GitHub down: say so only if you asked; a daily look just tries again tomorrow.
      this.manifest = null
      this.set({ phase: force ? 'error' : 'idle', next: undefined, error: force ? `Could not look for updates: ${err instanceof Error ? err.message : String(err)}.` : undefined })
      return this.state
    } finally {
      this.busy = false
    }
  }

  private done(manifest: ReleaseManifest | null, asset?: ReleaseAsset): UpdateState {
    this.manifest = manifest
    this.set({ phase: manifest ? 'available' : 'idle', next: manifest && asset ? { builtAt: manifest.builtAt, commit: manifest.commit, size: asset.size } : undefined, checkedAt: Date.now(), error: undefined })
    return this.state
  }

  /** Download the newer build, check it is the one the signed list describes, swap it in and reopen. */
  async install(): Promise<void> {
    const manifest = this.manifest
    const asset = manifest?.assets[process.arch as 'arm64' | 'x64']
    const url = asset && this.assetUrls.get(asset.name)
    if (!manifest || !asset || !url || this.busy || this.state.phase !== 'available') return
    this.busy = true
    let dir = ''
    try {
      const target = installedApp()
      await access(dirname(target), constants.W_OK).catch(() => {
        throw new Error(`the browser may not change the folder it is in (${dirname(target)}). Move it to Applications and try again`)
      })
      dir = await mkdtemp(join(tmpdir(), 'browser-update-'))
      const zip = join(dir, 'update.zip')
      this.set({ phase: 'downloading', progress: 0, error: undefined })
      await this.download(url, zip, asset)

      this.set({ phase: 'installing', progress: 1 })
      const fresh = join(dir, 'app')
      if (process.platform === 'darwin') await run('/usr/bin/ditto', ['-x', '-k', zip, fresh])
      else await run('unzip', ['-q', zip, '-d', fresh])
      await rm(zip, { force: true })
      const next = join(fresh, APP_NAME)
      await this.inspect(next)

      // The swap happens after this process has gone: a small script waits for it, trades the apps and opens the new one.
      const script = join(dir, 'swap.sh')
      await writeFile(script, SWAP_SCRIPT)
      await chmod(script, 0o700)
      spawn('/bin/bash', [script, String(process.pid), next, target, dir], { detached: true, stdio: 'ignore' }).unref()
      this.host.quit()
    } catch (err) {
      if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {})
      this.set({ phase: 'error', progress: undefined, error: `The update was not installed: ${err instanceof Error ? err.message : String(err)}.` })
    } finally {
      this.busy = false
    }
  }

  /** Save the download, counting and checksumming as it arrives; anything but the exact file in the signed list is refused. */
  private async download(url: string, to: string, asset: ReleaseAsset): Promise<void> {
    const res = await net.fetch(url, { credentials: 'omit', cache: 'no-store' })
    if (!res.ok || !res.body) throw new Error(`the download failed (HTTP ${res.status})`)
    const hash = createHash('sha256')
    const file = createWriteStream(to, { mode: 0o600 })
    let got = 0
    let shown = 0
    try {
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        got += chunk.length
        if (got > asset.size) throw new Error('the download is larger than the release says')
        hash.update(chunk)
        if (!file.write(chunk)) await new Promise((r) => file.once('drain', r))
        const progress = got / asset.size
        // The interface hears about it a few dozen times, not thousands.
        if (progress - shown >= 0.02) this.set({ progress: (shown = progress) })
      }
    } finally {
      await new Promise((r) => file.end(r))
    }
    if (got !== asset.size) throw new Error('the download is incomplete')
    if (hash.digest('hex') !== asset.sha256) throw new Error('the download does not match the signed release')
  }

  /** Last look at what was unpacked before it replaces the app. */
  private async inspect(next: string): Promise<void> {
    await access(join(next, 'Contents', 'MacOS', 'Browser')).catch(() => {
      throw new Error('the download does not contain the browser')
    })
    if (process.platform !== 'darwin') return
    const id = (await run('/usr/bin/plutil', ['-extract', 'CFBundleIdentifier', 'raw', join(next, 'Contents', 'Info.plist')])).trim()
    if (id !== BUNDLE_ID) throw new Error('the download is a different app')
    const archs = (await run('/usr/bin/lipo', ['-archs', join(next, 'Contents', 'MacOS', 'Browser')])).trim().split(/\s+/)
    if (!archs.includes(process.arch === 'arm64' ? 'arm64' : 'x86_64')) throw new Error('the download is built for the other kind of Mac')
    // Every file must be exactly as it was sealed when the app was built.
    await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', next]).catch(() => {
      throw new Error('the downloaded app is damaged')
    })
  }

  /** For the tests and the app-info screen. */
  static build(): BuildInfo {
    return BUILD
  }
}

/**
 * Runs after the browser has quit: $1 its process id, $2 the new app, $3 the
 * installed app, $4 the folder to clean up. If anything goes wrong the old
 * app is put back and opened, so there is always a browser to open.
 */
const SWAP_SCRIPT = `#!/bin/bash
PID="$1"; NEW="$2"; TARGET="$3"; WORK="$4"
for _ in $(seq 1 150); do kill -0 "$PID" 2>/dev/null || break; sleep 0.2; done
if kill -0 "$PID" 2>/dev/null; then rm -rf "$WORK"; exit 1; fi
OLD="$TARGET.replaced"
rm -rf "$OLD"
if mv "$TARGET" "$OLD" && mv "$NEW" "$TARGET"; then
  rm -rf "$OLD"
else
  [ -e "$TARGET" ] || mv "$OLD" "$TARGET"
fi
open "$TARGET"
rm -rf "$WORK"
`
