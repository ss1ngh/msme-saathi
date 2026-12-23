import { Redirect } from "expo-router";
import { useStore } from "@/lib/store";

/** Resume where the MSME left off: onboarding once, then straight to Home. */
export default function Index() {
  const consent = useStore((s) => s.consent);
  const profile = useStore((s) => s.profile);
  if (!consent) return <Redirect href="/welcome" />;
  if (!profile) return <Redirect href="/profile" />;
  return <Redirect href="/home" />;
}
