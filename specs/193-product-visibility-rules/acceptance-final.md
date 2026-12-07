# Final acceptance — spec 193, product visibility rules (issue #1908, ClickUp TM-208)

Product owner (`endora-commerce-product-owner`), 2026-12-07, branch `feat/193-product-visibility-rules`, tip `b4cfa72cf2`
before this file. I did not author the code. This is the spec's closing acceptance. It does not repeat the checkpoint
reviews: it joins them, records the owner's confirmations of 2026-12-07 (spec D22 – D26) and lists what remains.
No Docker here: no database-backed suite was run by me for this file; the evidence is the checkpoint files, which name what
each of them ran or read, and the CI runs they cite.

**Verdict: ACCEPTED WITH CONDITIONS.** No blocking drift between spec, code, tests and docs at any checkpoint, and every
decision the checkpoints left open for the owner is now confirmed. The conditions are the human browser checks, the open
items outside this spec, and the pre-PR steps below. None of them reopens a requirement.

## Evidence files
| Checkpoint | File | Scope |
|---|---|---|
| 1 (backend block) | no standalone file; recorded in `tasks.md` (*Review checkpoint 1* and its two fix rounds) | ungated backend FRs, traceability; re-checked in checkpoint 5 |
| 2 (UI block) | `acceptance-checkpoint-2.md` | US1, US2, US4 UI parts, FR-074, FR-076 |
| 5 (after master merge and security series) | `acceptance-checkpoint-5.md` | all in-scope FRs and SCs of Phases 1 – 8, 10, 11 |
| 3a (line checks, backend) | no standalone file; recorded in `tasks.md` (*Review checkpoint 3a*); the screens and the later blocks that reuse the checks are in the files below | FR-037, FR-039, FR-041, FR-042, US1-9, US1-13, US1-20, US3-1, US3-2, US3-5 (backend) |
| 3b (marker, screens) | `acceptance-checkpoint-9a-2.md` | FR-040 – FR-043, US3-3, US3-4, US1-14, screen half of FR-037 / FR-041 |
| 3c (sales-team paths) | `acceptance-checkpoint-9b.md` | FR-090, FR-091, US4-10, US4-12, US4-13, D18, D20, D21 |
| 3d (restricted-role refusals) | `acceptance-checkpoint-9a-3.md` | FR-095 – FR-103, US5-1 – US5-13, SC-010 |
| 3e (quick order on behalf) | `acceptance-checkpoint-9c.md` | FR-104, US5-14 – US5-18, D19 |

## Requirements
| FR / SC | Accepting evidence | Verdict |
|---|---|---|
| FR-001 – FR-007 (catalogue price per currency, 0 versus none, variants, designated book) | checkpoint 1 record, re-checked in 5; 2 (SC-001 matrix, US1-1 – US1-3) | accepted |
| FR-010 – FR-014 (categories) | 1, 2 (US2-1 – US2-4) | accepted |
| FR-020 – FR-026 (role mapping, fail-closed, self-lifting permissions, overview) | 1, 2 (US2, FR-024 with `handlesQuoteRequests`, owner ruling 2026-11-30) | accepted |
| FR-030 – FR-036 (admin reads narrowed, server-side, `no-store`) | 1, 2, 5 (FR-033 bulk operations, id case) | accepted |
| FR-037, FR-039, FR-041, FR-042 (line checks on order and quote create and edit) | 3a record; 3b (screens, refusal by `details[].path`); 3e (same refusal on quick order) | accepted |
| FR-038 (edits by id outside catalog routes) | 1 record; 5 | accepted |
| FR-040 (picker and browser narrowed) | 3b | accepted |
| FR-043 (marker) | 3b; Modify rule and failed-read rule confirmed (D23, D26) and written into FR-043 | accepted, browser check below |
| FR-050 – FR-062 (website rule, governance, admission, search sync) | 1, 2 (US4), 5 (SC-005 walk) | accepted |
| FR-070 – FR-077, FR-079 (permissions, i18n, off-state, activation text) | 2 (FR-074, FR-076 by owner ruling), 5, 9b (FR-073) | accepted |
| FR-080 – FR-088 (other admin read paths, audit, feeds, docs table) | 5; 9b and 9c add the table rows | accepted |
| FR-090, FR-091 (sales-team purchase paths) | 3c (9b) | accepted |
| FR-092 – FR-094 (kernel admission, export and replace) | 1, 2 | accepted |
| FR-095 – FR-103 (caller rules, impersonation and API key refusals, hints, warnings, upgrade note) | 3d (9a-3) | accepted, browser checks below |
| FR-104 (quick order on behalf) | 3e; missing-product rule confirmed D22 | accepted |
| SC-001, SC-002, SC-003, SC-004, SC-009 | 1, 2, 5, 3b (SC-003 detail `no-store`) | accepted |
| SC-005, SC-006 | 5 (walk figures) | accepted |
| SC-007, SC-008 | 5 (owner ruling R-16, +52 ms accepted 2026-12-01) | accepted by owner ruling |
| SC-010 | 3d | accepted |

## User stories
| Story | Evidence | Verdict |
|---|---|---|
| US1 (restricted user finds only the products the category allows; US1-1 – US1-20) | 2 (US1-1 – US1-8, -10 – -12, -15 – -19), 3a record (US1-9, -13, -20), 3b (US1-14) | accepted |
| US2 (configure categories, price books, role mapping; US2-1 – US2-15) | 2 | accepted (activation confirm: owner ruling, no platform hook) |
| US3 (sales representative quotes only what they may sell; US3-1 – US3-5) | 3a record, 3b | accepted |
| US4 (storefront follows the website rule; US4-1 – US4-13) | 2 (US4-1 – -9, -11), 3c (US4-10, -12, -13); 5 | accepted |
| US5 (restricted user cannot step around the line checks; US5-1 – US5-18) | 3d (US5-1 – US5-13), 3e (US5-14 – US5-18) | accepted |

## Owner confirmations in force (2026-12-07, spec D22 – D26)
D22 missing product or variant on a restricted administrator's quick-order build refused as hidden; D23 Modify marker rule;
D24 refusal copy (EN and PL); D25 Save / Create disabled while a marked line remains; D26 failed marker read after a
committed write answers without the marker and logs the full error. Earlier rulings (2026-12-01, SC-007, FR-076, the
`?extensions` oracle) stand.

## Open items outside this spec (tracked in `tasks.md`, § *Open items outside this spec*)
1. Caller rules for `orderCommandPort.place` and `cartWritePort` on the pattern of FR-095 (D18, TM-20).
2. Pre-existing: an admin quote write can answer an error after its Command committed when `serializeFull` (or the share's
   read-back) throws (formerly WT-5).
3. The twelve follow-ups listed in `acceptance-checkpoint-5.md` (id handling, redaction, a raw English bulk-operation message,
   log level of the expected `503 MODULE_DISABLED`, and others) are developer items and none is a requirement of this spec.
4. Accepted tells, recorded and not defects: all-variants-hidden product answers `variant_not_resolved` on quick-order import
   (D19 clarification); submit-for-approval has no end-to-end DB case; search and type-ahead have no "storefront unchanged"
   test for rule-excluded products (checkpoint 3c conditions 1 and 2).

## Remaining human checks (browser; accepted on tests until done)
From 3b (`acceptance-checkpoint-9a-2.md`):
- legibility of the "no fixed price" badge, not read as the *Inactive* badge;
- Polish fit at 360 px of the row note and the bar reason beside the sticky actions;
- focus after a refused save lands clear of the sticky bar;
- screen-reader announcement of the preview status region and of the button reason.

From 3d (`acceptance-checkpoint-9a-3.md`):
- Polish fit at 360 px (hint wrapping on the API keys screen and the customer menu entry), width of the disabled menu entry;
- screen reader: the hint is announced with the disabled control;
- forced-colors.

The same four checks also apply to the quick-order screen of 3e (sentence once, marked rows, disabled builds, focus to the
first marked row); the designer fixed two WARNs there and no browser pass is on record. Add it to the pass.

## Pre-PR steps that remain (before the upstream pull request)
1. **Merge `origin/master`.** Move this spec's sections out of the released `docs/docs/upgrading-an-instance/0.114.0.md`
   (and its Polish copy) into the next version's page, as 0.114.0 is released upstream; resolve the add/add conflict on
   `0.115.0.md` (the branch's page was created for the quick-order block, master has its own). Keep both pages' content;
   regenerate the generated artefacts after the merge; re-check that the changesets are all `minor`.
2. **Renumber the spec to a free number.** `193` is taken upstream by `193-admin-form-extensions`. Rename the directory,
   the branch name for the PR, and every reference (spec, plan, tasks, research, checkpoints, docs, code comments and test
   names that cite the path); the public text must carry no bare spec number. Check `origin/master` and open PRs for the
   number before choosing it. The upgrade-note path references to `specs/193-product-visibility-rules/` change with it.
3. **DCO on the real repository's CI.** The fork's `dco` job fails on every push (no `origin/master` in its checkout); the local
   `dco-signoff.ts origin/master HEAD` run was clean at the last report. Confirm on the real CI after the merge and rename,
   and keep every new commit signed off.
4. After the merge, re-run on the real CI the OpenAPI baseline contract test and the Postgres-backed suites named in the
   checkpoints (they need services; none ran in this session).

## What I read and ran for this file
- Read: `spec.md` (header, D18 – D21, FR-043, FR-104), `tasks.md` (checkpoints 1, 3a, walk-through follow-ups, open items),
  the six checkpoint files in this directory, `.claude/agents/endora-commerce-product-owner.md`.
- Ran: `pnpm run check:language` (see the commit). I ran no test suite for this acceptance; the evidence column rests on the
  checkpoint files and the CI runs they cite.
