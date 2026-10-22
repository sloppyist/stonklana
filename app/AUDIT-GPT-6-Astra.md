# Stonklana app audit

Date: 2026-10-03  
Reviewed revision: `03c86ee`, plus the current app working tree  
Signed: **GPT-6-Astra**

## Assessment

Three confirmed defects warrant fixes: static-page hydration failures, clipped dialogs on short screens, and stale transaction RPC selection in the retained web wallet seam. All are **P2 (normal-priority correctness issues)** in the current context. I did not establish a critical or high-severity production vulnerability; this is not a security certification.

The README explicitly defines this app as a visual prototype. Sample prices, illustrative pairings, unmounted wallet providers, and placeholder CoinGecko handoffs are intentional scope, not findings. This audit covers `app/`, not the parent repository's backend or contracts.

## 1. Static pages fail hydration at common viewport widths

**Priority:** P2 — active web preview. **Confidence:** reproduced in Chromium.

**Locations:** `features/market/app-frame.tsx:9`, `features/market/stonks-screen.tsx:22`, `features/market/stocks-screen.tsx:22`, `features/market/stonk-detail-screen.tsx:22`.

These components use `useWindowDimensions()` to select different element trees during rendering. The static export renders without browser dimensions; the browser's initial render uses its real dimensions. The installed react-native-web implementation initializes its hook directly from `Dimensions.get('window')`, so the initial trees disagree. The home page also conditionally renders its orbit artwork at a width of 360 pixels.

**Reproduction:** Run `npm run web:build`, serve `dist` with extensionless paths mapped to the corresponding HTML files, and load each route directly in a fresh Chromium page. Capture `pageerror` events.

| Viewport width | `/`              | `/stocks`        | `/stonks/spacex` |
| -------------- | ---------------- | ---------------- | ---------------- |
| 320px          | No error         | No error         | No error         |
| 360px          | React error #418 | No error         | No error         |
| 1200px         | React error #418 | React error #418 | React error #418 |

**Impact:** React cannot reuse the prerendered tree normally and must recover with client rendering. This undermines the static-rendering path and can introduce layout movement and extra rendering work. The pages remained usable in the smoke test; this is not evidence of a permanent blank screen.

**Fix:** Keep the server and first browser render structurally identical. Use responsive styles where practical, or a shared hydration-aware breakpoint hook with a deterministic initial value, updated after mount. Apply the strategy to both the frame and screen-level branches.

**Acceptance:** Direct-load all three routes at mobile and desktop widths with no hydration errors, then resize and verify that navigation and table layouts still adapt.

## 2. Dialogs overflow short viewports without a scrollable body

**Priority:** P2 — active UI. **Confidence:** reproduced on web; native behavior not exercised.

**Locations:** `features/market/ui.tsx:273` (`Sheet`) and `features/market/ui.tsx:382` (overlay and sheet styles).

`Sheet` vertically centers an unconstrained content `View` inside the modal. It has neither a viewport-relative maximum height nor a scrollable body. The About dialog is taller than a short viewport, placing content and controls outside the visible area.

**Reproduction:** Open the home page at 360 × 480 CSS pixels and activate “About sample data.” Browser measurements showed:

- “Close dialog”: top **−31px**, height **44px**.
- “Got it”: top **465px**, height **46px**, extending to **511px** in a 480px viewport.

At 320 × 568, both controls fit, so this is specifically a short-viewport issue. Browser zoom and larger text should also be included in regression testing. Backdrop dismissal remains available; this finding does not claim an inescapable modal.

**Impact:** Dialog content and primary controls become partially inaccessible at affected sizes. The shared component also serves asset previews and sort controls.

**Fix:** Constrain the sheet to available viewport height and make its body scrollable. Keep the close control reachable and account for native safe-area insets.

**Acceptance:** Verify About, asset preview, and sort dialogs at short heights and enlarged text. All content must be reachable through scrolling, and closing must remain straightforward.

## 3. Changing RPC endpoint leaves transaction sending bound to the old client

**Priority:** P2 — dormant until the wallet seam is mounted and endpoint changes are supported. **Confidence:** reproduced with a focused Vitest test.

**Locations:** `features/wallet/wallet-provider.web.tsx:603–607`, with the transaction callback at `features/wallet/wallet-provider.web.tsx:512`.

`ConnectedBridgeCore` writes fresh operations into `opsRef.current` each render, but publishes them only when `account` or `publishOps` changes. Replacing `cluster.url` without changing `cluster.id` creates a new RPC client without remounting the provider or changing the account. The context exposes the new client while its published `sendTransactions` function still closes over the previous client.

**Reproduction:** A temporary test reused the existing mocked web-wallet harness, connected an account, and rerendered the provider with the same devnet chain and a replacement URL. A mocked `getLatestBlockhash().send()` threw its client's URL to identify which client the operation actually used. Calling the latest context's `sendTransactions([])` produced:

```text
Expected: https://replacement.example.com
Received: https://api.devnet.solana.com
```

The test failed on that assertion, confirming the stale binding. It did not contact an RPC or send a transaction. The temporary test was removed after verification.

**Impact:** Once integrated, switching away from a failed or obsolete endpoint does not move transaction blockhash requests to the selected endpoint. Transaction sending can continue failing even while reads through the exposed client use the replacement. This reproduction does not establish cross-chain sending or loss of funds.

**Fix:** Publish stable operation wrappers that invoke the latest committed implementations, or include relevant client changes in the publication lifecycle. Preserve the existing protection against render loops caused by fresh hook function identities.

**Acceptance:** Add a regression test that changes only the endpoint after connecting and proves subsequent transaction preparation uses the replacement client without remounting app children.

## Verification and coverage limits

- **`npm run ci` passed:** TypeScript, ESLint, Prettier, 44 Vitest tests in four files, Android prebuild, and static web export with 11 routes.
- Chromium checks exercised direct page loads, home-page search for Tesla, navigation to its detail page, and dialog geometry. Search and navigation worked.
- Existing test files cover the wallet seam and network provider. There are no market-screen tests, so the green suite does not validate the application's active browsing flows. Add focused route, search, filter, sort, modal, and hydration checks alongside the fixes above.
- Android prebuild generates native projects; it does not prove Gradle compilation, emulator operation, or real-wallet compatibility. No Android runtime or real-wallet transaction test was performed.
- No dependency advisory scan, live API audit, backend audit, or contract audit was performed.
- Application source was not changed. Prebuild/export regenerated ignored build output. Existing changes outside `app/` were left untouched.

## Recommended order

Fix hydration first because it affects ordinary web entry points; fix shared dialog sizing next. Address the stale wallet RPC before mounting the wallet seam in an endpoint-switching flow. Add regression coverage with each fix rather than treating the current green CI as proof of those behaviors.

---

Signed: **GPT-6-Astra**
