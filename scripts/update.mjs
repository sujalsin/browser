#!/usr/bin/env node
// One command to bring the installed browser up to date:
//
//   npm run update                 newest code, build for this Mac, replace the app, open it
//   npm run update -- --engine     also move to the newest engine first (Chromium security fixes)
//   npm run update -- --no-pull    build what is here (for your own changes)
//   npm run update -- --install    install what is already built in dist/ (no pull, no build)
//   npm run update -- --dry-run    only say what would be done
//
// The browser is closed just before it is replaced and opened again afterwards;
// your tabs come back as they were.
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, readFileSync, accessSync, constants } from 'node:fs'
import { homedir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const flags = new Set(process.argv.slice(2))
// "npm run update --no-pull" (without the "--" npm wants before a script's own
// flags) never reaches this script as a flag; npm turns it into a setting. Accept that too.
if (process.env.npm_config_pull === '' || process.env.npm_config_pull === 'false') flags.add('--no-pull')
if (process.env.npm_config_dry_run === 'true') flags.add('--dry-run')
if (process.env.npm_config_engine === 'true') flags.add('--engine')
const dry = flags.has('--dry-run')
const APP = 'Browser.app'
const BUNDLE_ID = 'dev.local.browser'

const say = (text) => console.log(`\n▸ ${text}`)
const fail = (text) => {
  console.error(`\n✗ ${text}`)
  process.exit(1)
}

/** Run a command in the project folder, showing its output. Stops everything if it fails. */
function run(cmd, args, { quiet = false, allowFail = false } = {}) {
  if (dry) return console.log(`    would run: ${cmd} ${args.join(' ')}`), ''
  const result = spawnSync(cmd, args, { cwd: root, stdio: quiet ? ['ignore', 'pipe', 'pipe'] : 'inherit', encoding: 'utf8' })
  if (result.status !== 0 && !allowFail) fail(`"${cmd} ${args.join(' ')}" did not finish (see above).`)
  return result.stdout ?? ''
}
const out = (cmd, args) => {
  try {
    return execFileSync(cmd, args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return ''
  }
}

if (process.platform !== 'darwin' && !dry && !flags.has('--only-pull')) fail('This installs the Mac app; run it on the Mac. (Add --dry-run to see the steps.)')

// Which Mac is this? Node started under Rosetta says "x64" on Apple Silicon.
const translated = out('sysctl', ['-n', 'sysctl.proc_translated']) === '1'
const arch = process.arch === 'arm64' || translated ? 'arm64' : 'x64'
console.log(`Updating the browser for this Mac (${arch === 'arm64' ? 'Apple Silicon' : 'Intel'}).`)

// 1. Newest code.
const NPM_FILES = ['package.json', 'package-lock.json']
const changedFiles = () => out('git', ['diff', '--name-only', 'HEAD']).split('\n').filter(Boolean)

/**
 * Packages whose version in package.json differs from what the project is made
 * for. The engine ("electron") is left out: moving to a newer one is the one
 * change you are meant to make yourself (npm run engine:update).
 */
function strayPackages() {
  const deps = (text) => {
    try {
      const p = JSON.parse(text)
      return { ...p.dependencies, ...p.devDependencies }
    } catch {
      return {}
    }
  }
  const wanted = deps(out('git', ['show', 'HEAD:package.json']))
  const here = deps(readFileSync(join(root, 'package.json'), 'utf8'))
  return Object.keys({ ...wanted, ...here })
    .filter((name) => name !== 'electron' && wanted[name] !== here[name])
    .map((name) => `    ${name}: ${here[name] ?? '(removed)'} here, the project needs ${wanted[name] ?? '(not used)'}`)
}

/**
 * npm rewrites package.json and package-lock.json by itself. Two very
 * different cases:
 *  - only the engine line (or the lock file) changed: keep it across the update;
 *  - other packages changed version (what `npm audit fix --force` does: it
 *    "fixes" warnings by installing versions this project does not build
 *    with): put the project's versions back. Yours are kept in the stash.
 */
function settleNpmFiles(pull) {
  const files = changedFiles()
  const mine = files.filter((f) => !NPM_FILES.includes(f))
  if (mine.length && pull && !dry) {
    fail(`You have changes of your own in the project:\n${mine.map((f) => `  ${f}`).join('\n')}\n\nCommit them, or build what is here with:\n\n  npm run update -- --no-pull\n\n(mind the "--" in the middle).`)
  }
  const npmFiles = files.filter((f) => NPM_FILES.includes(f))
  if (!npmFiles.length || dry) return pull && run('git', ['pull', '--ff-only'])

  const stray = strayPackages()
  if (stray.length) {
    console.log(
      `  package.json asks for versions of the build tools that this project does not build with:\n${stray.join('\n')}\n` +
        '  (This is what "npm audit fix --force" leaves behind.) Putting the project\'s versions back.\n' +
        '  Yours are kept: "git stash list" shows them, "git stash drop" throws them away.',
    )
    run('git', ['stash', 'push', '--quiet', '--', ...npmFiles])
    if (pull) run('git', ['pull', '--ff-only'])
    return
  }
  if (!pull) return
  console.log(`  Setting aside what npm changed in ${npmFiles.join(' and ')} while the new version comes in.`)
  run('git', ['stash', 'push', '--quiet', '--', ...npmFiles])
  run('git', ['pull', '--ff-only'])
  const back = spawnSync('git', ['stash', 'pop', '--quiet'], { cwd: root, encoding: 'utf8' })
  if (back.status === 0) return console.log('  …and put back.')
  // The new version changed the same lines. The new version wins; the old lines stay in the stash.
  run('git', ['checkout', 'HEAD', '--', ...npmFiles])
  console.log(
    '  They did not fit the new version, so the new version is used.\n' +
      '  (If you had moved to a newer engine yourself, add --engine to do that again:  npm run update -- --engine)\n' +
      '  The old lines are kept: "git stash list" shows them, "git stash drop" throws them away.',
  )
}

const installOnly = flags.has('--install')
if (!installOnly) {
  say(flags.has('--no-pull') ? 'Checking the project' : 'Getting the newest version')
  settleNpmFiles(!flags.has('--no-pull'))
}
if (flags.has('--only-pull')) process.exit(0)

if (!installOnly) {
  // 2. What the project needs (quick when nothing changed).
  say('Installing what the project needs')
  run('npm', ['install', '--no-audit', '--no-fund'])
  if (flags.has('--engine')) {
    say('Moving to the newest engine')
    run('node', ['scripts/update-engine.mjs'])
  }

  // The build tool must be the one this project is made for: an older one fetches
  // the engine from an address that does not exist and cannot harden the app.
  if (!dry) {
    let builder = ''
    try {
      builder = JSON.parse(readFileSync(join(root, 'node_modules', 'electron-builder', 'package.json'), 'utf8')).version
    } catch {
      // not installed at all
    }
    if (!(Number(builder.split('.')[0]) >= 26)) {
      fail(
        `The build tool installed here is electron-builder ${builder || '(missing)'}; this project needs 26 or newer.\n` +
          'Put the project\'s own versions back and try again:\n\n  git checkout -- package.json package-lock.json\n  npm install\n  npm run update',
      )
    }
  }

  // 3. Build the app only (no disk image: quicker, and nothing to drag).
  say('Building (a few minutes on the Intel Mac)')
  run('npx', ['electron-vite', 'build'])
  run('npx', ['electron-builder', '--mac', `--${arch}`, '--dir'])

}

/**
 * The app built for THIS Mac: dist/mac-arm64/ on Apple Silicon, dist/mac/ on
 * Intel. Never "whichever is newest": an Intel build made earlier for the other
 * Mac sits right next to it, and installing that one on Apple Silicon runs the
 * browser through Rosetta (slower, and macOS warns that it will stop opening).
 */
const builtDir = join(root, 'dist', arch === 'arm64' ? 'mac-arm64' : 'mac')
const built = dry || existsSync(join(builtDir, APP)) ? join(builtDir, APP) : null
if (!built) fail(installOnly ? 'There is no built app in dist/ yet. Run "npm run update" first.' : 'The build finished but no app was found in dist/.')

// Belt and braces: is what is about to be installed really for this Mac's processor?
if (!dry) {
  const made = out('lipo', ['-archs', join(built, 'Contents', 'MacOS', 'Browser')])
  const wanted = arch === 'arm64' ? 'arm64' : 'x86_64'
  if (made && !made.split(/\s+/).includes(wanted)) fail(`The app in ${builtDir} is built for ${made}, but this Mac needs ${wanted}. Run "npm run update" to build the right one.`)
}

// Will protected video play? The Widevine signature is asked for during the
// build, and the build carries on without it; say so here rather than let it
// be discovered in front of Netflix.
let videoOk = true
if (!dry) {
  const verify = (cmd, args) => spawnSync(cmd, args, { cwd: root, stdio: 'ignore' })
  let checked = verify('evs-vmp', ['verify-pkg', dirname(built)])
  if (checked.error?.code === 'ENOENT') checked = verify('python3', ['-m', 'castlabs_evs.vmp', 'verify-pkg', dirname(built)])
  videoOk = checked.status === 0
}

// Where it lives: next to the one already installed, else /Applications, else ~/Applications.
function writable(dir) {
  try {
    accessSync(dir, constants.W_OK)
    return true
  } catch {
    return false
  }
}
const places = ['/Applications', join(homedir(), 'Applications')]
const installedIn = places.find((dir) => existsSync(join(dir, APP)))
const target = join(installedIn ?? (writable('/Applications') || dry ? '/Applications' : join(homedir(), 'Applications')), APP)

// 4. Close the browser, replace it, open it.
say('Closing the browser')

/**
 * Process ids of this browser, and only this browser: the program inside an
 * app bundle called exactly "Browser.app". (A looser match also "found" Brave
 * Browser, Tor Browser and the like, and then waited for them to quit.)
 */
function running() {
  return out('ps', ['-axww', '-o', 'pid=,comm='])
    .split('\n')
    .map((line) => /^\s*(\d+)\s+(.*)$/.exec(line))
    .filter((m) => m && m[2].trim().endsWith(`/${APP}/Contents/MacOS/Browser`))
    .map((m) => Number(m[1]))
}
const waitGone = (seconds) => {
  for (let i = 0; i < seconds * 2 && running().length; i++) spawnSync('sleep', ['0.5'])
  return running().length === 0
}
if (!dry && running().length) {
  // Ask nicely, the way ⌘Q does. (Needs your permission for Terminal to control the browser; macOS asks once.)
  run('osascript', ['-e', `if application id "${BUNDLE_ID}" is running then tell application id "${BUNDLE_ID}" to quit`], { quiet: true, allowFail: true })
  if (!waitGone(8)) {
    // Not allowed, or not heard: the ordinary "please finish" signal, which also saves and quits.
    for (const pid of running()) spawnSync('kill', ['-TERM', String(pid)])
    if (!waitGone(10)) {
      console.log('  It is still open. Quit it with ⌘Q (closing the window is not enough); waiting for up to two minutes…')
      if (!waitGone(120)) fail('The browser is still running. Quit it (⌘Q), then install what was just built without building again:\n\n  npm run update -- --install')
    }
  }
}

say(`Installing to ${target}`)
if (!dry && !existsSync(dirname(target))) run('mkdir', ['-p', dirname(target)])
// Copy next to the old one first, then swap: a failed copy leaves the old app in place.
run('rm', ['-rf', `${target}.new`])
run('ditto', [built, `${target}.new`])
run('rm', ['-rf', target])
run('mv', [`${target}.new`, target])

say('Opening it')
run('open', [target])

if (!videoOk) {
  console.log(
    '\n⚠ Protected video (Netflix, Spotify, Disney+) will NOT play in this build: the Widevine signature\n' +
      '  was not obtained. Look for "Signing:" in the output above for the reason. Everything else works.',
  )
}
console.log(
  `\n✓ Done.${dry ? ' (Nothing was changed: this was a dry run.)' : ''}\n\n` +
    '  If macOS asks whether "Browser" may use "Browser Safe Storage" in your keychain,\n' +
    '  enter your Mac password and choose "Always Allow". It asks once after each update,\n' +
    '  because to macOS a rebuilt app is a new app.\n',
)
