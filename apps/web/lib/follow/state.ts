/**
 * Who may see a Follow control, and what it may show. Kept out of the
 * components so both surfaces (the listing-detail slot and the button itself)
 * apply one rule, and so the rule can be tested without a DOM.
 */

/**
 * Following needs a signed-in viewer who is not the person being followed:
 * anonymous visitors would only get a control that bounces them to sign-in,
 * and the backend refuses a self-follow.
 */
export function isFollowableBy(
  viewerId: string | null | undefined,
  userId: string,
): viewerId is string {
  return !!viewerId && viewerId !== userId;
}

/**
 * What the listing-detail slot renders right now.
 *
 * `following` is the viewer's follow state once it has been fetched, and
 * `undefined` until then. A background refetch keeps the fetched answer in
 * place, so a settled toggle stays mounted (and keeps its optimistic state)
 * instead of falling back to the placeholder — the flash this slot must not
 * have. Only a viewer who has no answer yet sees the stand-in.
 */
export type FollowSlotView =
  | { kind: "hidden" }
  | { kind: "pending" }
  | { kind: "toggle"; initialFollowing: boolean };

export function followSlotView({
  viewerId,
  userId,
  following,
}: {
  viewerId: string | null | undefined;
  userId: string;
  following: boolean | undefined;
}): FollowSlotView {
  if (!isFollowableBy(viewerId, userId)) return { kind: "hidden" };
  if (following === undefined) return { kind: "pending" };
  return { kind: "toggle", initialFollowing: following };
}
