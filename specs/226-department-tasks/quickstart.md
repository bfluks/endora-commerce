# Quickstart: a walk through each pull request

Run the demo instance. Use three administrators: **A** may do everything; **B** and **C** hold *View tasks* only, unless a
step says otherwise. Walk each PR once in English and once in Polish, and once at 390 px width.

## PR 1 — Organization link

1. As A open an Organization › *Tasks*. The tab is empty and says so. Choose *Add task*: the form names the Organization.
   Save. You are back on the tab; the count is 1.
2. Open the task: *Linked records* names the Organization. Click it: you are on its screen.
3. Close the task. The tab still lists it; the count is 0.
4. On an order choose *Add task*. Both the order and its Organization are there. Remove the Organization, save: only the
   order is linked.
5. Link a private customer. The picker marks it *Private customer*.
6. As B (no *View customers*) open the first task: the link reads *Unavailable record*.
7. Link one task to two Organizations. Preview their merge: it counts the link. Merge: one link is left, to the survivor.
8. Filter *Tasks* by the Organization. Switch Tasks off: the tab is gone. On again: everything is back.

## PR 4a — Shared calendar parts

1. Open CRM's calendar before and after the change, side by side: month, week, day, agenda.
2. *Previous*, *Next*, *Today*, *Go to date*; "+N more"; an Opportunity's *Events* tab; 390 px. Nothing differs.

## PR 4b — My week and month

1. Give yourself tasks: today 09:00, today 14:00, today without a time, one overdue from last week, one without a date.
2. *My tasks* › *Calendar*. Today shows: without a time, 09:00, 14:00. Two counts say 1 and 1.
3. Open each count: the list holds exactly that task. Go back: you are in the same week.
4. Open a task and go back: the same week again. Copy the address into a new window: the same week.
5. Switch to *Month*. Put five tasks on one day: three and *+2 more*, which opens that week.
6. Set a filter on the list, switch to the calendar: it still applies. Reload *My tasks* without parameters: the calendar
   is remembered.
7. Set the browser to another time zone: days and times do not change, and the zone is named.
8. Walk the week with the keyboard only. At 390 px it is a list of days.

## PR 5a — Rows for people

1. *Tasks* › *Calendar* › *People*: choose A, B and somebody with no task. Three rows; one says *No tasks*.
2. A task with two assignees is in both rows. Each row has its two counts, and each opens the right list.
3. The fixed sentence about hidden tasks is there. It is also there for a week without any.
4. Sign in on a second browser: the same people. Open a colleague's link: their people. Open *Tasks* again: yours.
5. Go to the list: its assignee filter is what it was.

## PR 2 — Staff groups

1. Palette: "staff groups". Create *Support* / *Wsparcie* with A, B and C. Create *Sales* with B.
2. Switch the language: names change. Deactivate C: *Support* counts 2 and shows C as inactive. Activate C: 3.
3. Archive *Sales*, restore it, delete it.
4. As B: no menu row, no palette entry, and the address says that access is missing.
5. Switch Tasks off: the screen still works.

## PR 3a — Offers, through the API

1. As A `POST /tasks/:id/offers` with *Support*. As B `GET /tasks/offered`: the task is there.
2. As B accept: 200. Again: 200, and history has one entry. As C accept: 409 with B's name.
3. Offer another; try to delete *Support*: 409, and the answer names no task. Switch Tasks off: the deletion works. Tasks on:
   the task is unassigned and not offered; history names the group.

4. Offer that same task to *Sales* at once: 201, without `replacesOfferId`.
5. As an administrator outside a project ask `offer-reach` for it and for a made-up id: the same answer.

## PR 3b — Offers on the screens

1. As A create a task, *Offer to a group*, *Support*: "2 of 2 people will get this task". Save.
2. As B the bell names the number only. *My tasks* shows *Offered to my groups (1)*. *Decline*: it is gone; the task's screen
   still offers *Accept*.
3. As C *Decline* too. A is told once: declined by everyone. The task reads so.
4. A offers it again. B and C have it again. B accepts: it is among B's tasks; C no longer has it; A is told.
5. Open the task as B and as C in two windows, accept in both: the second says who took it. Repeat with C, who may edit,
   moving the card on the board to a closing status: the card goes back and the board says who took it.
6. Offer a task of a project that only B may see: "1 of 2". Of one that neither may see: refused with a reason.
7. Offer a draft: nobody has it. Publish: they do.
8. Settings: *Status on acceptance* = *In progress*. Accept: the status moves. Remove the move from the workflow: accepting
   still works.
9. As A without *Offer tasks to staff groups*: the choice is absent; *Withdraw* works.
10. Bell off: offers work.

## PR 3c — Marks and filters

1. List and board: *Offered to Support* in place of *Unassigned*; *Declined by everyone* where so.
2. Filter by offered, by group, by declined by everyone. Save a view, reload, open it.
3. *Unassigned* still finds offered tasks.

## PR 5b — The group's week

1. *Tasks* › *Calendar* › *Group* = *Support*: a row per member and *Offered, not accepted*.
2. Add a person from outside the group: one more row. Archive the group and reload: the screen says what was left out.

## PR 6 — Dependent fields (after Q1)

1. Fields: a single choice *Type* (*Visit*, *Call*), a text *Address* shown only for *Visit* and required.
2. Save a *Visit* without an address: refused at the field. Save a *Call*: no such field.
3. Fill an address, change the type to *Call* and back: the address is there.
