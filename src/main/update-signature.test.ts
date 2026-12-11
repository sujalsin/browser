import { generateKeyPairSync, sign, verify } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import type { ReleaseManifest } from '../shared/update'

const manifest = (over: Partial<ReleaseManifest> = {}): ReleaseManifest => ({
  v: 1,
  repo: 'sujalsin/browser',
  commit: 'b'.repeat(40),
  builtAt: 2000,
  engine: '45.2.1+wvcus',
  assets: { arm64: { name: 'Browser-arm64.zip', sha256: 'a'.repeat(64), size: 100 } },
  ...over,
})

describe('the signature', () => {
  it('made the way the release script makes it is accepted, and any change to the list is not', () => {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519')
    const bytes = Buffer.from(JSON.stringify(manifest()))
    const signature = sign(null, bytes, privateKey)
    expect(verify(null, bytes, publicKey, signature)).toBe(true)
    expect(verify(null, Buffer.from(JSON.stringify(manifest({ builtAt: 2001 }))), publicKey, signature)).toBe(false)
    const other = generateKeyPairSync('ed25519')
    expect(verify(null, bytes, other.publicKey, signature)).toBe(false)
  })
})
