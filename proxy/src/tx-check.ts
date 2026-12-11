/**
 * Guard for the RPC relay routes (`/v1/swap/simulate`, `/v1/swap/send`): they forward only Jupiter
 * swap transactions, so the proxy's RPC endpoint cannot be used as a free general-purpose relay.
 *
 * A transaction qualifies when it calls the Jupiter program at the top level and every top-level
 * program is one a Jupiter Swap V2 `/build` transaction uses (the same set the app accepts in
 * app/features/swap/build-tx.ts). Top-level program ids always sit in the message's static keys
 * (the runtime rejects a program loaded from a lookup table), so no lookup-table read is needed.
 */
export const JUPITER_PROGRAM = 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4'

export const RELAY_PROGRAMS: readonly string[] = [
  'ComputeBudget111111111111111111111111111111',
  '11111111111111111111111111111111',
  'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
  'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',
  'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL',
  JUPITER_PROGRAM,
]

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'

/** Base58 -> bytes (for 32-byte keys; leading '1's are leading zero bytes). */
export function base58ToBytes(text: string, size = 32): Uint8Array {
  let n = 0n
  for (const ch of text) {
    const v = ALPHABET.indexOf(ch)
    if (v < 0) throw new Error(`not base58: ${text}`)
    n = n * 58n + BigInt(v)
  }
  const out = new Uint8Array(size)
  for (let i = size - 1; i >= 0 && n > 0n; i--) {
    out[i] = Number(n & 0xffn)
    n >>= 8n
  }
  if (n > 0n) throw new Error(`base58 value longer than ${size} bytes: ${text}`)
  return out
}

const hex = (b: Uint8Array) => Buffer.from(b).toString('hex')
const ALLOWED = new Set(RELAY_PROGRAMS.map((p) => hex(base58ToBytes(p))))
const JUPITER = hex(base58ToBytes(JUPITER_PROGRAM))

class Reader {
  private at = 0
  constructor(private readonly bytes: Uint8Array) {}
  get done() {
    return this.at === this.bytes.length
  }
  take(n: number): Uint8Array {
    if (n < 0 || this.at + n > this.bytes.length) throw new Error('truncated transaction')
    const out = this.bytes.subarray(this.at, this.at + n)
    this.at += n
    return out
  }
  u8(): number {
    return this.take(1)[0]!
  }
  /** Solana's compact-u16 ("shortvec"): 7 bits per byte, at most 3 bytes. */
  shortvec(): number {
    let value = 0
    for (let i = 0; i < 3; i++) {
      const byte = this.u8()
      value |= (byte & 0x7f) << (7 * i)
      if ((byte & 0x80) === 0) return value
    }
    throw new Error('bad length prefix')
  }
}

/** Top-level program ids (hex) of a base64 wire transaction (legacy or v0). Throws if it does not parse. */
export function topLevelPrograms(base64: string): string[] {
  const r = new Reader(Buffer.from(base64, 'base64'))
  r.take(r.shortvec() * 64)
  const first = r.u8()
  const versioned = (first & 0x80) !== 0
  if (versioned && (first & 0x7f) !== 0) throw new Error('unsupported transaction version')
  // Header: required signatures, readonly signed, readonly unsigned (the first byte is it for legacy).
  r.take(versioned ? 3 : 2)
  const keyCount = r.shortvec()
  const keys = Array.from({ length: keyCount }, () => hex(r.take(32)))
  r.take(32) // recent blockhash
  const programs: string[] = []
  const ixCount = r.shortvec()
  for (let i = 0; i < ixCount; i++) {
    const index = r.u8()
    const program = keys[index]
    if (program === undefined) throw new Error('program id outside the static keys')
    programs.push(program)
    r.take(r.shortvec())
    r.take(r.shortvec())
  }
  if (versioned) {
    const tables = r.shortvec()
    for (let i = 0; i < tables; i++) {
      r.take(32)
      r.take(r.shortvec())
      r.take(r.shortvec())
    }
  }
  if (!r.done) throw new Error('trailing bytes')
  return programs
}

/** True when the transaction is a Jupiter swap built from the expected programs only. */
export function isJupiterSwapTransaction(base64: string): boolean {
  try {
    const programs = topLevelPrograms(base64)
    return programs.includes(JUPITER) && programs.every((p) => ALLOWED.has(p))
  } catch {
    return false
  }
}
