import { useLocalSearchParams } from 'expo-router'
import { StonksScreen } from '@/features/market/stonks-screen'

export default function Board() {
  const { recap } = useLocalSearchParams()
  return <StonksScreen watchlistFirst={recap === 'watchlist'} />
}
