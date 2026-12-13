import { Platform } from "react-native";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useFonts } from "expo-font";
import {
  Outfit_400Regular,
  Outfit_500Medium,
  Outfit_600SemiBold,
  Outfit_700Bold,
} from "@expo-google-fonts/outfit";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { useProfile } from "@/state/profile";
import { useStudio } from "@/state/studio";
import { loadRounds } from "@/state/rounds";
import { useEffect, useState } from "react";
import { font, palette } from "@/theme";
import { startAccountSync } from "@/sync/account";
import { installWebHead } from "@/lib/webHead";

installWebHead();

// Resolve the world seed and saved moves before mounting a deep-linked puzzle.
const restored = Promise.allSettled([
  useProfile.persist.rehydrate(),
  useStudio.persist.rehydrate(),
  loadRounds(),
]);

export default function RootLayout() {
  const [loaded] = useFonts({
    [font.regular]: Outfit_400Regular,
    [font.medium]: Outfit_500Medium,
    [font.semiBold]: Outfit_600SemiBold,
    [font.bold]: Outfit_700Bold,
  });

  const [ready, setReady] = useState(false);
  useEffect(() => {
    let active = true;
    void restored.then(() => {
      if (!active) return;
      setReady(true);
      startAccountSync();
    });
    return () => { active = false; };
  }, []);

  if (!loaded || !ready) return null;

  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: palette.bgMenu }}>
      <SafeAreaProvider>
        <StatusBar style="light" />
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: palette.bgPlay },
            animation: "fade",
          }}
        >
          <Stack.Screen name="index" />
          <Stack.Screen name="play" options={{ gestureEnabled: false }} />
          <Stack.Screen name="zen" />
          <Stack.Screen name="endless" />
          <Stack.Screen name="community" />
          <Stack.Screen name="about" />
          <Stack.Screen name="gallery" />
          <Stack.Screen name="stats" />
          <Stack.Screen name="settings" />
          <Stack.Protected guard={Platform.OS === "web"}>
            <Stack.Screen name="account" />
            <Stack.Screen name="studio" />
            <Stack.Screen name="support" />
          </Stack.Protected>
        </Stack>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
