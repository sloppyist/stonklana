import { AppConfig } from '@/constants/app-config'
import { createFixtureTransport } from './fixture-transport'
import { createHttpTransport } from './http-transport'
import type { SnapshotTransport } from './transport'

/**
 * The one place that decides where snapshots come from: the proxy when
 * `EXPO_PUBLIC_SNAPSHOT_BASE_URL` is set, otherwise the bundled fixtures.
 */
function createDefaultTransport(): SnapshotTransport {
  return AppConfig.snapshotBaseUrl
    ? createHttpTransport(AppConfig.snapshotBaseUrl)
    : createFixtureTransport({ mode: AppConfig.snapshotFixtureMode })
}

let shared: SnapshotTransport | undefined

/** Created lazily on first use (never at import time) and shared by every hook. */
export function getDefaultTransport(): SnapshotTransport {
  shared ??= createDefaultTransport()
  return shared
}
