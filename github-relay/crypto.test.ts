// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { decryptPayload, encryptPayload, hashClientToken, verifyGithubSignature } from './crypto'

const encoder = new TextEncoder()

describe('verifyGithubSignature', () => {
  it('verifies GitHub sha256 signatures with the raw bytes', () => {
    expect(verifyGithubSignature(
      encoder.encode('Hello, World!'),
      "It's a Secret to Everybody",
      'sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17',
    )).toBe(true)
  })

  it('rejects a one-byte payload change', () => {
    expect(verifyGithubSignature(
      encoder.encode('Hello, World?'),
      "It's a Secret to Everybody",
      'sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17',
    )).toBe(false)
  })

  it('rejects a wrong secret', () => {
    expect(verifyGithubSignature(
      encoder.encode('Hello, World!'),
      'wrong-secret',
      'sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17',
    )).toBe(false)
  })

  it('rejects missing, malformed, and wrong-length signatures', () => {
    expect(verifyGithubSignature(encoder.encode('x'), 'secret', undefined)).toBe(false)
    expect(verifyGithubSignature(encoder.encode('x'), 'secret', 'sha1=abcd')).toBe(false)
    expect(verifyGithubSignature(encoder.encode('x'), 'secret', 'sha256=not-hex')).toBe(false)
    expect(verifyGithubSignature(encoder.encode('x'), 'secret', 'sha256=abcd')).toBe(false)
  })
})

describe('payload encryption', () => {
  const key = Buffer.alloc(32, 3)

  it('encrypts and authenticates a payload', () => {
    const sealed = encryptPayload(encoder.encode('{"private":true}'), key)
    expect(sealed.ciphertext).not.toEqual(Buffer.from('{"private":true}'))
    expect(sealed.iv).toHaveLength(12)
    expect(sealed.authTag).toHaveLength(16)
    expect(decryptPayload(sealed, key)).toEqual(encoder.encode('{"private":true}'))
  })

  it('uses a fresh IV for every encryption', () => {
    const first = encryptPayload(encoder.encode('same'), key)
    const second = encryptPayload(encoder.encode('same'), key)
    expect(first.iv.equals(second.iv)).toBe(false)
    expect(first.ciphertext.equals(second.ciphertext)).toBe(false)
  })

  it('rejects a tampered authentication tag', () => {
    const sealed = encryptPayload(encoder.encode('private'), key)
    sealed.authTag[0] ^= 1
    expect(() => decryptPayload(sealed, key)).toThrow('PAYLOAD_DECRYPTION_FAILED')
  })

  it('rejects a tampered ciphertext', () => {
    const sealed = encryptPayload(encoder.encode('private'), key)
    sealed.ciphertext[0] ^= 1
    expect(() => decryptPayload(sealed, key)).toThrow('PAYLOAD_DECRYPTION_FAILED')
  })

  it('rejects invalid key and IV lengths', () => {
    expect(() => encryptPayload(encoder.encode('x'), Buffer.alloc(31))).toThrow('INVALID_PAYLOAD_KEY')
    const sealed = encryptPayload(encoder.encode('x'), key)
    expect(() => decryptPayload({ ...sealed, iv: Buffer.alloc(8) }, key)).toThrow('INVALID_PAYLOAD_ENVELOPE')
  })
})

describe('hashClientToken', () => {
  it('hashes tokens deterministically without revealing them', () => {
    const hash = hashClientToken('c'.repeat(32))
    expect(hash).toBe(hashClientToken('c'.repeat(32)))
    expect(hash).toMatch(/^[0-9a-f]{64}$/)
    expect(hash).not.toContain('c'.repeat(32))
    expect(hash).not.toBe(hashClientToken('d'.repeat(32)))
  })
})
