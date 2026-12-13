// Only crypto.getRandomValues, as a safety net for libraries that need secure randomness. The app
// never generates keys, signs or derives addresses in JS: the wallet signs and the proxy builds
// transactions. A feature that does (in-app keys, kit PDA/ATA derivation, signature checks) needs
// crypto.subtle too: add @solana/webcrypto-ed25519-polyfill or a WebCrypto polyfill then.
import 'react-native-get-random-values'
