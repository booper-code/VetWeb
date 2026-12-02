# Final v1 handoff documentation design

## Intent

Prepare the existing, model-independent maintenance handbook for final v1
integration acceptance. Make it clear to a future maintainer which evidence is
still pending and where it belongs.

## Goals

- Keep the root README and handbook entry points concise and tool-neutral.
- Provide an unfilled, durable source-acceptance record for final integration.
- Distinguish a development freeze/source acceptance from production deployment
  approval.
- Clarify that `docs/CURRENT-HANDOFF.md` is historical; preserve its dated
  evidence.

## Non-goals and constraints

- Do not modify application code or alter product behavior.
- Do not invent a final SHA, report outstanding checks as passed, or declare
  development frozen.
- Do not deploy, access production, publish, or run builds/emulators.
- Keep the cutover runbook authoritative for deployment and live evidence; avoid
  copying its operational checklist.

## Approaches

1. Add one focused acceptance-record template and link to it from existing
   handbook and cutover entry points. This separates source acceptance from
   deployment and reuses the existing runbooks.
2. Expand the cutover sign-off table to hold all acceptance detail. Rejected
   because source/CI acceptance can precede deployment, and this would mix the
   two gates.

## Chosen design

Use the focused template, with all not-yet-evidenced fields explicitly pending.
Add only cross-links and short status clarifications to the existing entry
points. Update status and acceptance records after final integration; update
production and cutover state only when corresponding gates have evidence.
