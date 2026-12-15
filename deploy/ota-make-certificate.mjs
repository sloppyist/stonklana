#!/usr/bin/env node
// Build the self-signed OTA code-signing certificate for the AWS KMS key and write it as PEM.
//
// The private key never leaves KMS: this script takes the KMS public key, builds the
// TBSCertificate DER by hand (issuer == subject, key usage digitalSignature, extended
// key usage codeSigning — the two usages expo-updates requires, see CertificateChain.kt
// in expo-updates), signs the TBS with `aws kms sign`, and assembles the X.509 certificate.
//
// Usage: node deploy/ota-make-certificate.mjs [output.pem]   (default app/certs/ota-certificate.pem)
// Env: OTA_KMS_KEY_ALIAS (default alias/stonklana-ota-release), AWS_REGION (default eu-central-1)
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const KEY_ALIAS = process.env.OTA_KMS_KEY_ALIAS ?? 'alias/stonklana-ota-release'
const REGION = process.env.AWS_REGION ?? 'eu-central-1'
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const outPath = resolve(repoRoot, process.argv[2] ?? 'app/certs/ota-certificate.pem')

// --- minimal DER encoding -------------------------------------------------------
const len = (n) => {
  if (n < 0x80) return Buffer.from([n])
  const bytes = []
  for (let v = n; v > 0; v >>= 8) bytes.unshift(v & 0xff)
  return Buffer.from([0x80 | bytes.length, ...bytes])
}
const tlv = (tag, content) => Buffer.concat([Buffer.from([tag]), len(content.length), content])
const seq = (...parts) => tlv(0x30, Buffer.concat(parts))
const set = (...parts) => tlv(0x31, Buffer.concat(parts))
const oid = (arcs) => {
  const body = [arcs[0] * 40 + arcs[1]]
  for (const arc of arcs.slice(2)) {
    const enc = [arc & 0x7f]
    for (let v = arc >> 7; v > 0; v >>= 7) enc.unshift((v & 0x7f) | 0x80)
    body.push(...enc)
  }
  return tlv(0x06, Buffer.from(body))
}
const utf8 = (s) => tlv(0x0c, Buffer.from(s, 'utf8'))
const utcTime = (d) => {
  const p = (n) => String(n).padStart(2, '0')
  const s = `${p(d.getUTCFullYear() % 100)}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`
  return tlv(0x17, Buffer.from(s, 'ascii'))
}
const bitString = (bytes) => tlv(0x03, Buffer.concat([Buffer.from([0]), bytes]))
const octetString = (bytes) => tlv(0x04, bytes)
const boolTrue = tlv(0x01, Buffer.from([0xff]))
const explicit = (n, content) => tlv(0xa0 + n, content)
const integer = (bytes) => tlv(0x02, bytes)

// --- KMS public key --------------------------------------------------------------
const pub = JSON.parse(
  execFileSync('aws', ['kms', 'get-public-key', '--region', REGION, '--key-id', KEY_ALIAS, '--output', 'json'], {
    encoding: 'utf8',
  }),
)
if (pub.KeySpec !== 'RSA_2048') throw new Error(`expected RSA_2048 KMS key, got ${pub.KeySpec}`)
const spki = Buffer.from(pub.PublicKey, 'base64') // DER SubjectPublicKeyInfo, embedded verbatim

// --- TBSCertificate ---------------------------------------------------------------
const algId = seq(oid([1, 2, 840, 113549, 1, 1, 11]), tlv(0x05, Buffer.alloc(0))) // sha256WithRSAEncryption
const name = seq(
  set(seq(oid([2, 5, 4, 10]), utf8('Stonklana'))),
  set(seq(oid([2, 5, 4, 3]), utf8('Stonklana OTA Code Signing'))),
)
const now = Date.now()
const notBefore = new Date(now - 24 * 3600_000)
const notAfter = new Date(now + 10 * 365 * 24 * 3600_000)
const serialBytes = Buffer.from((await import('node:crypto')).randomBytes(16))
if (serialBytes[0] & 0x80) serialBytes[0] &= 0x7f // keep INTEGER positive
const extension = (oidArcs, critical, value) =>
  seq(oid(oidArcs), ...(critical ? [boolTrue] : []), octetString(value))
const extensions = seq(
  // keyUsage (critical): digitalSignature only -> BIT STRING "1000000" + 7 unused bits
  extension([2, 5, 29, 15], true, bitString(Buffer.from([0x80]))),
  // extendedKeyUsage: codeSigning (1.3.6.1.5.5.7.3.3)
  extension([2, 5, 29, 37], false, seq(oid([1, 3, 6, 1, 5, 5, 7, 3, 3]))),
  // basicConstraints (critical): CA=false (empty SEQUENCE)
  extension([2, 5, 29, 19], true, seq()),
)
const tbs = seq(
  explicit(0, integer(Buffer.from([2]))), // version v3
  integer(serialBytes),
  algId,
  name, // issuer
  seq(utcTime(notBefore), utcTime(notAfter)),
  name, // subject (self-signed)
  spki,
  explicit(3, extensions),
)

// --- sign TBS with KMS ------------------------------------------------------------
const work = mkdtempSync(join(tmpdir(), 'ota-cert-'))
const tbsPath = join(work, 'tbs.der')
writeFileSync(tbsPath, tbs)
const signed = JSON.parse(
  execFileSync(
    'aws',
    [
      'kms', 'sign', '--region', REGION, '--key-id', KEY_ALIAS,
      '--signing-algorithm', 'RSASSA_PKCS1_V1_5_SHA_256', '--message-type', 'RAW',
      '--message', `fileb://${tbsPath}`, '--output', 'json',
    ],
    { encoding: 'utf8' },
  ),
)
const signature = Buffer.from(signed.Signature, 'base64')

const cert = seq(tbs, algId, bitString(signature))
const b64 = cert.toString('base64').replace(/.{1,64}/g, '$&\n')
const pem = `-----BEGIN CERTIFICATE-----\n${b64}-----END CERTIFICATE-----\n`
mkdirSync(dirname(outPath), { recursive: true })
writeFileSync(outPath, pem)
console.log(`wrote ${outPath} (KMS key ${KEY_ALIAS}, valid ${notBefore.toISOString()} .. ${notAfter.toISOString()})`)
console.log(readFileSync(outPath, 'utf8') === pem ? 'pem ok' : 'pem mismatch')
