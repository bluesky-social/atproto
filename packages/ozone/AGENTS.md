# Ozone moderation inbox

- Reject wildcard `queryLabels` requests before accessing the DB unless `OZONE_LABEL_QUERY_WILDCARDS_ENABLED` is enabled; exact queries remain available.
- Execute cancellable listing SQL with the HTTP signal and Kysely's `inflightQueryAbortStrategy: 'cancel query'`; a signal alone leaves PostgreSQL work running.
- Reporter statistics seek recent non-appeal reports by reporter/time and look up distinct linked action IDs by primary key; never join reports to subject event history.

- Read previews share `inboxViewerDid`; writes always use the authenticated DID.
- Notification preference writes atomically patch only provided categories. Unset category columns inherit the retained push column to preserve existing opt-outs without a backfill; preferences do not suppress in-app inbox activity.
- Produce moderation notifications from the common `ModerationService.logEvent` path so daemon actions are covered. Keep source snapshots in the source transaction, and isolate optional queries/inserts with `runNotificationWork` savepoints; a caught SQL error alone leaves PostgreSQL's transaction aborted.
- Batch report notifications and skip non-transition activities before querying. Viewer responses never expose moderator note text.
- Inbox appeal state and filters prioritize active reports; eligibility considers inbox appeal reports, including reopened and pre-cutoff history. Serialize inbox appeal submissions by subject; subject reviewState and appealed flags are not synchronized by report activities. Unread includes appeal report updates, independently of the requested sort field. Apply filters before pagination.
- Appeal outcomes come from the current close activity and its linked corrective event, never merely nonempty actionEventIds (which also contain the appealed action). No-action appeal closures record denied in activity metadata; unknown historical closures omit the outcome. Resolution notifications snapshot the outcome.
- Seek the latest appeal per requested subject with an indexed lateral LIMIT before joining its closure and resolution event; outcome work must be bounded by the page size, not appeal history.
- Seek full-history appealable account/record actions only after paging, using the existing subject/action indexes and literal partial-index predicates; keep hidden action dates out of the viewer response.
- Read `NEXT_PUBLIC_STRIKE_SUSPENSION_CONFIG` through configuration. The second and third sorted strike thresholds determine warning and atRisk; retain the full hours map, including Infinity.
- Use explicit predicates for partial indexes on heavy tables. Report pagination seeks report.reporterDid/time indexes, validates source ownership before LIMIT by lateral primary-key lookup, and materializes only the page before hydration. Reporter backfill/catch-up is a deployment prerequisite.
- OZONE_INBOX_START_AT bounds history by inclusive creation time before pagination/aggregation, including details and notification targets. Express the cutoff on the sort/seek index's own column (report updatedAt pages also bound `updatedAt`), join per-DID aggregates to statuses on indexed columns (`recordPath`), and bind the viewer DID as a constant in correlated `EXISTS` checks: PostgreSQL may hash such subplans and drop correlation. Keep live standing/enforcement and historical appeal eligibility authoritative; only display post-cutoff appeal history.
- Migrations that use report.reporterDid must run after _20261002T000000000Z. Pre-create large indexes concurrently in production and verify they are valid and ready before running transactional migrations.

## Delegated PDS access

- `moderator`/`modOrAdminToken` admit verifiers, but `ctx.pdsAuth` represents Ozone, not the caller. Enforce the caller's role before privileged PDS actions, or project account data to that role's permitted fields before returning it.

## Tests

- Create reports with `createReports` and other fixtures with `pooled` (`tests/_inbox.ts`), not a `network.processAll()` per item: each flush waits for a full firehose catch-up, while `ModerationService.logEvent` writes a report row in its event's transaction, so reports only need queue routing.
