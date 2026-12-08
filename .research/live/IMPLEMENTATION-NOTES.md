# Live tenant compatibility implementation

## B1 and related user reads

- The paginator accepts same-origin links between `/users` and `/setup/users` after stripping JSON or XML suffixes. It uses the link's sequential page number and keeps the requested path and filters. A zero previous link is valid only on a consistent empty first page. Cross-origin links, unrelated paths, skipped pages and conflicting counts still fail validation.
- Exact assignee lookup distinguishes inconsistent evidence from its request limit. User browse, native text search, exact email and assignable-only search share the same validation. Requester and creator lookups still use the requester collection. Recipient edits still use the incident recipient snapshot. No other collection alias was established.

## B2 and related group reads and writes

- Group reads use a common projection for bare rows and named envelopes. It reads the canonical group ID from a personal row's `group_id` and exposes the separately supplied user ID as `user_id`. The resolver verifies the membership ID and email and checks the embedded user ID when present. It also accepts the legacy personal row keyed by group ID and rejects conflicting or ambiguous memberships.
- Group details and lists expose `is_user` when supplied. Member counts require readable membership data. Group updates verify the team by ID before PUT. Group deletes verify it again at preview and confirmation. Create and update verify the returned team identity, with a detail GET if the response supplies an ID but omits group type. Dry-run update previews still make zero writes and require no live preflight. Membership operations retain their explicit user, group and membership IDs.
- User and group detail GETs use explicit detail mode. Collection defaults and nested list paging remain intact. A solution detail hydration test also verifies that detail mode keeps an explicit `layout`.

## B3 and B4 and related directories

- Category browse and search begin at upstream page 1. Two headerless pages with the same ordered, validated IDs establish the observed full-collection behavior. The tool filters and slices that collection locally with a shared match count and page continuation. Top-level subcategories are counted once and children remain metadata.
- Groups, roles, sites and departments share the directory reader. Sites and departments retain the verified native name filter. Group and role substring search evaluates names locally. Unverified collections require forward progress or valid terminal evidence. A stuck one-page response from another endpoint needs additional evidence before it can be treated as a full collection.
- Directory searches enforce 10,000 distinct rows and 101 logical requests. Candidate rows, total matches and returned slice are independently accounted for. Limit and consistency errors are explicit. Users keep native query and page-local predicates. The group name resolver uses the same complete scan and accepts only a unique exact team name.
- Custom field reads compare headerless size-one probe pages before deciding whether to restart. Paged results reconcile the observed probe IDs at size 100, with the existing 2,000-field budget and room for a terminal probe. Priorities and states have no standalone directory tools.

## B5 and related list filters

- Problems apply inclusive and exclusive state filters locally, folding whitespace, underscores and case while preserving original state labels. Priority, identity and text filters also run locally. Detail hydration verifies the ID when a row omits filter fields. Pages can have zero matches and a continuation. Upstream totals count candidates and exact matching totals require verified exhaustion from page 1.
- Catalog item and solution filters apply on candidate pages with the same scoped counts. Description matching uses full visible text. Solution category and catalog status or scope fields are hydrated when needed. No live catalog or solution failure was assumed. The incident and solution display-number paths retain the native query backed by the recorded positive controls. Problem display-number lookup scans the unfiltered problem collection within explicit bounds.
- Cross-record tasks preserve the live-positive `state[]=Assigned` request and validate every returned assignee. Other task state labels are evaluated locally. Parent-scoped task lists still use collection pagination. Calendar filtering remains local. Hardware retains the verified native prefix search. Unsupported filters on change, release, purchase order and asset lists now fail validation.

## B6 and related summaries

- Ticket stats accepts a team name or queue ID. Named scope resolves before incident reads, both date queries send the validated queue ID, and contradictory returned scope fails. Unknown scope keys fail at MCP input validation.
- The default is 100 rows and 10 shared pages. Each date query reports its own candidate count, rows, pages, completeness and stop reason. Counts are deduplicated by ID using the newest valid update. Exact totals require verified coverage and local half-open timestamp reconciliation. The created stream can establish its exact count independently. Resolution and SLA statistics expose missing inputs, and unreadable state or assignment data leaves the corresponding exact total unknown.
- The ticket stats widget renders unknown totals explicitly, labels observed counts and calculates shares from observed matches. The Windows tool catalog matches the source registration, and the companion's bundled changelog populates Upcoming. Copilot Swagger regeneration produces identical tracked content.
- Queue, incident, user and task scans expose pagination integrity failures. SLA counts identify displayed rows and its widget shows the page limit. Morning triage and SLA review resolve a named scope using the directory when available, or stats scope in profiles that have stats without the directory. They qualify counts with scan coverage.

## Regression coverage

- The MCP and fetch harness replays the same users alias, zero-page sentinel, mixed group identities, repeated 153-row category collection, 2,744-group directory, problem state false zeroes and 191/527 incident streams using synthetic identities. It checks exact and capped scans, malformed and contradictory evidence, live-positive task wire syntax, safe write previews and stats group validation.
- Pagination unit tests cover alias safety and malformed links. Tool and widget tests cover scoped counts, resolution coverage, missing assignment data, unknown totals, observed denominators, and the SLA page-limit label. Seventeen selected new cases failed on the original branch head.

## Verification

- `npm run build`, `npm run typecheck`, `npm run lint`, `npm test` and `npm run test:coverage` passed. Both test runs passed 2,973 tests across 114 files, including widgets. Coverage was 91.70% statements, 87.36% branches, 96.05% functions, and 93.99% lines.
- The release safety suite passed 158 tests. Changelog validation and byte equality with the bundled companion changelog passed. The docs site built all 12 pages. Astro reported warnings about its i18n and 404 content entries.
- The built server passed all eight STDIO/HTTP compatibility checks with 148 tools and 10 widgets. Windows catalog validation and the isolated packed-runtime companion suite passed. Native DPI layout and awareness passed. The Windows suite reported a foreground presentation warning for its optional window check, and the WPF validation and launch checks continued successfully. The Windows harness restored the published runtime recipe before the final unit and coverage runs.
- Verification used sanitized wire replays and isolated local fixtures. Direct checks against a live tenant and broader detection of unpaginated endpoints remain outside this implementation's evidence.
