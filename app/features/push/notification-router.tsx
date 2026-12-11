// Facade for TypeScript and non-platform tooling. Metro resolves the Android implementation or the
// web no-op with the same .tsx extension, matching the wallet seam's platform-split invariant.
export * from './notification-router.native'
