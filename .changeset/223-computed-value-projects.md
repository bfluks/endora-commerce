---
"@endora-commerce/mod-projects": minor
---

Projects can **compute a project's value** from its linked records: the sum of its counting orders at their net goods amount, or, while no order counts, the latest quote's amount, in one currency, never converted. The setting it depends on, `projects.automatic_values`, is registered **hidden** in this release: the generic settings routes do not serve it, it stays off, and every answer, screen and figure is what it was. It is offered from the later release that lets a value entered by hand override the computed one.

What this release adds:

- **Bookkeeping that keeps a figure due.** Migration `projects_computed_value` (reversible) adds the stored figure and a revision counter to `projects`; existing projects start out due and manual values are untouched. Links, unlinks, both merges, order status changes and the quote events raise the counter whatever the setting, so nothing is missed by the time it is offered.
- **A background sweep.** A new BullMQ Job Scheduler, `projects-value-sweep`, fires every 20 seconds. While the setting is off, as it is throughout this release, it computes nothing. When on, it recomputes what is due, what waits for Quote Requests and what was not checked for an hour, in batches of 200, at most 50 batches per tick; it stops between batches when Projects is switched off, never waits for a row an editor holds, and puts off a project whose records cannot be read, logging the full error.
- **Reads that ask who may see a value.** The list, its sort by value, analytics, the project's screen, *Linked records* and `projectReadPort` are ready to answer a computed value only to a reader who may read the records it comes from; in this release they answer the value entered by hand, as before. Admin texts for the computed value ship in English and Polish, unused until the setting is offered.

A computed value is bookkeeping: it writes no history entry and moves neither `version` nor `updated_at`.
