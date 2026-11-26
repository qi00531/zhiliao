import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

const SIGNATURE_PREFIX = 'sha256='
const HEX_SHA256 = /^[0-9a-fA-F]{64}$/
const IV_BYTES = 12
const AUTH_TAG_BYTES = 16
const KEY_BYTES = 32

export function verifyGithubSignature(
  rawBody: Uint8Array,
  secret: string,
  signature: string | undefined,
): boolean {
  if (!signature || !signature.startsWith(SIGNATURE_PREFIX)) return false
  const providedHex = signature.slice(SIGNATURE_PREFIX.length)
  if (!HEX_SHA256.test(providedHex)) return false

  const expected = createHmac('sha256', secret).update(rawBody).digest()
  const provided = Buffer.from(providedHex, 'hex')
  if (provided.length !== expected.length) return false
  return timingSafeEqual(provided, expected)
}

export interface EncryptedPayload {
  ciphertext: Buffer
  iv: Buffer
  authTag: Buffer
}

function assertKey(key: Uint8Array): void {
  if (key.length !== KEY_BYTES) throw new Error('INVALID_PAYLOAD_KEY')
}

export function encryptPayload(rawBody: Uint8Array, key: Uint8Array): EncryptedPayload {
  assertKey(key)
  const iv = randomBytes(IV_BYTES)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const ciphertext = Buffer.concat([cipher.update(rawBody), cipher.final()])
  return { ciphertext, iv, authTag: cipher.getAuthTag() }
}

export function decryptPayload(
  input: { ciphertext: Uint8Array; iv: Uint8Array; authTag: Uint8Array },
  key: Uint8Array,
): Uint8Array {
  assertKey(key)
  if (input.iv.length !== IV_BYTES || input.authTag.length !== AUTH_TAG_BYTES) {
    throw new Error('INVALID_PAYLOAD_ENVELOPE')
  }
  const decipher = createDecipheriv('aes-256-gcm', key, input.iv)
  decipher.setAuthTag(input.authTag)
  try {
    return new Uint8Array(Buffer.concat([decipher.update(input.ciphertext), decipher.final()]))
  } catch {
    throw new Error('PAYLOAD_DECRYPTION_FAILED')
  }
}

export function hashClientToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex')
}
