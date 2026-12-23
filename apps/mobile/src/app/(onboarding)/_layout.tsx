import { Stack } from "expo-router";
import { useTheme } from "@/lib/theme";
export { ErrorBoundary } from "../_layout";

export default function OnboardingLayout() {
  const th = useTheme();
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: th.bg }, animation: "slide_from_right" }} />;
}
