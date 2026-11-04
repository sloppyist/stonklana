import {
  address,
  appendTransactionMessageInstructions,
  AccountRole,
  compileTransaction,
  compressTransactionMessageUsingAddressLookupTables,
  createTransactionMessage,
  getBase58Decoder,
  getBase64EncodedWireTransaction,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  type Address,
  type Blockhash,
  type Instruction,
} from '@solana/kit'
import { Base64 } from 'js-base64'

/**
 * Assembles a v0 transaction from Jupiter Swap V2 `/build` instructions (spec: "Fee mode match").
 * `/build` returns raw instructions plus address lookup tables; we add the compute-unit limit,
 * compile against the tables and hand the unsigned wire bytes to the wallet seam.
 */
export const COMPUTE_BUDGET_PROGRAM = 'ComputeBudget111111111111111111111111111111'
/** Programs a `/build` response may use at the top level; anything else makes us fall back to `/order`. */
export const ALLOWED_PROGRAMS: ReadonlySet<string> = new Set([
  COMPUTE_BUDGET_PROGRAM,
  '11111111111111111111111111111111',
  'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
  'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',
  'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL',
  'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4',
])
/** Cap on the total priority fee, so a spiking price percentile cannot make the swap dearer than `/order`. */
export const MAX_PRIORITY_FEE_LAMPORTS = 500_000n
export const DEFAULT_COMPUTE_UNIT_LIMIT = 1_400_000
const SET_COMPUTE_UNIT_LIMIT = 2
const SET_COMPUTE_UNIT_PRICE = 3

export type RawInstruction = {
  programId: string
  accounts: { pubkey: string; isSigner: boolean; isWritable: boolean }[]
  /** Base64 instruction data. */
  data: string
}

export type BuildPlan = {
  computeBudgetInstructions: RawInstruction[]
  setupInstructions: RawInstruction[]
  swapInstruction: RawInstruction
  cleanupInstruction: RawInstruction | null
  otherInstructions: RawInstruction[]
  tipInstruction: RawInstruction | null
  addressesByLookupTableAddress: Record<string, string[]>
  blockhash: string
  lastValidBlockHeight: bigint
  transactionVersion: number
}

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/

function parseInstruction(v: unknown): RawInstruction {
  const o = (typeof v === 'object' && v !== null ? v : {}) as Record<string, unknown>
  if (
    typeof o.programId !== 'string' ||
    !BASE58.test(o.programId) ||
    typeof o.data !== 'string' ||
    !Array.isArray(o.accounts)
  ) {
    throw new Error('Unreadable swap instruction')
  }
  const accounts = o.accounts.map((a) => {
    const x = (typeof a === 'object' && a !== null ? a : {}) as Record<string, unknown>
    if (typeof x.pubkey !== 'string' || !BASE58.test(x.pubkey)) throw new Error('Unreadable swap instruction')
    return { pubkey: x.pubkey, isSigner: x.isSigner === true, isWritable: x.isWritable === true }
  })
  return { programId: o.programId, accounts, data: o.data }
}

const list = (v: unknown): RawInstruction[] => (Array.isArray(v) ? v.map(parseInstruction) : [])
const optional = (v: unknown): RawInstruction | null => (v === null || v === undefined ? null : parseInstruction(v))

/** Validate a `/build` JSON body into the pieces we need. Throws on anything unexpected. */
export function parseBuildPlan(json: unknown): BuildPlan {
  const o = (typeof json === 'object' && json !== null ? json : {}) as Record<string, unknown>
  const meta = (
    typeof o.blockhashWithMetadata === 'object' && o.blockhashWithMetadata !== null ? o.blockhashWithMetadata : {}
  ) as Record<string, unknown>
  const bytes = meta.blockhash
  if (!Array.isArray(bytes) || bytes.length !== 32 || !bytes.every((b) => Number.isInteger(b) && b >= 0 && b < 256)) {
    throw new Error('Unreadable swap blockhash')
  }
  const lastValid = meta.lastValidBlockHeight
  if (typeof lastValid !== 'number' || !Number.isInteger(lastValid) || lastValid <= 0) {
    throw new Error('Unreadable swap blockhash')
  }
  const tables = (
    typeof o.addressesByLookupTableAddress === 'object' && o.addressesByLookupTableAddress !== null
      ? o.addressesByLookupTableAddress
      : {}
  ) as Record<string, unknown>
  const addressesByLookupTableAddress: Record<string, string[]> = {}
  for (const [table, addrs] of Object.entries(tables)) {
    if (!BASE58.test(table) || !Array.isArray(addrs) || !addrs.every((a) => typeof a === 'string' && BASE58.test(a))) {
      throw new Error('Unreadable swap lookup table')
    }
    addressesByLookupTableAddress[table] = addrs as string[]
  }
  const version = typeof o.transactionVersion === 'number' ? o.transactionVersion : 0
  if (version !== 0) throw new Error('Unsupported swap transaction version')
  if (!o.swapInstruction) throw new Error('Unreadable swap instruction')
  return {
    computeBudgetInstructions: list(o.computeBudgetInstructions),
    setupInstructions: list(o.setupInstructions),
    swapInstruction: parseInstruction(o.swapInstruction),
    cleanupInstruction: optional(o.cleanupInstruction),
    otherInstructions: list(o.otherInstructions),
    tipInstruction: optional(o.tipInstruction),
    addressesByLookupTableAddress,
    blockhash: getBase58Decoder().decode(Uint8Array.from(bytes as number[])),
    lastValidBlockHeight: BigInt(lastValid),
    transactionVersion: version,
  }
}

const toKitInstruction = (ix: RawInstruction): Instruction => ({
  programAddress: address(ix.programId),
  accounts: ix.accounts.map((a) => ({
    address: address(a.pubkey),
    role: a.isSigner
      ? a.isWritable
        ? AccountRole.WRITABLE_SIGNER
        : AccountRole.READONLY_SIGNER
      : a.isWritable
        ? AccountRole.WRITABLE
        : AccountRole.READONLY,
  })),
  data: Base64.toUint8Array(ix.data),
})

const u64le = (n: bigint): Uint8Array => {
  const out = new Uint8Array(8)
  new DataView(out.buffer).setBigUint64(0, n, true)
  return out
}

function computeBudgetInstruction(kind: number, body: Uint8Array): Instruction {
  return { programAddress: address(COMPUTE_BUDGET_PROGRAM), data: Uint8Array.from([kind, ...body]) }
}

/** Unit price in micro-lamports from the response, clamped so units * price <= MAX_PRIORITY_FEE_LAMPORTS. */
export function clampedUnitPrice(plan: BuildPlan, unitLimit: number): bigint {
  let price = 0n
  for (const ix of plan.computeBudgetInstructions) {
    const data = Base64.toUint8Array(ix.data)
    if (ix.programId === COMPUTE_BUDGET_PROGRAM && data[0] === SET_COMPUTE_UNIT_PRICE && data.length === 9) {
      price = new DataView(data.buffer, data.byteOffset).getBigUint64(1, true)
    }
  }
  const cap = (MAX_PRIORITY_FEE_LAMPORTS * 1_000_000n) / BigInt(Math.max(1, unitLimit))
  return price > cap ? cap : price
}

/** True when every top-level program is one we expect from Jupiter's router path. */
export function usesOnlyAllowedPrograms(plan: BuildPlan): boolean {
  const all = [
    ...plan.computeBudgetInstructions,
    ...plan.setupInstructions,
    plan.swapInstruction,
    ...(plan.cleanupInstruction ? [plan.cleanupInstruction] : []),
    ...plan.otherInstructions,
    ...(plan.tipInstruction ? [plan.tipInstruction] : []),
  ]
  return all.every((ix) => ALLOWED_PROGRAMS.has(ix.programId))
}

/**
 * Unsigned v0 wire transaction (base64) for `taker` as fee payer. Instruction order follows the docs:
 * compute budget, setup, swap, cleanup, other, tip.
 */
export function assembleBuildTransaction(
  plan: BuildPlan,
  taker: string,
  unitLimit: number = DEFAULT_COMPUTE_UNIT_LIMIT,
): { transaction: string; lastValidBlockHeight: bigint } {
  const limitBytes = new Uint8Array(4)
  new DataView(limitBytes.buffer).setUint32(0, unitLimit, true)
  const instructions: Instruction[] = [
    computeBudgetInstruction(SET_COMPUTE_UNIT_LIMIT, limitBytes),
    computeBudgetInstruction(SET_COMPUTE_UNIT_PRICE, u64le(clampedUnitPrice(plan, unitLimit))),
    ...plan.setupInstructions.map(toKitInstruction),
    toKitInstruction(plan.swapInstruction),
    ...(plan.cleanupInstruction ? [toKitInstruction(plan.cleanupInstruction)] : []),
    ...plan.otherInstructions.map(toKitInstruction),
    ...(plan.tipInstruction ? [toKitInstruction(plan.tipInstruction)] : []),
  ]
  const tables = Object.fromEntries(
    Object.entries(plan.addressesByLookupTableAddress).map(([k, v]) => [k, v.map((a) => address(a))]),
  ) as Record<Address, Address[]>
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayer(address(taker), m),
    (m) =>
      setTransactionMessageLifetimeUsingBlockhash(
        { blockhash: plan.blockhash as Blockhash, lastValidBlockHeight: plan.lastValidBlockHeight },
        m,
      ),
    (m) => appendTransactionMessageInstructions(instructions, m),
    (m) => compressTransactionMessageUsingAddressLookupTables(m, tables),
  )
  return {
    transaction: getBase64EncodedWireTransaction(compileTransaction(message)),
    lastValidBlockHeight: plan.lastValidBlockHeight,
  }
}

/** Compute-unit limit with headroom over a simulation's `unitsConsumed` (docs: 1.2x, max 1.4M). */
export const unitLimitFromSimulation = (unitsConsumed: number): number =>
  Math.min(DEFAULT_COMPUTE_UNIT_LIMIT, Math.max(50_000, Math.ceil(unitsConsumed * 1.2)))
