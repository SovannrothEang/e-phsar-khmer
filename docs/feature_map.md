# e-phsar-khmer feature map

Built from two read-only Haiku 5.5 worker passes over `~/Projects/e-phsar-khmer` (Dec 19, 2026): one over `apps/backend` (28 modules, ~200 routes, 6 BullMQ queues), one over `apps/web` (79 routes, 68 action modules, ~170 backend call sites). Mobile (`apps/mobile`) was not covered, so a "no web caller" row may still be used by the mobile app. Full raw inventories: `backend-inventory.md`, `web-inventory.md` in this folder. Business rules below mostly trace to `ARCHITECTURE.md` and module READMEs rather than every service file — treat anything not in a route decorator as a claim, not a fact.

The spine below is organized by backend capability domain, not by NestJS module or web route, per the request to build this from the backend.

**Status key:** 🟢 Live (backend + web both wire it) · 🟡 Backend-only (no web caller found; mobile not checked) · 🔴 Web-stub (UI exists, doesn't call the API) · 🟠 Backend-partial (route exists, feature incomplete server-side) · ⚪ Design-only (docs/README, no code) · ⚠️ Unverified (the two reports disagree or a claim wasn't checked against code)

---

## 1. Identity & access

| Feature | What it does | Status | Notes |
| --- | --- | --- | --- |
| Password login (username/email) | `POST auth/login` | 🟢 | Tiered lockout: 15 fails→15min, 10→5min, 5→1min. |
| Phone + password login | Password check, then SMS OTP | 🟢 | `auth/otp/login` → `auth/otp/verify`. |
| Registration (phone OTP) | `auth/register` → OTP flow | 🟢 | |
| Password reset | Request/verify/confirm, 3 steps | 🟢 | Always answers "sent" — no account enumeration. |
| Google / Facebook sign-in | Popup OAuth, link/unlink | 🟢 | Web labels Facebook as "Login with Meta". |
| **Telegram sign-in** | `POST auth/telegram` exists on backend | 🔴 | Buttons in login/register/admin-login/linked-accounts have **no handler**. Backend-ready, web-dead. |
| **Apple sign-in** | — | 🔴 | Button exists, no handler, no backend route found either. |
| Refresh / logout / devices | Rotating refresh w/ reuse detection, per-device sessions | 🟢 | `auth/devices`, `revoke-others`. Stolen token revokes whole session. |
| **Passkeys** | — | ⚪ | Web page is a placeholder ("not built yet"); no backend route. |
| User profile (self) | Edit profile, username, password, avatar/cover | 🟢 | |
| Phone management | Add/edit/remove/primary, OTP-verified | 🟢 | Only one primary phone per user. |
| Blocks | Block/unblock, checked both directions | 🟡 | `GET/POST users/me/blocks` exists on backend; **no web caller found**. |
| Follows | Follow/unfollow, followers/following lists | 🟢 | Refused if either side blocked the other. |
| Billing addresses | CRUD for checkout | 🟢 | |
| Account deletion | Soft delete, 90-day recovery, then hard purge | 🟢 | Password-confirmed dialog on web. |
| Public user search | `GET users/search` (30/min) | 🟡 | **No web caller found.** |
| `GET users/:id` | Full user object | ⚠️ | Backend doc flags this as over-exposing fields (`deletedAt`, verification timestamps) vs. a public profile. Not re-verified against code here. |

## 2. Catalogue (listing taxonomy)

| Feature | What it does | Status | Notes |
| --- | --- | --- | --- |
| Locations | Province → district → commune cascade (25/208/1,652 rows) | 🟢 | Public, bilingual, used in post form + checkout address picker. |
| Categories / subcategories | Bilingual catalogue, per-subcategory `field_schema` drives the post form | 🟢 | Locale resolution: requested → en → slug. |
| Brands & models | Lookup tables, filtered by subcategory | 🟢 | |
| Attributes | Generic picklists (color, RAM, body type, etc.), scoped to subcategories | 🟢 | `type` param is **not validated** — a typo silently creates a new set. |
| Product specs | Static spec sheet pages per model (car/bike/phone/tablet/watch) | 🟢 | Public `GET products/:brand/:model`; admin CRUD by family. One spec per model, not per variant. |

## 3. Listings (the core marketplace)

| Feature | What it does | Status | Notes |
| --- | --- | --- | --- |
| Public feed / search / all-ads | Facets, trigram search fallback, infinite load-more | 🟢 | |
| Trending / nearby | `listings/trending`, `listings/nearby?lat&lng&radiusKm` | 🟡 | Trending is live on web home. **`nearby` has no web caller found.** |
| Listing detail | Gallery, specs, seller card, contact, like/save, report, apply | 🟢 | |
| Create & publish (real form) | ~30+ subcategories with a `field_schema` | 🟢 | Two-step: create draft → publish (sets 30-day expiry). |
| **Create & publish (fallback form)** | Subcategories with no `field_schema` (e.g. admin-created ones) | 🔴 | `DynamicForm.handleSubmit` only toasts "not wired yet" — **never calls the API**. Per the web report, this path is load-bearing for any subcategory created through the admin UI, so those listings currently cannot be published at all. **Highest-impact gap found.** |
| Edit / delete own listing | | 🟢 | |
| Listing expiry | Hourly sweep, `listing.expiring` (T-3d) / `listing.expired` events | 🟢 | Expiry is derived, not stored. |
| Photo processing | Originals → watermarked public derivatives (BullMQ) | 🟢 | |
| Moderation (remove/inactivate/restore) | Staff actions on any listing | 🟢 | Remove is permanent; inactivate is reversible. |
| Reactions (like/save) | Idempotic toggles | 🟢 | |
| Insights | Per-listing engagement analytics for sellers | 🟢 | `GET insights/me` — confirmed; the earlier "POST" in the web report was a misread of a method-less call. `views_count` column is unused. |

## 4. Jobs

| Feature | What it does | Status | Notes |
| --- | --- | --- | --- |
| Job applications | Apply to a job listing; starts an encrypted chat message | 🟢 | Dedup via idempotent `clientMessageId`; résumé frozen into a snapshot at apply time; duplicate apply → 409. |
| Applicant tracking | Poster marks viewed/hired/rejected; applicant checks status | 🟢 | First poster read auto-moves `pending`→`viewed`. |
| Resume / CV builder | 8-step wizard (personal, education, experience, skills, etc.) + attachments | 🟢 | Replace-all is `PATCH /resume`, not `PUT /resume` as the first web pass claimed — confirmed by grep. |

## 5. Messaging

| Feature | What it does | Status | Notes |
| --- | --- | --- | --- |
| 1:1 chat | Inbox, threads, text/image/voice/location, read receipts | 🟢 | One conversation row per user pair; blocked users get 403. |
| End-to-end encryption | X3DH + double ratchet, multi-device key bundles | 🟢 | Both sides implement the full E2E stack (keys, devices, nudge). |
| Encrypted backup | Passcode-protected chat history backup | 🟢 | |
| Encrypted attachments | Signed upload, sign/complete flow | 🟢 | Orphaned attachments (never completed) purged hourly. |
| Realtime delivery | WebSocket `/ws/chat`, 60s ticket auth | 🟢 | Polling fallback (3s→10s→30s) when socket is down. |
| **Push notifications for chat** | — | 🟠 | FCM/APNs not started (backend gap, confirmed by both reports). Backgrounded tab only catches up on next poll. |
| Message delete | — | ⚪ | Not built, by design per docs. |

## 6. Notifications

| Feature | What it does | Status | Notes |
| --- | --- | --- | --- |
| In-app feed | List, mark read/unread, delete | 🟢 | |
| SMS (opt-in) | Only for auth/password-reset notification types | 🟢 | Rate-limited per-user and globally; fails closed; needs verified primary phone. |

## 7. Trust & safety

| Feature | What it does | Status | Notes |
| --- | --- | --- | --- |
| Report a listing / user | Reasons list, evidence upload for user reports | 🟢 | One pending report per reporter+target. Approval takes the target down in the same transaction. |
| Report thresholds | Alert staff at N reports (default 5) | 🟢 | Notification only — nothing auto-happens past the threshold. |
| Feedback | Anyone can submit (anon or signed in), with up to 6 images (5 MB each) | 🟢 | `POST /feedback` accepts multipart directly — confirmed by grep. This **resolves** the backend doc's "unclear how feedback images upload" note: there is no separate `feedback/attachments/sign` route because feedback doesn't need one, it uploads inline. |
| Banned phones | Registration wall | 🟡 | Table exists; **no in-app writer found** — likely populated out-of-band. |

## 8. Monetization

| Feature | What it does | Status | Notes |
| --- | --- | --- | --- |
| Subscriptions / tiers | Bronze/silver/gold per category group, 3/6/12-month terms | 🟢 | One active subscription per user per group; status derived from dates. |
| Free plan & allowances | Per-subcategory listing caps | 🟢 | |
| Checkout | Pick provider → KHQR code → poll/WebSocket for settlement | 🟢 | |
| **ABA PayWay** | Backend provider + webhook implemented | 🔴 | Filtered out of the web's provider list — comment says "merchant API not ready". Bakong KHQR is the only visible option. |
| Payment ledger | Double-entry ledger on successful payments | 🟢 | Every posting balanced; webhook events deduped by `(provider, eventId)`. |
| **Refund / capture / void** | — | 🟠 | Not implemented per the payments module README. |
| **Payment failure notifications** | — | 🟠 | Not started. |
| Advertisements (banners) | Super-admin-managed, by placement | 🟢 | |

## 9. Back office (staff)

| Feature | What it does | Status | Notes |
| --- | --- | --- | --- |
| Dashboard stats | Stat cards, 90-day timeseries, chat metrics | 🟢 | |
| User management | List/create/edit/suspend/restore/delete | 🟢 | Last super_admin can't be removed; nobody can act on themselves. |
| Catalogue CRUD | Categories, subcategories, brands, models, attributes, product specs | 🟢 | |
| Listings moderation | Remove/inactivate/restore | 🟢 | |
| Subscriptions admin | Catalogue config + manual grant/revoke per user | 🟢 | |
| Advertisements admin | Banner CRUD | 🟢 | super_admin only, per sidebar. |
| Reports queue | Review user/listing reports | 🟢 | |
| Feedback inbox | Review submitted feedback | 🟢 | |
| Settings | Report thresholds, support contacts (5 allowlisted keys) | 🟢 | No cache; reads never throw, fall back to default. |
| Team management | super_admin manages other staff accounts/roles | 🟢 | Page-level check, not just sidebar. |
| SMS delivery audit | `GET admin/sms-deliveries` | 🟡 | Backend inventory flags this as stale-docs (doc said "not built", code has it) — route is real. **No web caller confirmed in this pass**, check the admin dashboard directly. |
| **Role gating is deliberately split by role, not tiered** | Categories/Listings/Subcategories/Attributes/Product Specs/Manage Users are gated to a literal `admin` role array; Premium/Subscriptions checks `role === 'admin'` | 🟢 confirmed | `super_admin` is **intentionally** hidden from these in the sidebar (not a bug) and would get a backend 403 if it tried the URL directly — `super_admin`'s own scope is Dashboard, Team, Advertisements, Reports and Feedback only. Worth a sanity check with the owner that this split is actually wanted, since it means the "super" role can't touch the catalogue or grant subscriptions without a role change. |

## 10. Platform / infrastructure (not user-facing features)

- **Files:** signed uploads to Supabase Storage, client does the actual PUT. Size/format checks are client + bucket side only for direct uploads; magic-byte checks only apply to multipart server uploads.
- **Outbox:** transactional outbox (SMS, 4 payment event types) with hourly retention sweep.
- **BullMQ queues:** `payments`, `listing-expiry`, `listing-photos`, `chat-maintenance`, `resume-maintenance`, `entitlements`.
- **Internal cron hooks:** `POST internal/jobs/run` — lets a scale-to-zero host drive outbox retention + account purge from an external cron.
- **Activity:** last-seen tracking, 60s in-memory throttle.
- **Tenant (org billing):** ⚪ design-only — a README, no code or schema.
- **OpenAPI:** code-first (Swagger decorators generate the doc at boot, served at `/api/docs` outside production). No spec file is checked in. Web's types are hand-written, not generated. This **contradicts** `AGENTS.md` rule #3 ("Strong typing + OpenAPI contract-first") — both workers flagged this independently.

---

## Work in progress, stubs & dead code (ranked by user impact)

1. **Admin-created subcategories can't be published** — the `DynamicForm` fallback never calls the create API. Anyone posting under a subcategory with no `field_schema` hits a dead end today.
2. **Telegram sign-in** is wired on the backend (`POST auth/telegram`) but completely inert on the web (no handler on any of 4 buttons). Cheapest fix of the bunch — front-end only.
3. **ABA PayWay** is implemented end-to-end on the backend (provider + webhook) but hidden on the web pending merchant setup.
4. **Payment refund/capture/void and failure-path notifications** are not implemented server-side.
5. **Apple sign-in and passkeys** — buttons exist, nothing behind them on either side.
6. **`/test` route** (`apps/web`) is public, unlinked, and its `createProject` action fakes success without saving. Looks like leftover scaffolding to delete.
7. **Dead code** not imported anywhere: `components/auth/OtpForm.tsx`, `lib/e2e/stub-engine.ts`, `actions/admin-feedback.ts`, and ~16 unused per-attribute action files (`actions/accessory.ts`, `bathroom.ts`, etc. — admin Attributes screen uses `actions/admin-attributes.ts` instead).
8. **Chat has no push notifications** (FCM/APNs not started) — a backgrounded tab only catches up on the next poll.
9. **`ARCHITECTURE.md` drift** (confirmed against route decorators): the admin SMS-deliveries endpoint is documented as "not built" but exists; the admin-listings route table is missing `inactivate` and lists a PATCH/DELETE that don't exist; the idempotency-middleware doc contradicts itself on whether a different body + same key returns 422 or a cached response.

---

## Open discussion points

1. Fix the publish dead-end for admin-created subcategories first — it's the only gap that silently blocks a real user action today.
2. Decide whether Telegram/Apple/passkey buttons get built or removed; right now they're half-there and confusing.
3. OpenAPI contract-first is a stated non-negotiable in `AGENTS.md` but isn't how the code works — worth deciding whether to actually generate a spec (and codegen the web's types from it) or drop the rule.
4. The super_admin role is boxed out of the catalogue and subscription-grant tools by design (confirmed) — worth confirming that's actually the intended split, since right now "super" admin has less day-to-day reach than plain admin.
5. `GET users/:id` over-exposure is small but worth a quick look given how easy it is to fix.
6. Payment gaps (no refund/void, ABA hidden) — are these blocking anything on your roadmap, or planned for later?
7. Whether to clean out the dead-code list (item 7 above) now or batch it with other cleanup.

---

*All four follow-up verification checks (insights method, resume route, admin-sidebar conditional, feedback multipart) came back and are folded into the table above — nothing is pending.*
