import { redirect } from "next/navigation";
import { getCurrentUser } from "@/actions/user";
import AdvertisementsClient from "./AdvertisementsClient";

export default async function Page() {
  const user = await getCurrentUser();
  // Banners are managed by super_admin only, same gate as the Team page.
  if (!user || user.role !== "super_admin") {
    redirect("/wanderer/dashboard");
  }
  return <AdvertisementsClient />;
}
