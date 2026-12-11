import { base58ToBytes } from '../src/tx-check.ts'

const shortvec = (n: number): number[] => {
  const out: number[] = []
  do {
    let byte = n & 0x7f
    n >>= 7
    if (n) byte |= 0x80
    out.push(byte)
  } while (n)
  return out
}

/**
 * A base64 wire transaction (v0 by default) whose instructions call `programs` in order. Only the
 * shape matters for the relay guard; nothing here is a valid signature.
 */
export function wireTx(programs: string[], opts: { legacy?: boolean; lookupTables?: number } = {}): string {
  const payer = 'E1UPn58B6iK4Aw6QWiRSVboTCchRoe9xVVaSnB43xKvj'
  const keys = [payer, ...new Set(programs)]
  const bytes: number[] = [...shortvec(1), ...new Array(64).fill(0)]
  if (!opts.legacy) bytes.push(0x80)
  bytes.push(1, 0, keys.length - 1)
  bytes.push(...shortvec(keys.length))
  for (const k of keys) bytes.push(...base58ToBytes(k))
  bytes.push(...new Array(32).fill(7))
  bytes.push(...shortvec(programs.length))
  for (const p of programs) bytes.push(keys.indexOf(p), ...shortvec(1), 0, ...shortvec(2), 1, 2)
  if (!opts.legacy) {
    const tables = opts.lookupTables ?? 0
    bytes.push(...shortvec(tables))
    for (let i = 0; i < tables; i++) bytes.push(...new Array(32).fill(9), ...shortvec(1), 0, ...shortvec(1), 1)
  }
  return Buffer.from(bytes).toString('base64')
}
