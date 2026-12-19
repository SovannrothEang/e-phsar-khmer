import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { confirmationKind, presenceLabelKey } from "./trust.ts";

describe("confirmationKind", () => {
  it("prefers phone over email and verified", () => {
    assert.equal(
      confirmationKind({
        phoneVerified: true,
        emailVerified: true,
        verified: true,
      }),
      "phone",
    );
  });

  it("returns email when phone is not true", () => {
    assert.equal(
      confirmationKind({ emailVerified: true, verified: true }),
      "email",
    );
  });

  it("returns contact for verified only", () => {
    assert.equal(confirmationKind({ verified: true }), "contact");
    assert.equal(
      confirmationKind({
        verified: true,
        phoneVerified: false,
        emailVerified: false,
      }),
      "contact",
    );
  });

  it("returns null when nothing is confirmed", () => {
    assert.equal(confirmationKind({}), null);
    assert.equal(
      confirmationKind({
        phoneVerified: false,
        emailVerified: false,
        verified: false,
      }),
      null,
    );
  });
});

describe("presenceLabelKey", () => {
  it("maps each presence bucket", () => {
    assert.equal(presenceLabelKey("now"), "activeNow");
    assert.equal(presenceLabelKey("today"), "activeToday");
    assert.equal(presenceLabelKey("week"), "activeThisWeek");
    assert.equal(presenceLabelKey("older"), "activeOverAWeekAgo");
  });

  it("returns null for absent or unknown values", () => {
    assert.equal(presenceLabelKey(null), null);
    assert.equal(presenceLabelKey(undefined), null);
    assert.equal(presenceLabelKey("yesterday" as "now"), null);
  });
});
