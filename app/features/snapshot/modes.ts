/**
 * Behaviours the fixture transport can be told to exhibit, so every data state can be provoked
 * without a backend:
 * - `ok`          a valid, fresh envelope
 * - `fail`        the request rejects (transport failure)
 * - `empty`       a valid envelope with empty lists and null totals
 * - `stale`       a valid envelope whose `observedFrom` is ten minutes old
 * - `unknown-age` a valid envelope whose `observedFrom` is `null`
 */
export const FIXTURE_MODES = ['ok', 'fail', 'empty', 'stale', 'unknown-age'] as const

export type FixtureMode = (typeof FIXTURE_MODES)[number]

export function parseFixtureMode(value: string | undefined): FixtureMode {
  return FIXTURE_MODES.find((mode) => mode === value) ?? 'ok'
}
