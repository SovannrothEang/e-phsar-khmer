"use client";

import { Suspense, use, type ComponentProps } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  FollowButton,
  FollowButtonPlaceholder,
} from "@/components/profile/FollowButton";
import { ApplyJobButton, ApplyJobButtonPlaceholder } from "./ApplyJobButton";
import type { JobApplyState } from "./Post-Detail";
import { loadFollowStatus } from "@/actions/follows";
import { followSlotView, isFollowableBy } from "@/lib/follow/state";

/**
 * The two pieces of the listing page that depend on the viewer — the follow
 * toggle's state and the Apply control's résumé lookup.
 *
 * The listing HTML never carries a per-viewer follow state: the browser asks
 * for it after mount, and only for a viewer who can act on it — an anonymous
 * visitor gets no Follow control at all. Until the answer lands the slot shows
 * the real control's chrome as a disabled stand-in, then swaps the button in;
 * a later background refetch leaves that button mounted instead of dropping
 * back to the stand-in. The Apply lookup stays a server promise: it needs the
 * résumé, which the browser must not fetch.
 */

/**
 * `gcTime: 0` drops the answer when the slot unmounts, so moving between two
 * ads by the same seller re-asks instead of reusing a value a follow/unfollow
 * elsewhere has since changed. The mounted toggle owns the state optimistically,
 * so nothing in-flight is affected.
 */
const followStatusKey = (userId: string) =>
  ["user", "follow-status", userId] as const;

const isPromise = <T,>(value: T | Promise<T>): value is Promise<T> =>
  typeof (value as { then?: unknown } | null)?.then === "function";

type FollowProps = Omit<
  ComponentProps<typeof FollowButton>,
  "initialFollowing"
>;

export function FollowSlot({ userId, viewerId, ...rest }: FollowProps) {
  // Nothing to ask for a signed-out viewer or the seller's own ad — the slot
  // is hidden outright rather than showing a control that cannot act.
  const { data } = useQuery({
    queryKey: followStatusKey(userId),
    queryFn: () => loadFollowStatus(userId),
    enabled: isFollowableBy(viewerId, userId),
    staleTime: 0,
    gcTime: 0,
  });

  // Decided by whether an answer exists, not by whether a request is in
  // flight: `isFetching` also turns on for every background refetch, and
  // swapping a settled button for the stand-in is what made the label flash.
  const state = followSlotView({ viewerId, userId, following: data });

  if (state.kind === "hidden") return null;
  if (state.kind === "pending") {
    return <FollowButtonPlaceholder className={rest.className} />;
  }

  return (
    <FollowButton
      {...rest}
      // Keyed on the resolved value so the button is remounted (and re-seeded)
      // if the answer changes under it. `FollowButton` keeps its own state and
      // never re-reads `initialFollowing`.
      key={`${userId}:${state.initialFollowing}`}
      userId={userId}
      viewerId={viewerId}
      initialFollowing={state.initialFollowing}
    />
  );
}

type ApplyProps = Omit<
  ComponentProps<typeof ApplyJobButton>,
  "resume" | "appliedApplicationId"
> & { jobApply: JobApplyState | null | Promise<JobApplyState | null> };

function ApplyFor({
  state,
  ...props
}: Omit<ApplyProps, "jobApply"> & { state: JobApplyState | null }) {
  if (!state) return null;
  return (
    <ApplyJobButton
      {...props}
      resume={state.resume}
      appliedApplicationId={state.appliedApplicationId}
    />
  );
}

function ResolvedApply({
  jobApply,
  ...props
}: Omit<ApplyProps, "jobApply"> & {
  jobApply: Promise<JobApplyState | null>;
}) {
  return <ApplyFor {...props} state={use(jobApply)} />;
}

export function JobApplySlot({ jobApply, ...props }: ApplyProps) {
  if (!jobApply) return null;
  if (!isPromise(jobApply)) return <ApplyFor {...props} state={jobApply} />;
  return (
    <Suspense
      fallback={<ApplyJobButtonPlaceholder className={props.className} />}
    >
      <ResolvedApply {...props} jobApply={jobApply} />
    </Suspense>
  );
}
