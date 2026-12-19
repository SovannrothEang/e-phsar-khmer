export type PublicPresence = "now" | "today" | "week" | "older";

export function confirmationKind(user: {
  phoneVerified?: boolean;
  emailVerified?: boolean;
  verified?: boolean;
}): "phone" | "email" | "contact" | null {
  if (user.phoneVerified === true) return "phone";
  if (user.emailVerified === true) return "email";
  if (user.verified === true) return "contact";
  return null;
}

export function presenceLabelKey(
  presence: PublicPresence | null | undefined,
):
  | "activeNow"
  | "activeToday"
  | "activeThisWeek"
  | "activeOverAWeekAgo"
  | null {
  if (presence === "now") return "activeNow";
  if (presence === "today") return "activeToday";
  if (presence === "week") return "activeThisWeek";
  if (presence === "older") return "activeOverAWeekAgo";
  return null;
}
