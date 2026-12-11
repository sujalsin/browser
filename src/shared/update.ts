/**
 * Updates the browser installs by itself.
 *
 * `npm run release` on the Mac you build on makes the app for both kinds of
 * Mac and uploads them to a GitHub Release with a small list of what is in
 * it (`release.json`) and a signature of that list (`release.json.sig`).
 * Every installed copy looks there once a day.
 *
 * The signature is the point. The key that makes it never leaves the Mac you
 * build on; installed copies carry only the matching public half. So a build
 * is installed only if YOU made it: someone who got into the GitHub account
 * could upload files, but not ones the browser would accept. The list holds a
 * checksum of each app, so the download itself is covered too.
 */

export const MANIFEST_NAME = 'release.json'
export const SIGNATURE_NAME = 'release.json.sig'

/** Baked into every build (see electron.vite.config.mts). */
export interface BuildInfo {
  /** The commit the build was made from ("dev" for `npm run dev`). */
  commit: string
  /** When it was built (ms). */
  builtAt: number
  /** "owner/name" on GitHub where releases are looked for, or "" if unknown. */
  repo: string
  /** Public half of the release signing key (PEM), or "" if there is none yet. */
  updateKey: string
}

export interface ReleaseAsset {
  name: string
  sha256: string
  size: number
}

export interface ReleaseManifest {
  v: 1
  repo: string
  commit: string
  builtAt: number
  /** Engine the build is made on, e.g. "45.2.1+wvcus". */
  engine: string
  /** One app per kind of Mac. */
  assets: Partial<Record<'arm64' | 'x64', ReleaseAsset>>
}

const isAsset = (v: unknown): v is ReleaseAsset => {
  const a = v as Partial<ReleaseAsset> | null
  return !!a && typeof a.name === 'string' && /^[A-Za-z0-9._-]{1,80}\.zip$/.test(a.name) && typeof a.sha256 === 'string' && /^[0-9a-f]{64}$/.test(a.sha256) && Number.isInteger(a.size) && a.size! > 0 && a.size! < 2 ** 31
}

/** Read a release list. Call only AFTER its signature has been checked. Null if it is not one. */
export function parseManifest(text: string): ReleaseManifest | null {
  let m: Partial<ReleaseManifest> | null
  try {
    m = JSON.parse(text) as Partial<ReleaseManifest> | null
  } catch {
    return null
  }
  if (!m || m.v !== 1 || typeof m.commit !== 'string' || !/^[0-9a-f]{7,64}$/.test(m.commit) || !Number.isFinite(m.builtAt) || typeof m.repo !== 'string' || !m.assets || typeof m.assets !== 'object') return null
  const assets: ReleaseManifest['assets'] = {}
  for (const arch of ['arm64', 'x64'] as const) if (isAsset(m.assets[arch])) assets[arch] = m.assets[arch]
  return { v: 1, repo: m.repo, commit: m.commit, builtAt: Number(m.builtAt), engine: typeof m.engine === 'string' ? m.engine.slice(0, 40) : '', assets }
}

/**
 * Is this release something to install over the running build? Only if it is
 * for this browser, is a different build, and is newer: a release is never
 * allowed to take the browser BACK (an older build cannot read cookies a
 * newer one locked, and old builds are how fixed holes come back).
 */
export function isUpdate(manifest: ReleaseManifest, build: BuildInfo, arch: string): manifest is ReleaseManifest {
  if (!build.repo || manifest.repo.toLowerCase() !== build.repo.toLowerCase()) return false
  if (manifest.commit === build.commit) return false
  if (!(manifest.builtAt > build.builtAt)) return false
  return arch === 'arm64' || arch === 'x64' ? !!manifest.assets[arch] : false
}

/** What the interface shows. */
export interface UpdateState {
  /** Can this copy update itself at all? (A built Mac app with a release key, not `npm run dev`.) */
  supported: boolean
  phase: 'idle' | 'checking' | 'available' | 'downloading' | 'installing' | 'error'
  /** When the running build was made. */
  builtAt: number
  commit: string
  /** The newer build, when there is one. */
  next?: { builtAt: number; commit: string; size: number }
  /** 0…1 while downloading. */
  progress?: number
  /** Why the last attempt failed, in plain words. */
  error?: string
  checkedAt?: number
}

/** "owner/name" from a git remote address, or "". */
export function repoFromRemote(remote: string): string {
  const m = /github\.com[:/]([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?\s*$/.exec(remote.trim())
  return m ? `${m[1]}/${m[2]}` : ''
}
