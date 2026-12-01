import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { followSlotView, isFollowableBy } from "./state.ts";

const SELLER = "seller-1";
const VIEWER = "viewer-1";

describe("isFollowableBy", () => {
  it("accepts a signed-in viewer looking at someone else", () => {
    assert.equal(isFollowableBy(VIEWER, SELLER), true);
  });

  it("rejects an anonymous visitor — no account, no follow control", () => {
    assert.equal(isFollowableBy(null, SELLER), false);
    assert.equal(isFollowableBy(undefined, SELLER), false);
  });

  it("rejects the viewer's own ad", () => {
    assert.equal(isFollowableBy(VIEWER, VIEWER), false);
  });
});

describe("followSlotView", () => {
  it("hides the slot from an anonymous visitor", () => {
    assert.deepEqual(
      followSlotView({ viewerId: null, userId: SELLER, following: undefined }),
      { kind: "hidden" },
    );
  });

  it("hides the slot on the viewer's own ad", () => {
    assert.deepEqual(
      followSlotView({
        viewerId: VIEWER,
        userId: VIEWER,
        following: undefined,
      }),
      { kind: "hidden" },
    );
  });

  it("shows the stand-in only before an answer exists", () => {
    assert.deepEqual(
      followSlotView({
        viewerId: VIEWER,
        userId: SELLER,
        following: undefined,
      }),
      { kind: "pending" },
    );
  });

  it("keeps the settled toggle when an answer is already known", () => {
    // A background refetch (reconnect, staleTime: 0 on remount) leaves the
    // answer in place, so the view stays a toggle: the label must not regress
    // to the placeholder mid-flight.
    assert.deepEqual(
      followSlotView({ viewerId: VIEWER, userId: SELLER, following: true }),
      { kind: "toggle", initialFollowing: true },
    );
    assert.deepEqual(
      followSlotView({ viewerId: VIEWER, userId: SELLER, following: false }),
      { kind: "toggle", initialFollowing: false },
    );
  });
});
