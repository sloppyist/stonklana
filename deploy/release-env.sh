# Sourced only by the production distribution scripts.
API=https://api.stonklana.com
for name in API_URL EXPO_PUBLIC_SNAPSHOT_BASE_URL EXPO_PUBLIC_SWAP_BASE_URL; do
  if [[ -n ${!name:-} && ${!name} != "$API" ]]; then
    echo "Unexpected production origin in $name" >&2
    exit 1
  fi
done
export EXPO_PUBLIC_SNAPSHOT_BASE_URL="$API" EXPO_PUBLIC_SWAP_BASE_URL="$API"
