import { ed25519 } from '@noble/curves/ed25519'
import { sha256 } from '@noble/hashes/sha256'
import {
  getBase58Decoder,
  getBase58Encoder,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
} from '@solana/kit'
import { Base64 } from 'js-base64'
import { COMPUTE_BUDGET_PROGRAM, MAX_PRIORITY_FEE_LAMPORTS } from './build-tx'

// Post-broadcast reconciliation only. Never authorize a transaction with this
// comparison. The app still requires verifySwap before the wallet is invoked.
const ASSERTIONS = 'L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95'
const base58 = getBase58Decoder()
const bytes = getBase58Encoder()

export function swapDigest(wire: Uint8Array, taker: string, landed = false) {
  const { messageBytes } = getTransactionDecoder().decode(wire)
  const m = getCompiledTransactionMessageDecoder().decode(messageBytes)
  if (m.version !== 0 || m.staticAccounts[0] !== taker || m.header.numSignerAccounts !== 1 || wire[0] !== 1)
    throw new Error('Unexpected payer')
  // Compiling after adding an instruction can renumber keys. Compare the
  // actual static addresses and stable table/slot pairs, never raw indices.
  const keys: string[] = [...m.staticAccounts]
  for (const field of ['writableIndexes', 'readonlyIndexes'] as const)
    for (const table of m.addressTableLookups ?? [])
      for (const slot of table[field]) keys.push(table.lookupTableAddress + ':' + slot)
  const core = []
  let units: number | undefined,
    price: bigint | undefined,
    assertions = 0
  const used = new Set<string>([taker])
  for (const ix of m.instructions) {
    const program = m.staticAccounts[ix.programAddressIndex] as string
    const accounts = Array.from(ix.accountIndices ?? [], (i) => keys[i])
    if (!program || !accounts.every(Boolean)) throw new Error('Missing account')
    const data = Uint8Array.from(ix.data ?? [])
    if (
      landed &&
      program === ASSERTIONS &&
      core.length &&
      accounts.length === 1 &&
      used.has(accounts[0]) &&
      (data[0] === 6 || data[0] === 10) &&
      ++assertions <= 8
    )
      continue
    if (assertions) throw new Error('Unexpected wallet instruction')
    if (program === COMPUTE_BUDGET_PROGRAM) {
      const view = new DataView(data.buffer)
      if (accounts.length || core.length) throw new Error('Unexpected budget')
      if (data[0] === 2 && units === undefined && data.length === 5) units = view.getUint32(1, true)
      else if (data[0] === 3 && price === undefined && data.length === 9) price = view.getBigUint64(1, true)
      else throw new Error('Unexpected budget')
      continue
    }
    accounts.forEach((key) => used.add(key))
    core.push([program, accounts, base58.decode(data)])
  }
  if (!core.length || BigInt(units ?? 1400000) * (price ?? 0n) > MAX_PRIORITY_FEE_LAMPORTS * 1000000n)
    throw new Error('Invalid swap budget')
  // Match every setup, transfer, Jupiter route byte and cleanup, including
  // instruction order, fee payer and recent blockhash. Keys are ASCII.
  const payload = JSON.stringify([taker, m.lifetimeToken, core])
  return base58.decode(sha256(Uint8Array.from(payload, (c) => c.charCodeAt(0))))
}

export function matchesReceipt(wire: Uint8Array, taker: string, signature: string, digest: string) {
  const tx = getTransactionDecoder().decode(wire)
  const sig = tx.signatures[taker as never]
  return (
    !!sig &&
    base58.decode(sig) === signature &&
    ed25519.verify(Uint8Array.from(sig), Uint8Array.from(tx.messageBytes), Uint8Array.from(bytes.encode(taker)), {
      zip215: false,
    }) &&
    swapDigest(wire, taker, true) === digest
  )
}

export async function checkReceipt(taker: string, signature: string, digest: string) {
  const abort = new AbortController()
  const timer = setTimeout(() => abort.abort(), 9000)
  try {
    const res = await fetch('https://solana-rpc.publicnode.com', {
      method: 'POST',
      signal: abort.signal,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'getTransaction',
        params: [signature, { encoding: 'base64', maxSupportedTransactionVersion: 0, commitment: 'confirmed' }],
      }),
    })
    if (!res.ok) return false
    const { result } = await res.json()
    return (
      result?.meta?.err === null &&
      result.transaction?.[1] === 'base64' &&
      matchesReceipt(Base64.toUint8Array(result.transaction[0]), taker, signature, digest)
    )
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}
