import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { AppProviders } from '@/components/app-providers'
import { colors } from '@/constants/theme'
import { NotificationRouter } from '@/features/push/notification-router'

export default function RootLayout() {
  return (
    <AppProviders>
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg }, animation: 'fade' }} />
      <NotificationRouter />
      <StatusBar style="light" />
    </AppProviders>
  )
}
