import { AppConfig } from '@/constants/app-config'
import { createFixtureTransport } from './fixture-transport'
import { createHttpTransport } from './http-transport'
import type { FixtureMode } from './modes'
import type { SnapshotTransport } from './transport'

/** Neither a proxy URL nor an explicit fixture mode was configured: a build mistake, never a data state. */
export class SnapshotConfigError extends Error {
  constructor() {
    super('No snapshot source configured: set EXPO_PUBLIC_SNAPSHOT_BASE_URL (see app/README.md).')
    this.name = 'SnapshotConfigError'
  }
}

/**
 * The selection rule, in order:
 * 1. `EXPO_PUBLIC_SNAPSHOT_BASE_URL` set: HTTP against the proxy. It always wins, so a stray
 *    fixture variable can never put fake data into a real build.
 * 2. Else `EXPO_PUBLIC_SNAPSHOT_FIXTURE_MODE` set to a valid mode: bundled fixtures (demos only).
 * 3. Else neither: every request rejects with `SnapshotConfigError`, so the screens show the
 *    error state (and the console says why) instead of inventing data.
 */
export function selectTransport(config: {
  baseUrl: string | null
  fixtureMode: FixtureMode | undefined
}): SnapshotTransport {
  if (config.baseUrl) return createHttpTransport(config.baseUrl)
  if (config.fixtureMode) return createFixtureTransport({ mode: config.fixtureMode })
  return {
    async fetchSnapshot() {
      throw new SnapshotConfigError()
    },
  }
}

let shared: SnapshotTransport | undefined

/** Created lazily on first use (never at import time) and shared by every hook. */
export function getDefaultTransport(): SnapshotTransport {
  if (!shared) {
    shared = selectTransport({ baseUrl: AppConfig.snapshotBaseUrl, fixtureMode: AppConfig.snapshotFixtureMode })
    if (!AppConfig.snapshotBaseUrl && !AppConfig.snapshotFixtureMode) console.error(new SnapshotConfigError().message)
  }
  return shared
}
