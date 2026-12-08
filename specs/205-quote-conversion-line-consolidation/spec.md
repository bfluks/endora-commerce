# Feature Specification: Quote conversion line consolidation

**Feature Branch**: `feat/205-quote-conversion-line-consolidation`
**Created**: 2026-12-08
**Status**: Draft — owner decisions of 2026-12-08 carried below (*Clarifications*); three open
questions await the owner (*Open Questions*, Q-1 – Q-3) before planning
**Input**: When an accepted quote becomes a basket, every quote line becomes its own basket line,
so a product the seller quoted on two lines at one price reaches the order — and the ERP the
order is handed to — as two lines. An ERP that takes one line per product cannot accept that
order. This feature adds an opt-in setting of the quote requests module: when it is on, quote
lines of the same product, variant, agreed unit price, currency and packaging unit become **one**
basket line carrying the summed quantity. Off by default; the quote itself never consolidates.
It narrows `specs/159-quote-request-item-groups/` D6 at the conversion step when the setting is
on (*Amendment of 159* below).

## Context

Measured on `origin/master` `6b6ca49826` (2026-12-08). Module paths are relative to
`packages/modules/` unless they name another location.

- **Both conversions share one seeding step.** The customer's conversion
  (`POST /api/v1/quote-requests/:id/convert-to-order`) and the administrator's *Prepare customer
  basket* (`RfqAdminService.prepareCustomerBasket`, issue #170) both call
  `RfqService.seedBasketFromApproved` (`quote_requests/src/backend/services/rfq-service.ts`). It
  reads the quote's lines in display order (feature 159), refuses an unpriced line and an
  unavailable product, and hands one seed line per quote line to
  `carts.replaceItemsForCustomer` (`carts/src/backend/services/cart-read-port.ts`), which clears
  the customer's active basket on that channel and writes **"one line per seed line, never
  merged"**. Reorder (`orders`) and admin order creation use the same port and rely on that rule.
- **A quote may carry one product on several lines.** Feature 159 D6 (owner, 2026-10-21) allows
  the same product and variant on several lines, in different groups (sections) or twice in one,
  "through the whole chain … the conversion to an order …". The quote never consolidates
  (research N-31; `backend/test/integration/quote_requests/same-product-lines.test.ts`).
- **Agreed price and minimums are bound to the agreed quantity.** A quote-seeded basket line
  stores `agreedQuantity` = its seeded quantity; the agreed price holds only at that quantity
  (`carts/src/backend/services/cart-line-pricing.ts`) and the catalogue minimums exemption
  (feature 155, FR-028; `carts/src/backend/services/cart-minimums.ts`) reads it.
- **Order provenance and commitment.** `judgeQuoteRequestSource`
  (`orders/src/backend/domain/quote-request-source.ts`) vouches an order as the quote's by
  product, variant and price — not quantity — so a basket with fewer, larger lines still vouches
  and the quote still reaches *Completed*. The placement-time commitment check
  (`orders/src/backend/domain/quote-commitment.ts`, issue #167) compares each line's quantity to
  its seeded quantity, per line.
- **Sections are carried onto the order by matching.** `carryQuoteGrouping`
  (`orders/src/backend/domain/quote-line-groups.ts`) lets each order line claim a quote line in
  passes: product + variant + quantity + price, then product + variant + price, then looser ones.
  A merged line normally fails the first pass and claims the **first** unclaimed quote line of its
  product and price in display order — which is the section rule D4 wants. Packaging unit takes
  no part in that matching, though, so a merged line whose summed quantity equals another
  same-price line's quantity can claim that other line in the first pass (*Edge Cases*; US2
  scenario 3).
- **Packaging unit on quote lines.** A quote line snapshots `packagingUnitName` /
  `packagingUnitBaseQuantity` (feature 043) and `packagingUnitId` (feature 155, FR-026). Its
  `quantity` counts base pieces. The seed lines passed to the basket carry no packaging unit
  today.
- **Line notes** are not carried from quote lines to basket lines today, so merging loses none.
- **Audit and count.** The customer conversion audits `quote_request.convert_to_order` and the
  admin action audits `quote_request.prepare_customer_basket`, both with `itemCount` =
  `seeded.items.length` — the number of **basket** lines. The admin action returns the same
  number, and the admin quote screen shows it in `rfq.detail.convert.success` ("The customer's
  basket is ready: {count} line(s) at the agreed prices."). Today basket lines and quote lines
  are equal in number, so the distinction never mattered.
- **Settings resolve per sales channel.** Every setting resolves per-channel value →
  platform-wide value → default (`packages/contracts/src/settings.ts`).

## Clarifications

### Owner decisions, 2026-12-08

- **D1 — Opt-in setting, default off.** A setting of the quote requests module switches
  consolidation on. Off, conversion behaves exactly as today. An instance switches it on.
- **D2 — Merge key.** Lines merge only when product, variant, agreed unit price (compared as a
  decimal value, not as text), currency **and** packaging unit are all the same. A line that
  differs in any part goes to the basket as its own line. Nothing is blocked; no weighted average
  price is ever computed.
- **D3 — Quantity.** The merged line's quantity is the sum of the merged lines' quantities, and
  its agreed quantity is that same sum.
- **D4 — Sections (option A).** One product in different sections of the quote (e.g. "floor 1",
  "floor 2") merges; the merged line belongs to the section of the **first** merged line in the
  quote's display order. A section left with no line does not appear on the order.
- **D5 — The quote never consolidates.** An invariant, unchanged by this feature, whatever the
  setting.
- **D6 — Where the merge happens.** The merge belongs to the quote conversion only. The basket
  seeding used by reorder and admin order creation keeps its "never merged" rule. Placement:
  `seedBasketFromApproved` in `quote_requests`, not `replaceItemsForCustomer` in `carts`.

### Open for the owner

Q-1 (which setting value governs), Q-2 (packaging-unit identity) and Q-3 (audit content) are
listed with recommendations under *Open Questions*; each is marked as needing clarification in the
requirement it decides (FR-003, FR-010, FR-030).

## User Scenarios & Testing *(mandatory)*

### User Story 1 — A quote with one product on several lines converts to one basket line (Priority: P1) — MVP

An instance hands its orders to an ERP that takes one line per product. A seller quoted product X
on two lines — 5 pieces for "floor 1" and 3 pieces for "floor 2" — at the same agreed price. With
consolidation switched on, the customer converts the accepted quote and finds **one** basket line
of 8 pieces at the agreed price; the order they place carries one line, and the ERP accepts it.

**Why this priority**: it is the whole purpose of the feature — without it the instance's ERP
refuses such orders.

**Independent Test**: switch the setting on, accept a quote with two same-product, same-price
lines, convert it, and inspect the basket and the placed order.

**Acceptance Scenarios**:

1. **Given** the setting is on and an accepted quote has X × 5 and X × 3 at 10.00 PLN, same
   variant and packaging unit, **When** the customer converts it, **Then** the basket holds one
   line X × 8 at 10.00 PLN whose agreed quantity is 8.
2. **Given** the same quote and the setting on, **When** an administrator uses *Prepare customer
   basket*, **Then** the customer's basket holds the same single line X × 8.
3. **Given** the basket of scenario 1, **When** the customer places the order without changing
   the quantity, **Then** the order has one line X × 8 at 10.00 PLN, is recognised as the quote's
   order, and the quote moves to *Completed*.
4. **Given** the basket of scenario 1, **When** the customer changes the line's quantity to 7,
   **Then** the agreed price no longer holds for that line, exactly as for any quote-seeded line
   whose quantity departs from its agreed quantity today.
5. **Given** product X has a catalogue minimum or step that 8 meets only through the quote's
   exemption, **When** the basket of scenario 1 is checked, **Then** the line is exempt from the
   minimums as long as its quantity is 8.
6. **Given** the setting is on and the quote is X × 5 at 10.00 and X × 3 at 9.50, **When** it is
   converted, **Then** the basket holds two lines, X × 5 at 10.00 and X × 3 at 9.50, and nothing
   is refused.
7. **Given** the setting is on and the two agreed prices are equal in value but written with a
   different number of decimal places (e.g. `10.5` and `10.5000`), **When** the quote is
   converted, **Then** the two lines merge.
8. **Given** the setting is on and three lines X × 2, X × 3, X × 4 share one key, **When** the
   quote is converted, **Then** the basket holds one line X × 9.

---

### User Story 2 — Sections of the quote on an order with merged lines (Priority: P1)

The quote is organised in sections. When lines of one product in two sections merge, the order
shows the merged line in the section of the first of them, and shows no empty section.

**Why this priority**: an order with a misplaced line or an empty heading misleads the buyer and
the operator; the owner ruled on it explicitly (D4).

**Independent Test**: convert a sectioned quote with the setting on, place the order, and inspect
the order's sections.

**Acceptance Scenarios**:

1. **Given** the setting is on and the quote has section "floor 1" with X × 5 and Y × 2, and
   section "floor 2" with X × 3, all X at one price, **When** the order is placed from the
   converted basket, **Then** the order shows X × 8 and Y × 2 under "floor 1", and no "floor 2"
   section.
2. **Given** the setting is on and section "floor 2" also holds Z × 1, **When** the order is
   placed, **Then** "floor 2" appears with Z × 1 only.
3. **Given** the setting is on and the quote has, all at one price and in this display order,
   X × 5 (no packaging unit, section A), X × 3 (no packaging unit, section B), X × 8 in a box
   (section C) and X × 2 in a box (section D), **When** the converted basket (X × 8 without unit,
   X × 10 in boxes) is ordered, **Then** the order shows X × 8 under section A and X × 10 under
   section C, and no section B or D. (Today's section matching would put X × 8 under C — it
   matches the box line's quantity — and X × 10 under A.)
4. **Given** the setting is on, **When** the basket is seeded, **Then** its lines are in the
   quote's display order, each merged line at the place of the first line it merged.

---

### User Story 3 — An instance that does not switch it on sees no change (Priority: P1)

Every instance that leaves the setting off keeps today's behaviour exactly: one basket line per
quote line.

**Why this priority**: default-off is an owner decision; a regression would change every
existing instance's orders.

**Independent Test**: with the setting at its default, run the existing conversion and
section-carry tests unchanged.

**Acceptance Scenarios**:

1. **Given** the setting is off (default), **When** a quote with X × 5 and X × 3 at one price is
   converted by the customer or prepared by an administrator, **Then** the basket holds two lines
   X × 5 and X × 3, as today.
2. **Given** the setting is off, **When** the order is placed from a quote whose one product is
   split over two sections at one price, **Then** each line lands in its own section — the
   existing test `backend/test/integration/orders/place-order-quote-groups.test.ts` ("one product
   split over two groups at one price lands in the right groups") passes unchanged.
3. **Given** either setting value, **When** the quote with X × 5 and X × 3 is viewed, revised or
   printed, **Then** it still shows two lines —
   `backend/test/integration/quote_requests/same-product-lines.test.ts` passes unchanged.

---

### User Story 4 — The operator switches consolidation on (Priority: P2)

An administrator finds the setting among the quote requests settings, reads what it does in their
language (English or Polish), and switches it on.

**Why this priority**: needed to use story 1, but a small, standard surface.

**Independent Test**: open the settings screen, find the setting in the quote requests group, flip
it, convert a quote.

**Acceptance Scenarios**:

1. **Given** an administrator who may edit settings, **When** they open the quote requests
   settings group, **Then** they see the setting with a name and description in English and in
   Polish, off by default.
2. **Given** the setting was just switched on, **When** a basket seeded before the change is
   checked out, **Then** it is unchanged — the setting applies to conversions made after the
   change.

### Edge Cases

- **Same product, different variant** — not merged; a line without a variant never merges with
  one that has a variant.
- **Same product, different packaging unit** (or one with a unit and one without) — not merged,
  even at one price (US2 scenario 3).
- **Section carry coincidence** — a merged line whose summed quantity equals the quantity of
  another quote line of the same product and price (one that did not merge into it, e.g. because
  its packaging unit differs) must still land in the section of the first line it merged
  (US2 scenario 3, FR-014); today's matching alone would give it the other line's section.
- **Mixed outcome** — a quote may yield merged and unmerged lines of one product side by side
  (two lines at 10.00 merge, a third at 9.50 stays separate).
- **Conversion refusals unchanged** — an unpriced line, an unavailable or archived product, a
  lapsed validity, an empty quote, a head-office contact on the admin action: refused exactly as
  today, before anything is merged and before the basket is cleared.
- **Placement-time commitment** (issue #167) — a merged line still at its agreed quantity is
  priced at the agreement; after the validity lapses, placement refuses it as it would any
  quote-priced line.
- **Re-conversion** — converting the same accepted quote again replaces the basket as today; the
  setting value at the moment of that conversion decides.
- **Module off** — with the quote requests module deactivated there is no conversion and the
  setting has no effect (Principle XVII); the setting keeps its value and applies again when the
  module is switched back on.
- **Customer edits after conversion** — if the customer later adds product X to the basket again,
  what happens is today's basket behaviour, unchanged by this feature.

## Requirements *(mandatory)*

### Functional Requirements

**Setting**

- **FR-001**: The quote requests module MUST offer a boolean setting in its own settings group,
  named "Consolidate lines of one product at one price when a quote converts to a basket",
  default **off**.
- **FR-002**: The setting MUST have a name and a description in English and Polish, the English
  description within the settings-description budget of `specs/conventions/module-i18n.md` (120
  characters), with the full explanation in the module documentation (FR-040). The documentation
  MUST say that merged lines carry the summed quantity, that lines differing in price, variant,
  currency or packaging unit stay separate, that the quote itself is never changed, and that the
  setting applies to conversions made after it is switched. Proposed copy (final wording is the
  designer's, in the module's existing terminology — "oferta" for the quote, "pozycja" for a
  line):
  - en name: "Consolidate lines of one product at one price when a quote converts to a basket";
    en description: "On conversion to a basket, quote lines with equal product, variant, price, currency and unit become one line."
  - pl name: "Łącz pozycje tego samego produktu w tej samej cenie przy przenoszeniu oferty do
    koszyka"; pl description: "Przy przenoszeniu oferty do koszyka pozycje z tym samym produktem,
    wariantem, ceną, walutą i jednostką stają się jedną pozycją."
- **FR-003**: The setting value that governs a conversion MUST be the one resolved for the sales
  channel the basket is seeded on [NEEDS CLARIFICATION: Q-1 — per channel of the seeded basket,
  or one platform-wide value?].

**Consolidation (setting on)**

- **FR-010**: When the setting is on, the customer's conversion and the administrator's *Prepare
  customer basket* MUST seed the basket with one line per distinct merge key among the quote's
  lines. The merge key is: product; variant (or its absence); agreed unit price compared as a
  decimal value; currency; packaging unit
  [NEEDS CLARIFICATION: Q-2 — what makes two packaging units "the same"].
- **FR-011**: A merged basket line's quantity MUST be the sum of the merged quote lines'
  quantities, its agreed quantity MUST equal that sum, and its unit price and agreed unit price
  MUST be the common agreed unit price. No averaged or recomputed price is ever produced.
- **FR-012**: Lines whose merge keys differ MUST be seeded as separate basket lines; a difference
  MUST NOT refuse or block the conversion.
- **FR-013**: The seeded basket MUST list lines in the quote's display order, each merged line at
  the position of the first quote line it merged.
- **FR-014**: When an order is placed from a consolidated basket, each merged line MUST belong to
  the section of the first quote line it merged (quote display order), and a section none of
  whose lines remain MUST NOT appear on the order. This MUST hold even when the merged quantity
  equals the quantity of another quote line of the same product and price that it did not merge
  (US2 scenario 3).
- **FR-015**: An order placed from a consolidated basket without changing quantities MUST be
  recognised as the order of its quote, and the quote MUST reach *Completed* as it does today.
- **FR-016**: A merged line MUST keep the agreed price while, and only while, its quantity equals
  its agreed quantity, and MUST be exempt from catalogue minimums on the same condition, as any
  quote-seeded line is today.
- **FR-017**: The placement-time check of the quote's commitment (issue #167) MUST treat a merged
  line exactly as it treats any quote-seeded line.
- **FR-018**: Every existing conversion refusal (unpriced line, unavailable or archived product,
  lapsed validity, empty quote, status and party checks) MUST be decided before consolidation and
  behave unchanged; a refused conversion leaves the basket untouched as today.

**Unchanged behaviour**

- **FR-020**: When the setting is off, conversion MUST behave exactly as today: one basket line per
  quote line, never merged (US3).
- **FR-021**: The quote — its lines, revisions, customer and admin views and its PDF — MUST NOT
  be consolidated, whatever the setting (D5).
- **FR-022**: Reorder and admin order creation MUST NOT merge lines, whatever the setting.
- **FR-023**: Changing the setting MUST NOT alter any basket already seeded or order already
  placed.

**Audit and feedback**

- **FR-030**: `itemCount` in the `quote_request.convert_to_order` and
  `quote_request.prepare_customer_basket` audit entries, in the admin action's response and in
  the admin success message MUST mean the number of **basket** lines seeded (today's meaning).
  Both audit entries MUST also record the number of quote lines converted and whether
  consolidation was on [NEEDS CLARIFICATION: Q-3 — confirm the audit content].

**Documentation and tests**

- **FR-040**: The quote requests module documentation
  (`packages/modules/quote_requests/docs/quote_requests.md`) MUST describe the setting, the merge
  key, the section rule, the default, and that the quote never changes; its Polish twin under
  `docs/i18n/pl/` MUST be updated in the same change (`specs/conventions/module-documentation.md`).
- **FR-041**: Tests MUST cover: the merge for the customer conversion and for the admin action;
  no merge across each differing key part (price, variant, currency, packaging unit); decimal
  price equality; three-way merge; agreed price and minimums exemption at the summed quantity;
  order provenance and *Completed*; placement-time commitment; section carry including the
  coincidence case; the off-state regression (the two existing tests named in US3, unchanged);
  reorder and admin order creation still never merging; the audit content.

### Key Entities

- **Consolidation setting** — a boolean setting of the quote requests module, default off,
  resolved per FR-003.
- **Merge key** — product, variant, agreed unit price (decimal value), currency and packaging
  unit of a quote line.
- **Merged basket line** — a quote-seeded basket line standing for one or more quote lines of one
  merge key; its quantity and agreed quantity are their sum; it carries the quote's agreement like
  any quote-seeded line.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: With the setting on, an order placed unchanged from a quote carries exactly one
  line per merge key, in every tested scenario.
- **SC-002**: With the setting off, every existing conversion and section-carry test passes
  without modification.
- **SC-003**: The order total of a consolidated conversion equals the order total of the same
  quote converted with the setting off, to the smallest currency unit.
- **SC-004**: An administrator finds and switches the setting from the settings screen using only
  its own name and description, in either supported language.

## Assumptions

- Quote line quantities count base pieces, so summing lines of one packaging unit is meaningful.
- Lines of one quote share one currency in practice; currency stays in the merge key as a
  safeguard.
- The customer is not told that lines were combined: the basket simply shows the merged line,
  and the quote remains available to compare against.
- No new permission: the setting is edited with the existing settings permission.
- The basket line does not gain a packaging unit or a line note from this feature; seeding is
  unchanged apart from the merge.

## Amendment of 159

`specs/159-quote-request-item-groups/` decision D6 (159 D6, not this spec's D6) promises one product on several lines "through the
whole chain", the conversion to an order included. With this feature's setting **on**, that
promise ends at the quote: the conversion merges same-key lines (FR-010) and the order carries
the merged line in the first merged line's section (FR-014). With the setting **off** 159 D6 holds
unchanged (FR-020). The quote itself keeps 159 D6 in both cases (FR-021). 159 carries a pointer
back to this amendment.

## Out of Scope

- Consolidating the quote or its revisions, or a "merge lines" action on the quote.
- Consolidating baskets from reorder, admin order creation, quick order or ordinary add-to-basket.
- Weighted-average or otherwise recomputed prices; merging lines that differ in price.
- Carrying line notes or packaging units from quote lines to basket lines.
- Any ERP-specific export format.

## Open Questions

- **Q-1 — Which setting value governs?** (FR-003.) Settings resolve per sales channel. The
  customer's conversion seeds the basket on the channel they convert on; the administrator's
  action seeds the basket of the quote's own channel. **Recommendation:** the value resolved for
  the channel the basket is seeded on — the system that receives the order belongs to that store
  — with the platform-wide value as the usual way to set it. Alternative: one platform-wide value
  with no per-channel override.
- **Q-2 — When are two packaging units "the same"?** (FR-010.) A quote line records a packaging
  unit id (feature 155) and a name / base-quantity snapshot (feature 043); older lines may have
  only the snapshot; many lines have none. **Recommendation:** two lines with no unit match; two
  lines with a unit id match when the ids are equal; when either line has no id, they match when
  snapshot name and base quantity are both equal; a line with a unit never matches one without.
  Note for the owner: basket lines carry no packaging unit (*Assumptions*), so two lines that
  differ only in packaging unit reach the basket and the order as two lines of one product at one
  price that look alike — the ERP case this feature serves may still refuse them. If that matters,
  the alternative is to leave packaging unit out of the key (quantities are in base pieces, so the
  sum stays correct), which would change owner decision D2.
- **Q-3 — Audit content and the admin message.** (FR-030.) **Recommendation:** keep `itemCount`
  as the number of basket lines (today's meaning, and what the admin message "{count} line(s)"
  reports), and add the number of quote lines and a flag saying whether consolidation was on to
  both audit entries. Alternative: make `itemCount` count quote lines — rejected because the
  admin message would then over-count the basket.
