"use server";

import { ApiError, serverFetch } from "@/lib/api/client";
import type {
  AdminAdvertisement,
  AdvertisementInput,
} from "@/lib/advertisements";

// A "use server" module may only export async functions — the placement list
// and the row types live in `@/lib/advertisements`.

/** `forbidden` separates a role problem (403) from any other load failure. */
export async function getAdvertisements(): Promise<
  | { success: true; data: AdminAdvertisement[] }
  | { success: false; forbidden: boolean }
> {
  try {
    const { data } = await serverFetch<AdminAdvertisement[]>(
      "/admin/advertisements",
    );
    return { success: true, data };
  } catch (err) {
    return {
      success: false,
      forbidden: err instanceof ApiError && err.status === 403,
    };
  }
}

export async function createAdvertisement(input: AdvertisementInput) {
  try {
    const { data } = await serverFetch<AdminAdvertisement>(
      "/admin/advertisements",
      { method: "POST", body: JSON.stringify(input) },
    );
    return { success: true as const, data };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof ApiError ? err.message : "Create failed",
    };
  }
}

export async function updateAdvertisement(
  id: string,
  input: Partial<AdvertisementInput>,
) {
  try {
    const { data } = await serverFetch<AdminAdvertisement>(
      `/admin/advertisements/${id}`,
      { method: "PATCH", body: JSON.stringify(input) },
    );
    return { success: true as const, data };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof ApiError ? err.message : "Update failed",
    };
  }
}

export async function deleteAdvertisement(id: string) {
  try {
    await serverFetch(`/admin/advertisements/${id}`, { method: "DELETE" });
    return { success: true as const };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof ApiError ? err.message : "Delete failed",
    };
  }
}
