/** Local reminders in the chosen language (D7, V13). No push server needed; works in Expo Go. */
import { Platform } from "react-native";
import * as Notifications from "expo-notifications";
import { router } from "expo-router";
import { tx, type Lang } from "@saathi/shared";
import { C } from "./copy";

const REMINDER_URL = "/plan";
let ready = false;
let routing = false;

function openFromResponse(response: Notifications.NotificationResponse | null | undefined) {
  if (!response) return;
  const url = response.notification.request.content.data?.url;
  router.navigate(typeof url === "string" && url ? (url as never) : REMINDER_URL);
  Notifications.clearLastNotificationResponse?.();
}

/** Route notification taps (including cold start) to My Action Plan. */
export function setupNotificationRouting() {
  if (routing) return;
  routing = true;
  Notifications.addNotificationResponseReceivedListener((response) => openFromResponse(response));
  Promise.resolve()
    .then(() => Notifications.getLastNotificationResponseAsync?.())
    .then((response) => {
      if (response) openFromResponse(response);
    })
    .catch(() => {});
}

export async function setupNotifications() {
  if (ready) return;
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
  });
  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync("reminders", { name: "Saathi reminders", importance: Notifications.AndroidImportance.HIGH }).catch(() => {});
  }
  setupNotificationRouting();
  ready = true;
}

export async function ensurePermission(): Promise<boolean> {
  await setupNotifications();
  const cur = await Notifications.getPermissionsAsync();
  if (cur.status === "granted") return true;
  const r = await Notifications.requestPermissionsAsync();
  return r.status === "granted";
}

/** Fire a reminder in `seconds` (null = now). Returns false if permission is denied. */
export async function sendReminder(body: string, lang: Lang, seconds: number | null = 2): Promise<boolean> {
  if (!(await ensurePermission())) return false;
  await Notifications.scheduleNotificationAsync({
    content: { title: "MSME Saathi", body: tx(C.reminder, lang) + body, sound: true, data: { url: REMINDER_URL } },
    trigger: seconds ? { type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds, channelId: "reminders" } : null,
  });
  return true;
}

/** Keep one gentle next-step reminder scheduled for tomorrow. */
export async function scheduleNextStep(body: string | null, lang: Lang) {
  try {
    await Notifications.cancelAllScheduledNotificationsAsync();
    if (!body) return;
    const cur = await Notifications.getPermissionsAsync();
    if (cur.status !== "granted") return;
    await Notifications.scheduleNotificationAsync({
      content: { title: "MSME Saathi", body: tx(C.reminder, lang) + body, data: { url: REMINDER_URL } },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds: 24 * 3600, channelId: "reminders" },
    });
  } catch {}
}
