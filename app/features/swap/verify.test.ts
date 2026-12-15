import nvidia from './fixtures/build-sol-nvdax-usdc.json'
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
  expect(() => verifiedSignature(raw, signed.slice(1), address)).toThrow('signed layout')
  expect(() => verifiedSignature(raw, raw, address)).toThrow('missing signature')
  signed[1] ^= 1
  expect(() => verifiedSignature(raw, signed, address)).toThrow('invalid signature')
  signed[1] ^= 1
  raw[raw.length - 1] ^= 1
  expect(() => verifiedSignature(raw, signed, address)).toThrow('changed message')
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
    expect(fetchMock).toHaveBeenCalledTimes(2) // an invalid answer is final
    fetchMock.mockRejectedValueOnce(new Error('offline'))
    await verifySwap(wire(), taker, quote, [9, 6])
    expect(fetchMock).toHaveBeenCalledTimes(4)
    expect(fetchMock.mock.calls[3][0]).toBe('https://solana-rpc.publicnode.com')
    fetchMock.mockResolvedValueOnce(new Response('', { status: 429 })).mockRejectedValueOnce(new Error('private'))
    await expect(verifySwap(wire(), taker, quote, [9, 6])).rejects.toThrow('network lookup')
  } finally {
    vi.unstubAllGlobals()
  }
})

it('verifies a SOL to NVDAx build using the signer’s canonical USDC account in both legs', async () => {
  const route = parseBuildPlan(nvidia)
  const order = parseOrder({ ...nvidia, feeBps: 10, requestId: 'nvidia' })
  const resolve = async (keys: string[]) => keys.map((key) => route.addressesByLookupTableAddress[key])
  await verifySwap(wire(route), taker, order, [9, 8], resolve)
  for (const i of [0, 1, 2, 3, 5]) {
    const modified = structuredClone(route)
    modified.setupInstructions[4].accounts[i].pubkey = quote.inputMint
    await expect(verifySwap(wire(modified), taker, order, [9, 8], resolve)).rejects.toThrow()
  }
})

it('allows a split through JUP and USDC only with connected legs and matching pools and accounts', async () => {
  const split = (await import('./fixtures/build-sol-nvdax-split.json')).default
  const route = parseBuildPlan(split)
  const order = parseOrder({ ...split, feeBps: 10, requestId: 'split' })
  const resolve = async (keys: string[]) => keys.map((key) => route.addressesByLookupTableAddress[key])
  const raw = wire(route)
  await verifySwap(raw, taker, order, [9, 8], resolve)
  const legs = order.routeLegs!
  for (const routeLegs of [
    [],
    legs.slice(1),
    ...[{ pool: taker }, { input: order.outputMint }, { output: order.outputMint }].map((change) => [
      { ...legs[0], ...change },
      ...legs.slice(1),
    ]),
  ]) {
    await expect(verifySwap(raw, taker, { ...order, routeLegs }, [9, 8], resolve)).rejects.toThrow('token account')
  }
})

it('reconciles an already landed signed swap with appended wallet assertions without authorizing them', async () => {
  const { matchesReceipt, swapDigest } = await import('./wallet-receipt')
  const secret = new Uint8Array(32).fill(7)
  const signer = getBase58Decoder().decode(ed25519.getPublicKey(secret))
  const signedPlan = parseBuildPlan(JSON.parse(JSON.stringify(fixture).replaceAll(taker, signer)))
  const original = wire(signedPlan, signer)
  const digest = swapDigest(original, signer)
  const assertion = {
    programId: 'L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95',
    accounts: [{ pubkey: signer, isSigner: true, isWritable: true }],
    data: Base64.fromUint8Array(new Uint8Array([6, 4, 3, 0])),
  }
  const landed = wire({ ...signedPlan, otherInstructions: [assertion] }, signer)
  const sig = ed25519.sign(landed.slice(65), secret)
  landed.set(sig, 1)
  const id = getBase58Decoder().decode(sig)
  expect(matchesReceipt(landed, signer, id, digest)).toBe(true)
  expect(matchesReceipt(landed, signer, id, digest + 'x')).toBe(false)
  expect(matchesReceipt(landed, signer, id + 'x', digest)).toBe(false)
  expect(() => verifiedSignature(original, landed, signer)).toThrow()
  expect(swapDigest(landed, signer)).not.toEqual(digest)
  const transfer = wire(
    { ...signedPlan, otherInstructions: [{ ...assertion, programId: '11111111111111111111111111111111' }] },
    signer,
  )
  expect(swapDigest(transfer, signer, true)).not.toEqual(digest)
  landed[1] ^= 1
  expect(matchesReceipt(landed, signer, id, digest)).toBe(false)
})
