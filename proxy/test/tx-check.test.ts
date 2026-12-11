import { describe, expect, it } from 'vitest'
import { base58ToBytes, isJupiterSwapTransaction, JUPITER_PROGRAM, topLevelPrograms } from '../src/tx-check.ts'
import buildFixture from '../../app/features/swap/fixtures/build-sol-usdc-fee20.json'
import { wireTx } from './tx-fixtures.ts'

const COMPUTE = 'ComputeBudget111111111111111111111111111111'
const SYSTEM = '11111111111111111111111111111111'
const TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
const ATA = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'
const MEMO = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr'

describe('relay guard: Jupiter swap transactions only', () => {
  it('decodes base58 keys to 32 bytes', () => {
    expect(base58ToBytes(SYSTEM)).toEqual(new Uint8Array(32))
    expect(Buffer.from(base58ToBytes(JUPITER_PROGRAM)).toString('hex')).toHaveLength(64)
  })

  it('accepts a /build-shaped swap, v0 with lookup tables or legacy', () => {
    const programs = [COMPUTE, COMPUTE, ATA, SYSTEM, TOKEN, JUPITER_PROGRAM, TOKEN]
    expect(isJupiterSwapTransaction(wireTx(programs, { lookupTables: 2 }))).toBe(true)
    expect(isJupiterSwapTransaction(wireTx(programs, { legacy: true }))).toBe(true)
    expect(topLevelPrograms(wireTx(programs))).toHaveLength(programs.length)
  })

  it('accepts exactly the programs the fixture /build response uses', () => {
    const fixture = buildFixture as Record<string, unknown>
    const used = new Set<string>()
    for (const key of ['computeBudgetInstructions', 'setupInstructions', 'otherInstructions']) {
      for (const ix of (fixture[key] as { programId: string }[] | undefined) ?? []) used.add(ix.programId)
    }
    for (const key of ['swapInstruction', 'cleanupInstruction', 'tipInstruction']) {
      const ix = fixture[key] as { programId: string } | null | undefined
      if (ix) used.add(ix.programId)
    }
    expect(isJupiterSwapTransaction(wireTx([...used]))).toBe(true)
  })

  it('refuses transactions that are not Jupiter swaps', () => {
    expect(isJupiterSwapTransaction(wireTx([SYSTEM]))).toBe(false) // a plain transfer
    expect(isJupiterSwapTransaction(wireTx([COMPUTE, TOKEN]))).toBe(false) // no Jupiter call
    expect(isJupiterSwapTransaction(wireTx([JUPITER_PROGRAM, MEMO]))).toBe(false) // an extra program
  })

  it('refuses bytes that do not parse as a transaction', () => {
    const good = Buffer.from(wireTx([JUPITER_PROGRAM]), 'base64')
    expect(isJupiterSwapTransaction('A'.repeat(100))).toBe(false)
    expect(isJupiterSwapTransaction(good.subarray(0, good.length - 1).toString('base64'))).toBe(false)
    expect(isJupiterSwapTransaction(Buffer.concat([good, Buffer.from([0])]).toString('base64'))).toBe(false)
    const v1 = Buffer.from(good)
    v1[65] = 0x81 // version prefix byte after one signature
    expect(isJupiterSwapTransaction(v1.toString('base64'))).toBe(false)
  })
})
