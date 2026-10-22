// A one-line seam: expo-router cannot load under the test runtime, so tests mock this module.
export { useIsFocused as useScreenFocused } from 'expo-router'
