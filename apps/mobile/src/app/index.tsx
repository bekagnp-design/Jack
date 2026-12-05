import { Redirect } from 'expo-router';
import { ActivityIndicator, View } from 'react-native';
import { useWallet } from '@/state/wallet';
import { colors } from '@/theme';

export default function Index() {
  const { loading, pub } = useWallet();
  if (loading) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator color={colors.gold} />
      </View>
    );
  }
  return <Redirect href={pub ? '/feed' : '/onboarding'} />;
}
