import { describe, expect, it } from 'vitest'
import { isUpdate, parseManifest, repoFromRemote, type BuildInfo, type ReleaseManifest } from './update'

const SHA = 'a'.repeat(64)
const manifest = (over: Partial<ReleaseManifest> = {}): ReleaseManifest => ({
  v: 1,
  repo: 'sujalsin/browser',
  commit: 'b'.repeat(40),
  builtAt: 2000,
  engine: '45.2.1+wvcus',
  assets: { arm64: { name: 'Browser-arm64.zip', sha256: SHA, size: 100 }, x64: { name: 'Browser-x64.zip', sha256: SHA, size: 120 } },
  ...over,
})
const build = (over: Partial<BuildInfo> = {}): BuildInfo => ({ commit: 'c'.repeat(40), builtAt: 1000, repo: 'sujalsin/browser', updateKey: 'key', ...over })

describe('parseManifest', () => {
  it('reads a release list', () => {
    expect(parseManifest(JSON.stringify(manifest()))).toEqual(manifest())
  })
  it('refuses anything else', () => {
    for (const bad of ['', 'not json', 'null', '[]', '{}', JSON.stringify({ ...manifest(), v: 2 }), JSON.stringify({ ...manifest(), commit: 'not-a-commit' }), JSON.stringify({ ...manifest(), builtAt: 'soon' }), JSON.stringify({ ...manifest(), assets: null })]) {
      expect(parseManifest(bad)).toBeNull()
    }
  })
  it('drops apps with an odd name, checksum or size', () => {
    const odd = manifest({ assets: { arm64: { name: '../../evil.zip', sha256: SHA, size: 1 }, x64: { name: 'ok.zip', sha256: 'short', size: 1 } } })
    expect(parseManifest(JSON.stringify(odd))!.assets).toEqual({})
    expect(parseManifest(JSON.stringify(manifest({ assets: { x64: { name: 'ok.zip', sha256: SHA, size: -5 } } })))!.assets).toEqual({})
  })
})

describe('isUpdate', () => {
  it('offers a newer, different build for this kind of Mac', () => {
    expect(isUpdate(manifest(), build(), 'arm64')).toBe(true)
    expect(isUpdate(manifest(), build(), 'x64')).toBe(true)
  })
  it('never offers the build that is already running', () => {
    expect(isUpdate(manifest(), build({ commit: 'b'.repeat(40) }), 'arm64')).toBe(false)
  })
  it('never goes back to an older build', () => {
    expect(isUpdate(manifest({ builtAt: 500 }), build(), 'arm64')).toBe(false)
    expect(isUpdate(manifest({ builtAt: 1000 }), build(), 'arm64')).toBe(false)
  })
  it('ignores releases of some other project, and Macs it has no app for', () => {
    expect(isUpdate(manifest({ repo: 'someone/else' }), build(), 'arm64')).toBe(false)
    expect(isUpdate(manifest(), build({ repo: '' }), 'arm64')).toBe(false)
    expect(isUpdate(manifest({ assets: { x64: manifest().assets.x64 } }), build(), 'arm64')).toBe(false)
    expect(isUpdate(manifest(), build(), 'ia32')).toBe(false)
  })
})

describe('repoFromRemote', () => {
  it('reads the project from the usual forms of a GitHub address', () => {
    expect(repoFromRemote('https://github.com/sujalsin/browser')).toBe('sujalsin/browser')
    expect(repoFromRemote('https://github.com/sujalsin/browser.git\n')).toBe('sujalsin/browser')
    expect(repoFromRemote('git@github.com:sujalsin/browser.git')).toBe('sujalsin/browser')
  })
  it('gives nothing for anything else', () => {
    expect(repoFromRemote('https://gitlab.com/a/b')).toBe('')
    expect(repoFromRemote('')).toBe('')
  })
})
