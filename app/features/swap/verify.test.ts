import { expect, it, vi } from 'vitest'
import { Base64 } from 'js-base64'
import { ed25519 } from '@noble/curves/ed25519'
import { getBase58Decoder, getBase58Encoder } from '@solana/kit'
import { verifySwap, verifiedSignature } from './verify'
import fixture from './fixtures/build-sol-usdc-fee20.json'
import { assembleBuildTransaction, parseBuildPlan } from './build-tx'
import { parseOrder } from './jupiter'
const plan = parseBuildPlan(fixture)
const taker = plan.swapInstruction.accounts[0].pubkey
const quote = parseOrder({ ...fixture, requestId: 'fixture', feeBps: 20 })
const lookup = async (keys: string[]) => keys.map((key) => plan.addressesByLookupTableAddress[key])
const wire = (p = plan, payer = taker) => Base64.toUint8Array(assembleBuildTransaction(p, payer).transaction)
it('checks the recorded RouteV2 message against the quote and resolved accounts', async () => {
  await verifySwap(wire(), taker, quote, [9, 6], lookup)
  for (const change of [{ inAmount: 1n }, { minOutAmount: quote.outAmount }, { feeBps: 1 }, { outputMint: taker }])
    await expect(verifySwap(wire(), taker, { ...quote, ...change }, [9, 6], lookup)).rejects.toThrow()
  await expect(verifySwap(wire(), taker, quote, [9, 6], async () => [])).rejects.toThrow()
  await expect(
    verifySwap(wire({ ...plan, otherInstructions: [plan.setupInstructions[1]] }), taker, quote, [9, 6], lookup),
  ).rejects.toThrow()
})
it('requires a valid first signature over the unmodified message', () => {
  const secret = new Uint8Array(32).fill(7)
  const address = getBase58Decoder().decode(ed25519.getPublicKey(secret))
  const raw = wire()
  raw.set(ed25519.getPublicKey(secret), 70)
  const signed = raw.slice()
  const signature = ed25519.sign(raw.slice(65), secret)
  signed.set(signature, 1)
  expect(verifiedSignature(raw, signed, address)).toBe(getBase58Decoder().decode(signature))
  signed[1] ^= 1
  expect(() => verifiedSignature(raw, signed, address)).toThrow()
  signed[1] ^= 1
  raw[raw.length - 1] ^= 1
  expect(() => verifiedSignature(raw, signed, address)).toThrow()
})

it('reads table contents and mint precision independently before allowing a signature', async () => {
  const mint = (decimals: number) => {
    const data = new Uint8Array(82)
    data[44] = decimals
    data[45] = 1
    return { owner: plan.swapInstruction.accounts[5].pubkey, data: [Base64.fromUint8Array(data), 'base64'] }
  }
  const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
    const [input, output, ...keys] = JSON.parse(String(init.body)).params[0]
    expect([input, output]).toEqual([fixture.inputMint, fixture.outputMint])
    const tables = keys.map((key: string) => {
      const addresses = plan.addressesByLookupTableAddress[key]
      const data = new Uint8Array(56 + 32 * addresses.length)
      data[0] = 1
      addresses.forEach((address, i) => data.set(getBase58Encoder().encode(address), 56 + 32 * i))
      return { owner: 'AddressLookupTab1e1111111111111111111111111', data: [Base64.fromUint8Array(data), 'base64'] }
    })
    return new Response(JSON.stringify({ result: { value: [mint(9), mint(6), ...tables] } }))
  })
  vi.stubGlobal('fetch', fetchMock)
  try {
    await verifySwap(wire(), taker, quote, [9, 6])
    await expect(verifySwap(wire(), taker, quote, [9, 5])).rejects.toThrow()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  } finally {
    vi.unstubAllGlobals()
  }
})
