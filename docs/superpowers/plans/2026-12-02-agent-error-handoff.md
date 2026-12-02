# Agent Runs Error Handoff Implementation Plan

> **For agentic workers:** Use subagent-driven development. Record test results and decisions in the existing progress ledger.

**Goal:** Let an admin use a selected error as context for a follow-up in the same Agent runs conversation.

**Architecture:** The activity view hands already-scrubbed error evidence to its existing composer locally. The composer makes a bounded, editable draft and uses its existing submit endpoint and revision workflow.

**Tech stack:** React, TypeScript, Playwright and Vitest.

**Spec:** User-approved scope in chat: a Send to conversation action on a recorded error that attaches the selected trace and lets an admin ask the agent to finish the work.

## Global Constraints

- Use the existing follow-up capability, admin view, send action and revision approvals. Never submit, apply, dispatch or publish on a click of the error action.
- Include only the selected error's recorded, scrubbed evidence and trustworthy stage metadata. Treat the message as quoted diagnostic data.
- Keep an existing custom draft and mode when adding evidence. On an empty draft provide a practical request to diagnose the error and propose what is needed to finish.
- Stay within the existing 2,000-character submission limit, signal any excerpt, and handle unavailable or withheld text without fabricating details. Do not transfer state between distinct attempts.

## Review Focus

- Capability off: no handoff action.
- Multiple errors: only the selected error goes into the draft for that click.
- Long or preexisting drafts: preserve user text and visibly tell the admin if the error was shortened or could not fit.
- Preparing a follow-up performs no POST; explicit submission uses the selected attempt and ordinary thread.

### Task 1: Attach recorded error evidence to the existing follow-up draft

**Files:** `src/admin/GenerationActivity.tsx`, `src/admin/AgentFollowUpThread.tsx`, and the existing browser suite or a focused admin formatter test if needed.

**Interface:** The activity error row invokes an optional callback with the selected typed stored error. The composer receives a selection that changes per click and turns it into a bounded draft; use local state and existing API contracts.

- [x] Add and run a failing browser regression: expand an error, choose “Send to conversation,” verify selected code/message in the editable composer, verify no follow-up POST, then send and verify the existing POST uses this attempt and trace.
- [x] Implement the minimal handoff and exercise the focus, capability and draft-preservation behavior. Check the bound using a focused assertion.
- [x] Run the browser regression and relevant existing follow-up tests. Record commands, counts, and scope limits in a report and commit task files.
