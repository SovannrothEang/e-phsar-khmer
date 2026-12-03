# Follow-up drafts from the issue #62 re-check

Drafted 2026-12-01 against HEAD `0c22ff6`. These are the findings from
[`prod-audit-findings.md`](./prod-audit-findings.md) that were still present,
were not already owned by an issue, and are not being fixed in this PR. Each is
written in the same vertical-slice shape as issues #54–#61 so it can be filed
without rewriting.

Deliberately not drafted here:

| Finding | Owner                                                                |
| ------- | -------------------------------------------------------------------- |
| F-27    | Issue #60 / PR #65 — image formats and the WebP feature detect       |
| F-31    | Issue #61 / PR #66 — the Follow control's honesty about its audience |
| F-33    | Issue #60 / PR #65 — the admin picker's 5 MB pre-gate                |

F-2, F-3, F-4 and F-6 are marked **not applicable** in the audit: they are
deliberate contract hardening with the in-repo callers updated, not regressions.

## [TASK] Resume photo upload works from the mobile app again

### What to build

From finding F-5: the public `POST /files/sign` endpoint no longer accepts a
`resume` scope, but the mobile resume editor still asks it for one when the user
picks a profile photo (`apps/mobile/lib/api/resume.ts:428-436` called from
`apps/mobile/app/account/resume.tsx:866`), so that picker fails with a 400. Give
the photo its own supported path — a dedicated image scope with the same MIME
and size checks, or a signer for the resume bucket — without re-opening a
general `resume` scope on the public bucket.

### Acceptance criteria

- [ ] Picking a resume photo in the mobile editor uploads and persists it end to end
- [ ] The public signer still rejects a bare `resume` scope
- [ ] The photo path validates image MIME and the 5 MB limit the picker already enforces
- [ ] A test covers the new scope or signer and the rejection of the old one
- [ ] The chosen bucket and lifetime are documented in the files or resume module README

### Blocked by

None — can start immediately. The mobile editor is the only writer of this
scope today, so the contract can be settled here.

## [TASK] Recoverable payments are scanned on a schedule that cannot be starved

### What to build

From finding F-18: the reconciler records that it checked for recoverable
payments before the query returns, so a slow query or a thrown error consumes
the whole interval and the recoverable tail is skipped until the next window.
Advance the timestamp only after the query settles, and make a failed check
retry on the next tick instead of waiting out the interval.

### Acceptance criteria

- [ ] The recoverable-check timestamp advances only after the query has settled, success or failure
- [ ] A query that throws does not postpone the next recoverable scan by a full interval
- [ ] Overlapping scans cannot run: a second tick while one is in flight is skipped, not queued
- [ ] A test proves the next tick scans after a failed or slow first query
- [ ] The outcome of a failed scan is logged without payment or customer identifiers

### Blocked by

None — can start immediately.

## [TASK] Reuse detection tells the truth when revocation fails

### What to build

From finding F-20: refresh-token reuse is logged as "the session was revoked"
even when `revokeSession` swallowed an error and removed nothing. Return the
revocation outcome to the caller, report a failed revocation as a failure (log
and alert/retry), and keep rejecting the presented token either way so the
security outcome does not silently depend on the write.

### Acceptance criteria

- [ ] The reuse path distinguishes "session revoked" from "revocation failed"
- [ ] A failed revocation is surfaced (log level and/or alert) rather than described as success
- [ ] The presented token is still rejected when the revocation write fails
- [ ] Tests cover the successful revoke, the swallowed-error revoke, and the caller's rejection in both cases
- [ ] No token, hash, or session secret appears in the new log line

### Blocked by

None — can start immediately.

## [TASK] Lockout cannot be weaponised against a known account

### What to build

From finding F-21: the lockout is keyed on the identifier alone, so anyone who
knows a username can lock its owner — including admins and the password-recovery
path — and nothing short of waiting unlocks it. Make the failure budget
resistant to a single-source attacker (for example, count per identifier and
per source, and require both to be exhausted before blocking), and give a
locked user a real recovery route that does not depend on the locked channel.

### Acceptance criteria

- [ ] Failures from one source cannot lock an identifier for every other source
- [ ] A locked user can recover through a verified channel (for example an emailed or SMS-verified unlock) without waiting out the window
- [ ] Any admin-initiated unlock is authenticated, authorised, and audited
- [ ] The 429 payload still tells a legitimate user how to recover
- [ ] Tests cover one-source lockout isolation and the recovery route

### Blocked by

None — can start immediately. Coordinate with the `/auth/otp/verify` lockout
work in F-19 (issue #57) so both paths share the same accounting.

## [TASK] Password reset looks the same whether or not the account exists

### What to build

From finding F-22: the reset request only spends a limiter slot, and only does
provider work, when the identifier resolves to an account, so the side effects
and timing still separate real accounts from unknown ones. Take the same limiter
slot for every request, and either wire `reserveOnly` into that path or delete it
as dead code.

### Acceptance criteria

- [ ] An unknown identifier consumes the same limiter slot(s) as a known one
- [ ] `reserveOnly` has a production caller or is removed, with no spec-only consumer left behind
- [ ] The response is always the same shape and status for known and unknown identifiers
- [ ] A test asserts the limiter is consulted for an unknown identifier
- [ ] No log line records the submitted identifier or the resolved phone number

### Blocked by

None — can start immediately.

## [TASK] Refresh reuse outside one grace window is fatal

### What to build

From finding F-23: grace is granted to any token one epoch behind within 30
seconds of the session's latest rotation, so a stolen token can be re-presented
inside each new window and keep minting replacements without ever tripping reuse
detection. Bind grace to a single retry of a specific rotation (record the
presented token or a one-shot marker) and treat a second presentation of the
same stale token as reuse.

### Acceptance criteria

- [ ] The legitimate lost-response race still succeeds once inside the grace window
- [ ] Presenting the same stale token a second time is treated as reuse
- [ ] A stolen token cannot follow successive rotations by waiting inside each window
- [ ] Tests cover the allowed single grace retry and the rejected replay
- [ ] Reuse still revokes the session and still rejects the token

### Blocked by

None — can start immediately. Shares the revocation reporting path with F-20.

## [TASK] Admin social login enforces the same verified-email gate

### What to build

From finding F-24: the social-login admin resolver checks deletion, status and
role but never `emailVerifiedAt`, while the normal social-login path does. An
admin account created through a provider that has not verified its email can
sign in. Apply the same gate and the same rejection the password path uses.

### Acceptance criteria

- [ ] An unverified admin or super-admin social login is rejected with the same error as the non-admin path
- [ ] A verified admin social login still succeeds
- [ ] Tests cover verified and unverified admin accounts
- [ ] The rejection does not leak whether the account exists

### Blocked by

None — can start immediately.

## [TASK] SMS budget per source is justified or configurable

### What to build

From finding F-25: the per-IP SMS bucket was raised from 5 to 30 per minute
without a documented reason, which widens the flood path and the cost exposure.
Decide whether 30 is the intended policy; if so, make it an explicit,
validated configuration value with the default documented and keep the per-phone
and global budgets intact.

### Acceptance criteria

- [ ] The per-source limit is either justified in the module README or configurable through validated configuration
- [ ] The per-phone limit and the global budget still apply on top of it
- [ ] The default is documented with its cost/flood trade-off
- [ ] Tests cover the per-source limit, the per-phone limit, and the interaction
- [ ] Invalid configuration fails at boot, not per-request

### Blocked by

None — can start immediately.

## [TASK] Category tree failures are not cached for five minutes

### What to build

From finding F-29: the category tree fetch maps every non-OK response and every
transport error to `null` while opting into a 300-second fetch cache, so one
401 or 5xx pins "no categories" across home, search, all-ads and the post-ad
form until the window expires. Separate "the server answered with no tree" from
"the request failed", skip caching failures, and let the next request retry.

### Acceptance criteria

- [ ] A failed category fetch is not stored in the response cache
- [ ] The next request after a failure retries instead of serving a cached `null`
- [ ] Consumers still render an honest empty/error state rather than crashing
- [ ] The successful tree keeps its five-minute cache
- [ ] A test simulates a failing response followed by a successful one and shows the tree appearing immediately

### Blocked by

None — can start immediately.

## [TASK] Card image sizes match the real grids

### What to build

From finding F-32: `GridCardPost` declares `sizes` for a 1/2/4-column layout,
but the search feed renders three columns at `lg` and the profile grid renders
two at the base breakpoint, so those bands request images larger than the slot
they fill. Derive `sizes` from the grid each card is rendered in, or pass it
from the call site, and keep one shared definition of the breakpoint set.

### Acceptance criteria

- [ ] Every card grid passes `sizes` that matches its actual column count at each breakpoint
- [ ] The search feed's three-column `lg` band no longer requests the four-column width
- [ ] The profile grid's two-column base band no longer requests a full-viewport image
- [ ] A single helper or constant defines the breakpoint set, and any test asserts the generated `sizes` for each grid
- [ ] No visual regression in the affected grids

### Blocked by

None — can start immediately.
