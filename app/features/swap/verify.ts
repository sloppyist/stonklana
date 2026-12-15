import { ed25519 } from '@noble/curves/ed25519'
import { sha256 } from '@noble/hashes/sha256'
import {
  getBase58Decoder,
  getBase58Encoder,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
} from '@solana/kit'
import { Platform } from 'react-native'
import { Base64 } from 'js-base64'
import { COMPUTE_BUDGET_PROGRAM, MAX_PRIORITY_FEE_LAMPORTS } from './build-tx'
import type { Order } from './jupiter'
import { bridges, references } from './intermediates'
import { SOL_MINT } from './tokens'

const SYSTEM = '11111111111111111111111111111111'
const TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
const TOKEN22 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'
const ATA = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'
const JUP = 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4'
const EVENT = 'D8cy77BBepLMngZx6ZukaTff5hCt1HrWyKk3Hnd9oitf'
const bytes = (s: string) => Uint8Array.from(getBase58Encoder().encode(s))
const address = (b: Uint8Array) => getBase58Decoder().decode(b)
// Only fixed diagnostic labels may reach the UI. Never echo an RPC body or transaction.
export class VerificationError extends Error {}
function check(ok: unknown, stage = 'transaction'): asserts ok {
  if (!ok) throw new VerificationError(stage)
}

// The native runtime lacks SubtleCrypto. Derive the canonical associated token
// account with the same PDA seeds and descending bump search as Solana.
function associated(owner: string, mint: string, program: string) {
  check(program === TOKEN || (program === TOKEN22 && mint !== SOL_MINT))
  const seeds = [...bytes(owner), ...bytes(program), ...bytes(mint)]
  const suffix = [...bytes(ATA), ...Array.from('ProgramDerivedAddress', (char) => char.charCodeAt(0))]
  for (let bump = 255; bump >= 0; bump--) {
    const key = sha256(Uint8Array.from([...seeds, bump, ...suffix]))
    try {
      ed25519.Point.fromHex(key)
    } catch {
      return address(key)
    }
  }
  throw new Error('Could not derive token account')
}

// Lookups must come from a separate trust source, never the swap response.
async function readTables(keys: string[], order: Order, decimals: readonly number[]) {
  // Browser origins can be refused by Solana's public endpoint. Only public mint
  // and lookup-table keys are sent here, never a transaction or wallet address.
  const publicNode = 'https://solana-rpc.publicnode.com'
  const endpoints = Platform.OS === 'web' ? [publicNode] : ['https://api.mainnet-beta.solana.com', publicNode]
  const body = JSON.stringify({
    jsonrpc: '2.0',
    id: 1,
    method: 'getMultipleAccounts',
    params: [[order.inputMint, order.outputMint, ...keys], { encoding: 'base64', commitment: 'confirmed' }],
  })
  for (const endpoint of endpoints) {
    const abort = new AbortController()
    const timer = setTimeout(() => abort.abort(), 5000)
    let value
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        signal: abort.signal,
        headers: { 'content-type': 'application/json' },
        body,
      })
      if (!res.ok) continue
      const data = await res.json()
      if (data.error) continue
      value = data.result?.value
    } catch {
      continue
    } finally {
      clearTimeout(timer)
    }
    // Never retry or substitute a second answer after receiving account data.
    check(Array.isArray(value) && value.length === keys.length + 2, 'lookup response')
    for (let i = 0; i < 2; i++) {
      const mint = value[i]
      check((mint?.owner === TOKEN || mint?.owner === TOKEN22) && mint.data?.[1] === 'base64', 'mint owner')
      const raw = Base64.toUint8Array(mint.data[0])
      check(raw.length >= 82 && raw[45] === 1 && raw[44] === decimals[i], 'mint decimals')
    }
    return value.slice(2).map((row) => {
      check(row?.owner === 'AddressLookupTab1e1111111111111111111111111' && row.data?.[1] === 'base64', 'table owner')
      const b = Base64.toUint8Array(row.data[0])
      check(b.length >= 56 && b.length <= 8248 && (b.length - 56) % 32 === 0 && b[0] === 1, 'table format')
      return Array.from({ length: (b.length - 56) / 32 }, (_, i) => address(b.slice(56 + i * 32, 88 + i * 32)))
    })
  }
  throw new VerificationError('network lookup')
}

export async function verifySwap(
  wire: Uint8Array,
  taker: string,
  order: Order,
  decimals: readonly [number, number],
  lookup = readTables,
) {
  check(wire.length <= 1232 && wire[0] === 1, 'single signer')
  const tx = getTransactionDecoder().decode(wire)
  const msg = getCompiledTransactionMessageDecoder().decode(tx.messageBytes)
  check(
    msg.version === 0 &&
      msg.staticAccounts[0] === taker &&
      tx.signatures[taker as never] === null &&
      Object.keys(tx.signatures).length === 1,
    'payer',
  )
  const tables = msg.addressTableLookups ?? []
  const rows = await lookup(
    tables.map((t) => t.lookupTableAddress),
    order,
    decimals,
  )
  const keys: string[] = [...msg.staticAccounts]
  for (const field of ['writableIndexes', 'readonlyIndexes'] as const)
    tables.forEach((table, i) => {
      for (const n of table[field]) {
        const key = rows[i]?.[n]
        check(key, 'lookup index')
        keys.push(key)
      }
    })
  check(keys.length <= 256 && new Set(keys).size === keys.length, 'account list')
  const instructions = msg.instructions.map((ix) => {
    const accounts = Array.from(ix.accountIndices ?? [], (i) => keys[i])
    check(accounts.every(Boolean), 'account index')
    const data = Uint8Array.from(ix.data ?? [])
    return {
      program: msg.staticAccounts[ix.programAddressIndex] as string,
      accounts,
      data,
      view: new DataView(data.buffer),
    }
  })
  const swap = instructions.find((i) => i.program === JUP)
  check(swap, 'router')
  const a = swap.accounts
  // Jupiter RouteV2 (exact input). Reject unfamiliar layouts, shared accounts,
  // alternative beneficiaries, extra signers and positive slippage fees.
  check(
    swap.data.length >= 34 && [187, 100, 250, 204, 49, 196, 175, 20].every((v, i) => swap.data[i] === v),
    'route format',
  )
  check(
    a[0] === taker &&
      a[3] === order.inputMint &&
      a[4] === order.outputMint &&
      a[7] === JUP &&
      a[8] === EVENT &&
      a[9] === JUP,
    'swap accounts',
  )
  const source = associated(taker, order.inputMint, a[5])
  const dest = associated(taker, order.outputMint, a[6])
  check(a[1] === source && a[2] === dest, 'destination')
  const input = swap.view.getBigUint64(8, true),
    output = swap.view.getBigUint64(16, true)
  const slip = swap.view.getUint16(24, true),
    fee = swap.view.getUint16(26, true)
  check(
    input === order.inAmount && output === order.outAmount && slip === order.slippageBps && slip < 10000,
    'quoted amounts',
  )
  check(output - (output * BigInt(slip)) / 10000n >= order.minOutAmount, 'minimum output')
  check(
    fee === (order.feeBps ?? 0) &&
      fee <= 100 &&
      swap.view.getUint16(28, true) === 0 &&
      swap.view.getUint32(30, true) > 0,
    'fee',
  )
  let units: number | undefined, price: bigint | undefined
  let swapped = false,
    wrapped = false,
    synced = false,
    closed = false
  const native = order.inputMint === SOL_MINT ? source : order.outputMint === SOL_MINT ? dest : null
  const created = new Set<string>()
  for (const ix of instructions) {
    const { program, accounts: c, data, view } = ix
    if (ix === swap) {
      swapped = true
      continue
    }
    if (program === COMPUTE_BUDGET_PROGRAM) {
      check(c.length === 0 && !swapped)
      if (data[0] === 2 && data.length === 5 && units === undefined) units = view.getUint32(1, true)
      else if (data[0] === 3 && data.length === 9 && price === undefined) price = view.getBigUint64(1, true)
      else check(false, 'instruction')
    } else if (program === ATA) {
      check(
        !swapped &&
          c.length === 6 &&
          c[0] === taker &&
          c[2] === taker &&
          c[4] === SYSTEM &&
          data.length === 1 &&
          data[0] === 1 &&
          !created.has(c[1]),
        'account setup',
      )
      const bridge = bridges.get(c[3])
      const refs =
        bridge &&
        references(
          order,
          a.slice(10).filter((key) => key !== taker),
          swap.view.getUint32(30, true),
          c[3],
        )
      const intermediate =
        bridge &&
        refs &&
        refs >= 2 &&
        c[5] === (bridge.token22 ? TOKEN22 : TOKEN) &&
        c[1] === associated(taker, c[3], c[5]) &&
        a.slice(10).filter((key) => key === c[1]).length === refs
      check(
        (c[1] === source && c[3] === a[3] && c[5] === a[5]) ||
          (c[1] === dest && c[3] === a[4] && c[5] === a[6]) ||
          intermediate,
        'token account',
      )
      created.add(c[1])
    } else if (program === SYSTEM) {
      check(!swapped && !wrapped && c.length === 2 && c[0] === taker && c[1] === source && source === native)
      check(data.length === 12 && view.getUint32(0, true) === 2 && view.getBigUint64(4, true) === input)
      wrapped = true
    } else if (program === TOKEN && data.length === 1 && c[0] === native) {
      if (data[0] === 17) {
        check(!swapped && wrapped && !synced && c.length === 1)
        synced = true
      } else {
        check(data[0] === 9 && swapped && !closed && c.length === 3 && c[1] === taker && c[2] === taker)
        closed = true
      }
    } else check(false, 'instruction')
  }
  check((native === source) === synced && Boolean(native) === closed, 'wrapped SOL')
  check(BigInt(units ?? 1400000) * (price ?? 0n) <= MAX_PRIORITY_FEE_LAMPORTS * 1000000n, 'priority fee')
}

export function verifiedSignature(unsigned: Uint8Array, signed: Uint8Array, taker: string) {
  // verifySwap has already checked the unsigned v0 message, signer and fee payer.
  // One signature is encoded as a one-byte count and 64 bytes. Compare the
  // exact wire payload, including the blockhash, before accepting the signature.
  check(
    unsigned[0] === 1 && signed[0] === 1 && unsigned.length > 65 && signed.length === unsigned.length,
    'signed layout',
  )
  check(getTransactionDecoder().decode(unsigned).signatures[taker as never] === null, 'signer')
  const message = unsigned.slice(65)
  check(
    message.every((v, i) => v === signed[65 + i]),
    'changed message',
  )
  const signature = signed.slice(1, 65)
  check(
    signature.some((byte) => byte !== 0),
    'missing signature',
  )
  check(ed25519.verify(signature, message, bytes(taker), { zip215: false }), 'invalid signature')
  return address(signature)
}
