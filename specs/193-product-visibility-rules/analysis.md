# Spec 193 product visibility rules — cross-artifact analysis

Analyzed: `feat/193-product-visibility-rules` @ `1324af947` (spec, plan, research, data-model, contracts, tasks, threat-model, quickstart; constitution I, III, VIII, XI, XIII, XVII). Read-only, no builds/tests. Date 2026-11-25. Saved by the coordinator from the product-owner's report.

**Verdict: not clean** — 1 CRITICAL, 3 HIGH, 10 MEDIUM, 17 LOW.

## Upstream drift and dependencies

| Check | Result |
| --- | --- |
| `origin/master` after fetch | `c3e8a8755`, unchanged on every touched path |
| Spec 192 (#1901) | Issue open, no PR; branch only on fork `feat/192-quote-request-draft-share` @ `bd1edae62` (+13 since `6f4259f45`). No `orders/` or `admin-kit/` file; touches `carts/.../cart-conversion-service.ts`, `contracts/src/errors.ts`, OpenAPI baseline, migrations registry (conflict risk with T004, T008, T025). |
| Related open PR | #1914 quote_requests port — re-measure before Phase 9a |

## Findings

| ID | Severity | Location | Summary | Fix owner |
| --- | --- | --- | --- | --- |
| C1 | CRITICAL | T082, T085, T048; FR→test map | Test-first (Principle III) missing: clone-to-quote refusal (FR-039), `noFixedPrice` row field, assistant-tool scoping (test only in 5c after T048) | architect |
| H1 | HIGH | T049, T068, T070; R-10, R-11 | FR-059/092/093 not wired for `product.scoped_values.import` (connector `applyScopes` + CSV import, `scoped-values-import.ts:304`), `product.bulk_update.undo` (`bulk-operation.service.ts:727`), maybe `copy_to_channels` (`scoped-values.commands.ts:324`); refusal seam is `resolveRequestScope` → `scoped-values-state.ts:204`, T070 targets wrong lines; read side `scoped-values-read.service.ts:324` also refuses non-member scopes | architect |
| H2 | HIGH | FR-090, FR-092, FR-093; ports §2 `excludedOnlyByRule`; R-18; T089 | "Channel-scoped status inactive / moving to active" undefined: channel row vs per-language statuses; do cells stored pending admission count | product-owner → owner |
| H3 | HIGH | FR-043, FR-074; T087 | Only English "no fixed price" pinned; fixed Polish text must be pinned ("brak ustalonej ceny") | product-owner |
| M1 | MEDIUM | quickstart US2 step 1 | Contradicts OQ-G (`*` roles); missing walks for I-2, FR-090–093, US4-9/10/11, Q-2 rebuild | architect |
| M2 | MEDIUM | T017, T020, T071; admin-api | TM-4c 403-with-manage case unbuildable after FR-026 → keep as unit-tested defence in depth | architect |
| M3 | MEDIUM | T050, T051–T054, T044 | Off-state tests missing for 5c surfaces, price-book grid, flags worker | architect |
| M4 | MEDIUM | plan § Parallel builders; T046, T058, T068, T070, T044 | Stream ownership overlaps (sales_channels in T046, admissions ledger writer, PL/manifest.ts), undeclared cross-stream edges, T068 wrongly [P] | architect |
| M5 | MEDIUM | checkpoints 1–3 | Scopes don't match the 192 gate | architect |
| M6 | MEDIUM | plan Complexity row 2; R-10 | Zero-channel exception (waiving at-least-one-channel floor) not in spec | product-owner |
| M7 | MEDIUM | FR-043; admin-api §3; T083, T086, T087 | Quote-line marker has no contract field/test | architect |
| M8 | MEDIUM | spec Dependencies/F3; plan § Sequencing; tasks drift command | Stale 192 facts; drift command misses carts, inventory, import_export, contracts, kernel ports | product-owner + architect |
| M9 | MEDIUM | T042, T047, T021, T037/T039 | Planned behaviour without FR (bulk ops, aggregates, extra overview warnings, `no-store` vs SC-003/FR-073) | product-owner |
| M10 | MEDIUM | FR-076; T077 | Activation text "turning on applies FR-023 at once" untasked/untested | architect |

## LOW
Spec (product-owner): 1 stale Status line; 2 Dependencies still says 9b gate is open; 3 terminology drift (offer-creation/quote-handling/`rfqs:handle`, Q-1/Q1); 4 glossary note: "restricted" includes fail-closed vs port `restricted` kind.
Threat model: 5 old task ids in §3 (pointer to tasks.md map); 6 `liftable` vs `mapping_without_effect`; 7 TM-11 per-channel admin scope unmapped (platform has none — record).
Plan/contracts/tasks (architect): 8 admin-api §2 heading/OQ-D wording; 9 table counts 3+3 vs 4+4; 10 T056 409 without error code; 11 T091 catalog facts via ports only; 12 T059 assert `membership_changed` per rule change; 13 US1-20 explicit in T080; 14 SC-006 timing in T099; 15 Verification lines miss T060/T088/T076 tests; 16 FR-060 integration case; 17 `website_rule_admissions` cleanup on detach.

## Coverage
67 FRs all tasked (partial: FR-039 C1, FR-043 M7, FR-076 M10, FR-092/093 H1); 9 SCs (SC-006 unmeasured); 99 tasks; TM-1..16 mapped (gaps TM-11, TM-4c); all phases ≤ 10 tasks with Verification lines; pl+en covered except H3. Owner answers given with uncertainty (OQ-B, OQ-H) to confirm at acceptance.

**Next:** close C1, H1, H2, H3 (+ MEDIUM), re-run analyze; implementation blocked until clean.

## Round 2 — 2026-11-25

Analyzed `503f528fb` (read-only). `origin/master` `c3e8a8755`, 0 commits on widened drift paths. Spec 192: issue #1901 open, no PR, fork branch `3c740f2c0` (+14 since `bd1edae62`, near done); overlap now also `contracts/src/index.ts`, `error-code-routing/reference-ledgers.ts`, `_i18n/i18n/{en,pl}.json`, `carts/docs/carts.md`. PR #1914 open.

**Verdict: not clean** — 0 CRITICAL, 1 HIGH, 7 MEDIUM, 8 LOW (new). Round 1: all closed (H1 code-verified) except M5 partly (→ N4).

| ID | Severity | Location | Summary | Fix owner |
| --- | --- | --- | --- | --- |
| N1 | HIGH | ports §2 `excludedOnlyByRule`; R-18; T089, T091; FR-090 vs FR-093 | For a rule-excluded (non-member) product every stored channel status is pending or left over; FR-093 says pending ones don't count, FR-090 drops "inactive by channel status"; plan can't tell them apart. T091 unbuildable as specified; T089 setup undefined | architect / owner |
| N2 | MEDIUM | data-model `website_rule_admissions`; T058, T068 | Hook token removals vs "only apply job writes": FR-093 exemption lost after re-admission | architect |
| N3 | MEDIUM | data-model flag note; T068; R-11 | "channel-scoped" wording: per-language write could consume exemption | architect |
| N4 | MEDIUM | checkpoint 2 | Accepts US4-10/12 which are gated (9b) | architect |
| N5 | MEDIUM | T037 | FR-079 governed-channel case needs stream B; undeclared edge | architect |
| N6 | MEDIUM | T070; R-11 read side; FR-093 | Pending values accepted from admin save/copy/read without FR | product-owner / architect |
| N7 | MEDIUM | FR-043 pl text; FR-031/033/036/079/086 | No clarification entry for these; proposals list incomplete | product-owner + owner |
| N8 | MEDIUM | T065 | `sales_channels` FR-082 sweep has no failing test | architect |

LOW: L1 `scoped-values.service.ts:50` caller missing in T070; L2 192 tip/overlap files stale; L3 T077 before T078; L4 threat-model:200 warnings vs FR-086; L5 `no-store` with module absent; L6 checkpoint 1 range FR-074/076; L7 quickstart FR-079 + zero-channel walks; L8 Status line.

Related client-side finding (TM analyze round 2): a PIM connector under a "follow publish" policy writes an inactive channel status for a product hidden in every language and creates it globally inactive — interacts with N1.

## Round 3 — 2026-11-25

Analyzed `dda1f554a` (read-only). `origin/master` `c3e8a8755`, 0 commits on widened paths (incl. `crm`, `projects`). Spec 192: issue open, no PR, fork `53db5236f` (+1 docs-only: `docs/docs/upgrading-an-instance.md` en+pl, carts docs, changeset). PR #1914 open. R-19 verified (CRM "create from opportunity" only navigates to `/orders/new`, `/quote-requests/new`; CRM/projects only read orders/quotes).

**Verdict: analyze clean** — 0 CRITICAL, 0 HIGH, 2 MEDIUM, 5 LOW. Round 2: N1–N8, L1–L7 closed; L8 deferred.

| ID | Severity | Location | Summary | Fix owner |
| --- | --- | --- | --- | --- |
| R1 | MEDIUM | tasks checkpoint 2 | Gated US4-13 not excluded | architect |
| R2 | MEDIUM | tasks Phase 9b preamble | Still "pending values do not count" vs N1 | architect |
| R3 | LOW | research R-11; plan OQ-F row | "written only by the apply job"; "channel-scoped" wording | architect |
| R4 | LOW | T090 | No N1 / US4-13 case on admin order paths | architect |
| R5 | LOW | spec US4-13 | Omits clone-to-quote | product-owner |
| R6 | LOW | plan, spec, tasks conflict note | 192 @ `53db5236f` touches `upgrading-an-instance.md` | architect + product-owner |
| L8 | LOW | spec Status line | Update to "analyze clean (round 3)" | product-owner |

## Round 4 — 2026-11-30 (Phase 11, T104 – T117; research R-22)

Analyzed `9465705aea` plus the owner answers of the same day (Q-S1 – Q-S4, spec.md *Session 2026-11-30*). Read: spec FR-059 / FR-061 / SC-005, plan.md § *Owner answers — Phase 11* and *Timing*, research R-11 / R-16 / R-21 / R-22, tasks T098 – T117 and the traceability tables, `contracts/events-and-errors.md` §1a. Code cross-checked read-only: `search/src/backend/index.ts` (per-product subscriptions, `reindexProducts` — the organisation-merge caller), `catalog/.../routes.public.ts` (hydration through `filterAvailable`).

**Verdict: analyze clean** — 0 CRITICAL, 0 HIGH, 0 MEDIUM, 2 LOW, both fixed in this round.

| ID | Severity | Location | Summary | Fix |
| --- | --- | --- | --- | --- |
| S1 | LOW | spec FR-061 / SC-005 vs tasks | The owner's MUST (an evicted product is never shown by search or type-ahead after commit) had no test; T106 only covered index contents before / after a pass | T106 extended (evicted product hidden before the pass, only facet counts may include it); traceability rows added; spec.md FR-061 / SC-005 carry the wording |
| S2 | LOW | plan.md, tasks.md preamble / Phase 11a | Still said Q-S2 blocks Phase 11 and Phase 11 waits | marked answered; T110 / T111 rows kept; Q-S4 note added to T115 |

Checked and consistent: R-11 (membership commits per batch) and R-16 (+33 / +51 ms accepted, in research) with R-21 (drop at commit) and R-22 (second drop after catch-up, event is a hint); TDD order (T104 → T108, T105 + T107 + T108 → T109, T110 → T111, T112 → T113, T114 → T117; T106 / T110 are failing tests before T111); owners named on every task; no dangling task or contract references; `organisation merge` in Q-S2 is `searchReindexPort.reindexProducts` (R-22 item 1, T110, T111) — no second writer remains. Open for the owner: none. Open for the architect: none (T117's fallback wording returns to the owner only if the catch-up misses).

## Round 5 — 2026-12-02 (Phases 9a / 9b re-planned; owner answers Q1 – Q4 and 9b-C1 – C3)

Analyzed `6e5cf928a4`, read-only for code. Read: spec.md FR-037 / FR-039 – FR-043 / FR-090 / FR-091 and *Session 2026-12-02*; plan.md § *Phases 9a / 9b — design*, blocks table; research R-6, R-23, R-24; tasks T080a – T093b, checkpoints 1, 2, 3a – 3c, the FR → test map; `contracts/ports.md` §2 / §6, `contracts/admin-api.md`, `contracts/events-and-errors.md` §1.

Owner answers recorded this round (spec.md *Session 2026-12-02*): **9b-C1** only the website rule is bypassed, window and audience still apply; **9b-C2** a customer's checkout of an operator-reordered cart does not keep a rule-excluded line (as today); **9b-C3** the buyer's `POST /cart/from-quote-request/:id` is not an accepted-quote conversion (as today), the conversion is `seedBasketFromApproved`. FR-090 and FR-091 amended; C1 – C3 marked resolved in plan.md, tasks.md and research.md (the tasks were already written to these answers, so no task scope changed).

**Verdict: analyze clean** — 0 CRITICAL, 0 HIGH, 0 MEDIUM, 6 LOW, all fixed in this round. Nothing is open for the human. Phases 9a-1, 9a-2 and 9b may start (9b after 9a-1, as the plan says).

| ID | Severity | Location | Summary | Fix |
| --- | --- | --- | --- | --- |
| V1 | LOW | spec FR-090 / FR-091 | "Absent for any other reason" did not list the publication window and the audience; C3 and C2 not stated | FR-090 / FR-091 and the edge-case and out-of-scope lines name window, audience, the accepted-quote conversion paths and the reorder / from-quote-request exclusions |
| V2 | LOW | spec R-6 wording; research R-6; contracts/events-and-errors.md §1; tasks T014 | Said every pricing-generation bump announces `price_lists.catalogue_prices_changed`; commit `fb8287a218` made the Organization merge step an exception (`announceCataloguePrices: false`: no event, no watermark move; a merge step publishes none, spec 192 R-13; audience and display-mode changes cannot move a catalogue price) | the four places carry the exception; `ports.md` `changeWatermark()` ("every write or status flip that emits the event") already agrees |
| V3 | LOW | research R-24 vs T090 | R-24 said T090 pins the seeding only; T090 also pins the customer's refusal at placement (needed so C2 has a test) | research aligned to T090 |
| V4 | LOW | T090 | 9b-C1 had a test only on the quote path (T089) and the catalog contract (T091a); no window / audience case on admin create, preview, clone-to-quote | case added to T090 |
| V5 | LOW | checkpoints 3a / 3b; FR → test map | US1-9, US1-13, US1-14, US1-20 (gated at checkpoint 2) and Q1 – Q4 / C1 – C3 had no accepting checkpoint or map row | added to 3a / 3b acceptance, T080 / T089 / T090 acceptance lines, and map rows |
| V6 | LOW | contracts/admin-api.md; research R-24 table; spec Status | Still "pending R-24 9b-C3" / "open question below" | marked resolved; Status line updated |

Coverage checked: FR-037 / FR-039 (T080a, T080, T081, T081a, T082, T087a); FR-040 – FR-043 (T083 (a) – (e), T084, T085 – T087a); Q1 (T083 share, T084 `share-command.ts` untouched); Q2 and Q4 (T083 (a) – (d), T084 unit cases); Q3 (T085 server flag on any agreed price, T086 screen hides once priced, distinct from `rfqCreate.line.priceMissing`); FR-090 / FR-091, C1 – C3 (T089, T090, T091, T091a, T092, T093, T093c). Contradictions: none left between spec, plan, tasks, research and contracts on C1 – C3 or on the event rule. Ambiguity: none material. Constitution fit: ports stay behind `productRuleGovernancePort` / the availability flag, no new module edge, TDD order (failing test before implementation in every task), changesets and docs tasks present. Scopes: 3a (line checks, backend; security on TM-15 and the `null` system scope) / 3b (+ designer; marker and screens) / 3c (security: no buyer path sets the flag, quote origin vouched, window and audience apply) match the block table; 9b is serial after 9a-1 (shared `orders/backend/routes.ts`), may run beside 9a-2 in its own checkout.

Not verified (out of scope for analyze): the code line citations in R-24 / T089 – T093 were not re-measured against `6e5cf928a4`; the architect measured them at design time.

## Round 6 — 2026-12-03 (block 9a-3: FR-095 – FR-103, US5, SC-010; owner decisions D1 – D15, P1 – P4)

Analyzed `2baf41e0f6` plus this round's spec amendment, read-only for code except to confirm cited facts. Read: spec.md *Session 2026-12-03* (D1 – D15, P1 – P4), FR-037 / FR-039 / FR-041 / FR-086 / FR-088 / FR-095 – FR-103, US5-1 – US5-13, SC-010, *Edge Cases*, *Dependencies*, *Out of Scope*; plan.md § *Block 9a-3 — design*, § *Open for the product owner*, the checkpoints table; research R-25 (decisions 1 – 8); tasks T118 – T134, checkpoints 3d-1, 3d-2, 9a-3c, the FR → test map; `contracts/admin-api.md` §4, `contracts/ports.md` §7; threat-model.md TM-17 – TM-19. Code confirmed: `backend/test/integration/auth/session-destroy-all-for-admin.test.ts` (an administrator's revocation takes the impersonations they started).

Owner answers recorded this round (spec.md *Session 2026-12-03*): **D11** refusal keys spelled with `_` (`product_visibility_restricted_api_key_create`, `…_impersonation_start`), envelope `403 FORBIDDEN`, `details = { reason, code }`; **D12** no organisation screen has an impersonation action — FR-102 covers the customer detail's "Impersonate" and any later entry; **D13** the D8 window is up to 30 days, kept and documented with the remedy; **D14** `audit_log:read` spelling; **D15** the architect's deviation (`customers` asks `admin_users`' `ImpersonationPort.assertMayStart` before its customer lookup, no `customers` → PVR edge) accepted. The plan's and tasks' `[NEEDS CLARIFICATION]` items are marked resolved.

**Verdict: analyze clean** — 0 CRITICAL, 0 HIGH, 0 MEDIUM, 5 LOW (text only, none gates a task). Nothing is open for the human; one product-owner clarification (A5) is confirmed at acceptance. Block 9a-3 (T118 – T134) may start.

| ID | Severity | Location | Summary | Owner of fix |
| --- | --- | --- | --- | --- |
| A1 | LOW | plan.md (§ OQ table, § accepted surfaces), tasks.md (T017/T021 notes near lines 156, 174), threat-model.md (TM-9, §3 note), contracts/admin-api.md (§1 header) | Still write `audit_logs:read`; the code and now the spec write `audit_log:read` (D14). The warning token `audit_logs_read` is a separate identifier and stays. | architect |
| A2 | LOW | contracts/admin-api.md §4 (the `details.code` bullet); research R-25 decision 5 and *Where the "Log in as customer" actions are* | Still say the token spelling and the organisation screens are "to be confirmed by the product owner"; resolved by D11 and D12. | architect |
| A3 | LOW | tasks.md FR → test map (FR-100, US5-13 rows) | US5-13 now also says deactivating the administrator or resetting their password ends the running session (D13's remedy). Covered by the existing `BT/integration/auth/session-destroy-all-for-admin.test.ts`; the map should cite it. | architect |
| A4 | LOW | tasks.md T132 (the D8 paragraph) | Says a role change does not end the session but not that signing out of the Admin UI does not either (D13, research R-25 decision 8). Add the sentence; the 30-day maximum already matches TM-18 and FR-100. | architect |
| A5 | LOW | spec FR-102 | The stale-screen fallback (a screen opened before the mapping shows the action enabled; the server refuses and the screen shows the FR-100 sentence) was built into the plan (R-25 decision 6, T129) without a spec line; added to FR-102 as a product-owner clarification consistent with D9 and FR-060, to be confirmed at acceptance. | product-owner (done) |

Coverage checked: FR-095 (T118 – T120; US5-7 with the module off for P3; US5-8 pin); FR-096 (T119 port half, T127 intake, T132); FR-097 (T127, T132); FR-098 (T122, T123; US5-1, US5-2, P2 byte-identical across bindings, list / revoke unchanged); FR-099 (T124, T125; US5-3 on both routes, P2 for unknown / malformed / deleted customers, admin session untouched); FR-100 (unrestricted kinds US5-4, module off / absent US5-5, next-request timing, en / pl texts, D7 US5-6, D8 / D13 US5-13); FR-101 (T133 upgrade note incl. the D1 list, P4 behaviour changes and the extra composer changes of the build, T134 minor changesets); FR-102 (T126 `/admin/me`, T128 – T130 incl. keyboard, screen reader, enabled while off, the direct-URL create form, the fallback); FR-103 / FR-086 (T131); SC-010 (T119, T122, T124, T129, T131); FR-088 2026-12-03 additions (T132). Every US5 scenario has a task.

Contradictions: none left between spec, plan, tasks, research, contracts and threat model on the envelope, the token spelling, the screens, the 30-day window, the P2 ordering (refusal after the route's permission, before any target lookup — R-25 decision 4, TM-17, TM-18, T122, T124) or the module-off behaviour. The `/admin/me` catch (R-25 decision 6) fails open only for the courtesy flag; the refusals never catch, which FR-102 ("a courtesy, not the control") allows. Constitution fit: the two new `degrades-without` edges (`api_keys`, `admin_users`) are non-binding; `customers` gains no edge (D15); TDD order holds (each implement task follows its failing tests, regression pins marked); changesets minor (D1); docs and upgrade note tasks present; no D6 content in docs, plan or threat model.

Not verified (out of scope for analyze): the code line citations of R-25 and T118 – T134 were not re-measured; the architect measured them at `920f022807`.
