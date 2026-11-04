import { getCompiledTransactionMessageDecoder, getTransactionDecoder } from '@solana/kit'
import { Base64 } from 'js-base64'
import { describe, expect, it } from 'vitest'
import {
  assembleBuildTransaction,
  clampedUnitPrice,
  COMPUTE_BUDGET_PROGRAM,
  MAX_PRIORITY_FEE_LAMPORTS,
  parseBuildPlan,
  unitLimitFromSimulation,
  usesOnlyAllowedPrograms,
} from './build-tx'
import fixture from './fixtures/build-sol-usdc-fee20.json'

const TAKER = 'E1UPn58B6iK4Aw6QWiRSVboTCchRoe9xVVaSnB43xKvj'
const clone = () => JSON.parse(JSON.stringify(fixture)) as Record<string, any>

describe('parseBuildPlan against a recorded /build response (2026-11-04, SOL -> USDC, 20 bps, quote only)', () => {
  it('reads instructions, lookup tables and the byte-array blockhash', () => {
    const plan = parseBuildPlan(fixture)
    expect(plan.setupInstructions).toHaveLength(4)
    expect(plan.cleanupInstruction?.programId).toBe('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA')
    expect(plan.swapInstruction.programId).toBe('JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4')
    expect(Object.keys(plan.addressesByLookupTableAddress)).toHaveLength(2)
    expect(plan.blockhash).toMatch(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/)
    expect(plan.lastValidBlockHeight).toBe(443346758n)
    expect(usesOnlyAllowedPrograms(plan)).toBe(true)
  })
  it('rejects a bad blockhash, a v1 response and a malformed instruction', () => {
    const badHash = clone()
    badHash.blockhashWithMetadata.blockhash = [1, 2, 3]
    expect(() => parseBuildPlan(badHash)).toThrow(/blockhash/)
    expect(() => parseBuildPlan({ ...clone(), transactionVersion: 1 })).toThrow(/version/)
    expect(() => parseBuildPlan({ ...clone(), swapInstruction: { programId: 'x' } })).toThrow(/instruction/)
    expect(() => parseBuildPlan({ ...clone(), swapInstruction: undefined })).toThrow(/instruction/)
  })
  it('flags a program outside the allow-list', () => {
    const o = clone()
    o.otherInstructions = [{ programId: TAKER, accounts: [], data: '' }]
    expect(usesOnlyAllowedPrograms(parseBuildPlan(o))).toBe(false)
  })
})

describe('assembleBuildTransaction', () => {
  const plan = parseBuildPlan(fixture)
  const decode = (b64: string) => {
    const tx = getTransactionDecoder().decode(Base64.toUint8Array(b64))
    const message = getCompiledTransactionMessageDecoder().decode(tx.messageBytes)
    if (message.version !== 0) throw new Error('expected a v0 message')
    return { tx, message }
  }
  it('compiles an unsigned v0 transaction with the taker as fee payer and lookup tables', () => {
    const { transaction, lastValidBlockHeight } = assembleBuildTransaction(plan, TAKER)
    const { tx, message } = decode(transaction)
    expect(lastValidBlockHeight).toBe(443346758n)
    expect(message.version).toBe(0)
    expect(message.staticAccounts[0]).toBe(TAKER)
    expect(message.addressTableLookups?.length).toBeGreaterThan(0)
    expect(Object.values(tx.signatures).every((sig) => sig === null)).toBe(true)
    expect(Base64.toUint8Array(transaction).length).toBeLessThanOrEqual(1232)
  })
  it('orders compute budget, setup, swap, cleanup and sets the unit limit', () => {
    const { message } = decode(assembleBuildTransaction(plan, TAKER, 180_000).transaction)
    const ixs = message.instructions
    expect(ixs).toHaveLength(2 + 4 + 1 + 1)
    const programOf = (i: number) => message.staticAccounts[ixs[i]!.programAddressIndex]
    expect(programOf(0)).toBe(COMPUTE_BUDGET_PROGRAM)
    expect(Array.from(ixs[0]!.data!)).toEqual([2, ...new Uint8Array(new Uint32Array([180_000]).buffer)])
    expect(ixs[1]!.data![0]).toBe(3)
    expect(programOf(6)).toBe('JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4')
    expect(programOf(7)).toBe('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA')
  })
  it('clamps the unit price so the priority fee never exceeds the cap', () => {
    const o = clone()
    const price = new Uint8Array(9)
    price[0] = 3
    new DataView(price.buffer).setBigUint64(1, 50_000_000n, true)
    o.computeBudgetInstructions = [
      { programId: COMPUTE_BUDGET_PROGRAM, accounts: [], data: Base64.fromUint8Array(price) },
    ]
    const p = parseBuildPlan(o)
    expect(clampedUnitPrice(p, 1_000_000)).toBe((MAX_PRIORITY_FEE_LAMPORTS * 1_000_000n) / 1_000_000n)
    expect(clampedUnitPrice(p, 100)).toBe(50_000_000n)
    expect(clampedUnitPrice(parseBuildPlan(fixture), 1_400_000)).toBe(710n) // recorded price, under the cap
  })
  it('sizes the unit limit at 1.2x the simulation, within 50k..1.4M', () => {
    expect(unitLimitFromSimulation(100_000)).toBe(120_000)
    expect(unitLimitFromSimulation(10)).toBe(50_000)
    expect(unitLimitFromSimulation(2_000_000)).toBe(1_400_000)
  })
})
