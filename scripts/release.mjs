#!/usr/bin/env node
// Publish a build that every installed copy of the browser can update itself to.
//
//   npm run release                on the Mac you build on (Apple Silicon is quickest)
//   npm run release -- --dry-run   only say what would be done
//
// It builds the app for both kinds of Mac, has each signed for protected
// video, zips them, writes a list of what is in the release (release.json)
// and signs that list with your release key, then uploads everything to a
// GitHub Release. The other Mac's browser then shows "Install and Restart"
// in Settings → Security (it looks once a day, or press Check Now).
//
// The release key is made the first time, and stays on this Mac:
//   ~/Library/Application Support/Browser Release/update-key.pem
// Its public half is committed to the project (build/update-key.pub) and baked
// into every build. Installed copies accept only releases signed with it, so
// nobody else can make your browser install something. Keep a copy of the
// key file somewhere safe: without it you cannot publish updates that
// existing copies accept (they would need installing by hand once).
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto'
import { chmodSync, createReadStream, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const flags = new Set(process.argv.slice(2))
if (process.env.npm_config_dry_run === 'true') flags.add('--dry-run')
const dry = flags.has('--dry-run')
const APP = 'Browser.app'
const KEY_FILE = join(homedir(), 'Library', 'Application Support', 'Browser Release', 'update-key.pem')
const PUBLIC_FILE = join(root, 'build', 'update-key.pub')

const say = (text) => console.log(`\n▸ ${text}`)
const fail = (text) => {
  console.error(`\n✗ ${text}`)
  process.exit(1)
}
function run(cmd, args, { env } = {}) {
  if (dry) return void console.log(`    would run: ${cmd} ${args.join(' ')}`)
  const result = spawnSync(cmd, args, { cwd: root, stdio: 'inherit', env: { ...process.env, ...env } })
  if (result.status !== 0) fail(`"${cmd} ${args.join(' ')}" did not finish (see above).`)
}
const out = (cmd, args) => {
  try {
    return execFileSync(cmd, args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return ''
  }
}
const has = (cmd) => spawnSync('which', [cmd], { stdio: 'ignore' }).status === 0

if (process.platform !== 'darwin' && !dry) fail('Releases are made on a Mac. (Add --dry-run to see the steps.)')

// ── before anything is built ──
say('Checking')
if (!dry) {
  if (!has('gh')) fail('The GitHub command-line tool is needed to upload:\n\n  brew install gh\n  gh auth login')
  if (spawnSync('gh', ['auth', 'status'], { cwd: root, stdio: 'ignore' }).status !== 0) fail('Sign the GitHub tool in first:\n\n  gh auth login')
  const builder = (() => {
    try {
      return JSON.parse(readFileSync(join(root, 'node_modules', 'electron-builder', 'package.json'), 'utf8')).version
    } catch {
      return ''
    }
  })()
  if (!(Number(builder.split('.')[0]) >= 26)) fail(`The build tool here is electron-builder ${builder || '(missing)'}; run "npm run update" once first, it puts the right one back.`)
}

// The release key: made once, kept on this Mac only.
let privateKey
if (existsSync(KEY_FILE)) {
  privateKey = createPrivateKey(readFileSync(KEY_FILE, 'utf8'))
} else {
  console.log(`  Making your release key (first release): ${KEY_FILE}`)
  privateKey = generateKeyPairSync('ed25519').privateKey
  if (!dry) {
    mkdirSync(dirname(KEY_FILE), { recursive: true, mode: 0o700 })
    writeFileSync(KEY_FILE, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 })
    chmodSync(KEY_FILE, 0o600)
  }
}
const publicPem = createPublicKey(privateKey).export({ type: 'spki', format: 'pem' })
const committedKey = existsSync(PUBLIC_FILE) ? readFileSync(PUBLIC_FILE, 'utf8') : ''
if (committedKey && committedKey.trim() !== publicPem.trim() && !flags.has('--new-key')) {
  fail(
    'The release key on this Mac is not the one the project (and every installed copy) expects.\n' +
      `Restore your copy of the key to:\n  ${KEY_FILE}\n\n` +
      'If it is lost for good: run again with  -- --new-key . Copies already installed will not accept\n' +
      'releases made with a new key; install the next build on them by hand once (see README).',
  )
}

// Everything in the release must be exactly what is on GitHub: no changes of your own lying around.
const dirty = out('git', ['status', '--porcelain', '--untracked-files=no'])
if (dirty && !dry) fail(`The project has changes that are not committed:\n${dirty}\n\nCommit and push them (or put them aside) first; a release is made from what is on GitHub.`)

if (committedKey.trim() !== publicPem.trim()) {
  console.log('  Adding the public half of the release key to the project (build/update-key.pub).')
  if (!dry) writeFileSync(PUBLIC_FILE, publicPem)
  run('git', ['add', 'build/update-key.pub'])
  run('git', ['commit', '-m', 'Release key (public half) for self-updates'])
}
// Talk to GitHub with the login of the GitHub tool (checked above), for these
// commands only. Plain git on a Mac that has only ever downloaded the project
// has no login of its own and would stop to ask for a user name and password,
// which GitHub no longer accepts.
const withLogin = ['-c', 'credential.helper=', '-c', 'credential.helper=!gh auth git-credential']
// Anything published since this copy was last brought up to date comes in first, so the push fits on top.
run('git', [...withLogin, 'pull', '--rebase'])
run('git', [...withLogin, 'push'])
const commit = dry ? '0'.repeat(40) : out('git', ['rev-parse', 'HEAD'])
if (!dry && !out('git', ['branch', '-r', '--contains', commit])) fail('This commit is not on GitHub yet. Push it first.')
const remote = out('git', ['remote', 'get-url', 'origin'])
const repo = /github\.com[:/]([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/.exec(remote)?.slice(1, 3).join('/') ?? ''
if (!repo && !dry) fail(`Cannot tell which GitHub project this is from its address (${remote}).`)

// ── build both ──
const builtAt = Date.now()
say('Building the code')
run('npx', ['electron-vite', 'build'], { env: { BROWSER_BUILT_AT: String(builtAt) } })
const kinds = [
  { arch: 'arm64', dir: 'mac-arm64', label: 'Apple Silicon' },
  { arch: 'x64', dir: 'mac', label: 'Intel' },
]
const outDir = join(root, 'dist', 'release')
if (!dry) {
  rmSync(outDir, { recursive: true, force: true })
  mkdirSync(outDir, { recursive: true })
}
const sha256 = (file) =>
  new Promise((done, bad) => {
    const hash = createHash('sha256')
    createReadStream(file).on('data', (d) => hash.update(d)).on('end', () => done(hash.digest('hex'))).on('error', bad)
  })
const verifyVideo = (dir) => {
  let r = spawnSync('evs-vmp', ['verify-pkg', dir], { cwd: root, stdio: 'ignore' })
  if (r.error?.code === 'ENOENT') r = spawnSync('python3', ['-m', 'castlabs_evs.vmp', 'verify-pkg', dir], { cwd: root, stdio: 'ignore' })
  return r.status === 0
}

const assets = {}
for (const kind of kinds) {
  say(`Building the app for ${kind.label} Macs`)
  run('npx', ['electron-builder', '--mac', `--${kind.arch}`, '--dir'])
  const appDir = join(root, 'dist', kind.dir)
  const app = join(appDir, APP)
  if (dry) continue
  if (!existsSync(app)) fail(`No app was built in dist/${kind.dir}.`)
  const made = out('lipo', ['-archs', join(app, 'Contents', 'MacOS', 'Browser')])
  if (!made.split(/\s+/).includes(kind.arch === 'arm64' ? 'arm64' : 'x86_64')) fail(`dist/${kind.dir} holds a build for ${made}, not for ${kind.label}.`)
  if (!verifyVideo(appDir) && !flags.has('--allow-no-video')) {
    fail(
      `The ${kind.label} build has no valid Widevine signature, so Netflix and the like would not play in it.\n` +
        'See "Signing:" in the output above for the reason. To release it anyway:  npm run release -- --allow-no-video',
    )
  }
  const name = `Browser-${kind.arch}.zip`
  const zip = join(outDir, name)
  // The same way Finder compresses an app: keeps its signature and links intact.
  run('ditto', ['-c', '-k', '--keepParent', '--sequesterRsrc', app, zip])
  assets[kind.arch] = { name, sha256: await sha256(zip), size: statSync(zip).size }
}

// ── the signed list ──
say('Signing the release')
const engine = (() => {
  try {
    return String(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).devDependencies.electron).split('#v')[1] ?? ''
  } catch {
    return ''
  }
})()
const manifest = JSON.stringify({ v: 1, repo, commit, builtAt, engine, assets }, null, 2)
const signature = sign(null, Buffer.from(manifest), privateKey).toString('base64')
if (!dry) {
  writeFileSync(join(outDir, 'release.json'), manifest)
  writeFileSync(join(outDir, 'release.json.sig'), signature + '\n')
}

// ── upload ──
const stamp = new Date(builtAt).toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 13)
const tag = `build-${stamp}-${commit.slice(0, 7)}`
const notes = out('git', ['log', '-8', '--pretty=- %s']) || 'New build.'
say(`Uploading to GitHub as ${tag}`)
run('gh', ['release', 'create', tag, ...Object.values(assets).map((a) => join(outDir, a.name)), join(outDir, 'release.json'), join(outDir, 'release.json.sig'), '--title', `Build ${new Date(builtAt).toLocaleString()}`, '--notes', notes, '--target', commit, '--latest'])

console.log(
  `\n✓ Released.${dry ? ' (Nothing was changed: this was a dry run.)' : ''}\n\n` +
    '  Other Mac: Settings → Security → This browser → Check Now → Install and Restart.\n' +
    '  This Mac:  the same, or  npm run update -- --install\n' +
    '  A Mac that has never had the browser:\n' +
    `    curl -fsSL https://raw.githubusercontent.com/${repo || 'OWNER/REPO'}/main/scripts/install.sh | bash\n`,
)
