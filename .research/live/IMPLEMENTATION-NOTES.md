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

## Round 2

| Finding | Change and regression evidence |
| --- | --- |
| 1 | `swsd_ticket_stats` defaults to the strict 3.6.0 success shape, including all six integer totals, the four top-level breakdowns, the median, and the original scan keys. When evidence cannot support that shape, it returns an actionable error. `result_format: "coverage"` explicitly selects the richer schema. Nullable exact totals are confined to this opt-in format so that observed counts never substitute for unknown totals. The MCP replay checks the default success and budget error. The schema suite validates the saved 3.6.0 fixture and the coverage fixture. The widget test verifies that saved truncated counts render as observations with all four tables. |
| 2 | The active Windows catalog comes from the registry archive selected by the shipped runtime lockfile. Upcoming describes candidate behavior. The Windows suite installs the locked archive and checks exact descriptions, IDs, annotations, profiles, and badges. It checks IDs, annotations, profiles, and badges again against the packed candidate. Promote the catalog and published runtime pin together. |
| 3 | Headerless directory browse uses one upstream page size and applies stable caller offsets starting from page one. The continuation replay walks the seven-row roles collection across oversized pages and its short tail with every ID returned once. |
| 4 | Header-paginated category browse reads the requested upstream page directly. The 10,001-row replay returns page two in one request. The repeated 153-row capture still returns the local 100/53 slices. |
| 5 | The shared parser rejects a mismatched `x-current-page`, skipped continuations, contradictory bounds and invalid Link targets. Registered users and hardware replays fail closed. PageWalk tests retain the empty users sentinel, sequential boundary continuations, alias safety, and empty beyond-last behavior. |
| 6 | Headerless problem pages advertise the next candidate and an unknown count for filtered and unfiltered reads. An exact user lookup walks to verified exhaustion. The later-email replay checks both short pages and the empty terminal probe. |
| 7 | Personal scope carries both canonical IDs and verifies dual-ID assignees. The incident and task replays reject the contradictory embedded user after a successful lookup. Existing single-ID fixtures still pass. |
| 8 | An acknowledged group write reports its known ID and directs the caller to a verification GET if the read fails or contradicts the team identity. Fetch replays cover HTTP 201 followed by 429, 404, a missing detail ID, a wrong detail ID, and a user-backed group, with one POST in each case. |
| 9 | Problem, catalog, and solution search verify the description after ID-checked hydration. Each replay covers omitted and malformed text, readable empty or null text, and a positive HTML description match. |
| 10 | Both incident date streams reconcile qualifying IDs with the collected timestamps. A disagreement qualifies the affected stream and suppresses union-dependent exact totals. The two directional replays also check the independent created count. |
| 11 | Equally recent projections must agree on the input to each count. The two ordering replays qualify the Open and SLA totals and still return the verified union and created count. |
| 12 | Deadline readability and violation coverage are assessed independently. An overdue deadline or a readable violation establishes a positive breach. Replays cover malformed and omitted deadlines, a verified null deadline, and both positive paths. |
| 13 | An ambiguous repeated size-one custom-field probe is rechecked at size 100. Replays cover a single unpaged field, advancing pages, and contradictory totals. Page walks receive validated decimal wire IDs. |
| 14 | Lookup mappers validate wire identities before projection. Registered category and user replays cover decimal, exponential and hexadecimal strings, nonpositive values, and unsafe integers. |
| 15 | The shared incident widget displays a partial-results notice from `scan.incomplete` and clears it on a complete result. Registered Incident List, My Incidents, and My Queue replays and widget tests cover the terminal duplicate case. |
| 16 | The tools guide adds the 10,000-row and 101-request search limits and the exact assignment team name input for SLA review. The documentation contract test checks both entries. |
| 17 | The matching Unreleased sections document the stats opt-in, retained default fields, incomplete-result error, and other client-visible changes. The documentation contract test checks the migration language and byte equality. The changelog validator checks Keep a Changelog 1.1.0 structure. |
| L1 | A short first headerless directory page is complete. The roles replay returns the one name match in a single GET from the eight-row response. The shared rule also covers categories, sites, departments, and groups. Full or oversized repeated headerless pages are recognized by their ordered validated IDs. Priorities and states have no standalone lookup collections in this server. |
| L2 | Pagination recognizes a same-origin `/<resource>` and `/setup/<resource>` alias for the same top-level resource. The replays traverse 28 pages and 2,744 group rows on the original request path. A late exact team name resolves to the queue ID used by both stats streams. |
| L3 | Cross-ticket listing falls back from `/tasksv2.json` on HTTP 404 to `/tasks.json?assigned_to[]`. Successful fallback is cached in-process for the base URL and credential digest. The parent class maps to the existing `type` field, and `id` and a safe optional `href` are preserved. Legacy rows supply completion timestamps but can omit state labels. The tool uses verified completion and errors if an omitted state prevents checking a requested state filter. The 123-row two-page replay checks the query key, cache, scope and parent projection. A second replay checks fallback state and assignee integrity. |

The verification sources are the redacted live evidence supplied for this round, the published 3.6.0 archive verified through its shipped npm lockfile, and registered MCP fetch replays using generated identities.

### Round 2 verification

- Build, typecheck, lint, full tests, coverage, and Keep a Changelog validation passed. The full and coverage runs each passed 3,030 tests in 114 files, including the widgets. The changelog assets are byte-identical. The docs site built 12 pages with its existing i18n and 404 content warnings.
- The lockfile-installed 3.6.0 validator and the candidate's default response validator produced identical JSON Schemas. The saved 3.6.0 fixture passed both. The opt-in fixture passed the coverage validator.
- An isolated archive of `7bc5e11` failed 42 selected Round 2 behavioral assertions. For the older stats implementation, the replay used its existing coverage output without passing the new format option so the assertions reached aggregation. The original Windows catalog also failed the exact description comparison against the locked npm archive.
- The release safety suite passed 158 cases. Eight STDIO/HTTP protocol checks passed with 148 Operations tools and 10 widgets.
- The Windows suite verified the immutable published archive and a packed candidate. Install and repair, tools, profiles, launchers, WPF handlers, update, diagnostics, DPI layout and awareness, and STDIO passed. The optional foreground presentation check reported a warning on this desktop. The repository's companion runtime was reinstalled from the unchanged published recipe after validation.

## Round 3

| Finding | Change and regression evidence |
| --- | --- |
| 1 | Restored the published problem, catalog, solution, group, task, and shared scan shapes. Filtered lists describe candidate coverage in text. Solution pagination reports a verified match count when available. Group identity and task parent URLs have explicit opt-ins. The snapshot was captured over STDIO from the npm archive selected by the companion lock at `ed02589`. The discovery test compares all 148 default contracts, including the 63 tools with advertised output schemas. The MCP replays and shared tool fixtures validate serialized default successes against the published schemas with Ajv. |
| 2 | My Queue uses the shared published scan schema. The partial-page flag reaches the incident widget through MCP result metadata. Discovery-then-call duplicate-page replays validate the result and the UI notification. Host and widget tests verify that the notice appears and clears. |
| 3 | Incident list results project through the published summary schema. Queue and SLA still read the internal deadline. Discovery-then-call tests pass a populated `due_at` through both Incident List tools. |
| 4 | Direct reads and partial-start walks reject terminal row deficits using available counts, bounds, and effective capacity. Tests cover page 1 and page 2 deficits for hardware, categories, users, and problems, retained headers during a partial-start walk, short middle pages, and empty beyond-last pages. |
| 5 | An oversized category body requires evidence of valid upstream paging or a verified complete collection before slicing. The repeated 153-row replay yields 100, 53, and zero rows with and without a count. The header-paginated browse control still uses one request. |
| 6 | A directory repeat or early terminal page is reconciled with the prefetched page before the tool reports an exact total. Tests reject different later IDs and a different later count even when the repeated IDs agree. The short unpaged role search still takes one request. |
| 7 | Requester lookup walks short pages to verified exhaustion. Both requester and creator filter tests resolve the later exact email, visit the empty terminal page, and pass the verified requester ID in the incident query. |
| 8 | Short headerless incident, user, queue, SLA, and native task pages retain a candidate continuation and unknown total. Single-page tests follow the continuation and the SLA walk verifies its empty tail before reporting an exact total. |
| 9 | Negative text decisions require readable title and description. Problem, catalog, and solution replays hydrate the missing title by ID and reject a detail that still cannot settle the predicate. The complementary missing-description and positive-match tests still pass. |
| 10 | Custom-field scanning carries both probe pages' count, bounds, continuation, and IDs into the restarted walk. The second-page count conflict fails while the single ignored-page field remains supported. |
| 11 | Legacy tasks evaluate Completed from verified completion evidence. Null completion timestamps exclude pending tasks even without state labels. Replays cover both row orders, contradictory completion evidence, and an explicit error for an unverifiable Assigned predicate. |
| L4 | The shared paginator accepts the zero-page last link on an empty collection. Direct pagination tests also reject the zero sentinel with a positive count or nonempty body. Registered tools replay the same wire shape across incident, record, directory, task, solution, and field lists. |
| L5 | A complete scan keeps the 3.6.0 result when metric inputs are sparse. Recorded evidence drives the counts and the text identifies lower bounds for open, unassigned, and breached tickets. A missing verified duration uses the existing nullable median. Incomplete populations and contradictory required metrics still return an actionable error. The eight-page 191/527 replay checks both formats. A separate replay covers absent state and assignee values, and numeric and named team replays both return zero. |

The read-only tenant checks stopped at HTTP 401 with the configured credential. Captured-wire replay supplies the verification for the default window and both empty-team scopes.

### Round 3 verification

- Build, typecheck, lint, and the coverage run passed. All 3,089 tests across 115 files passed, including widgets. Coverage was 92.14% statements, 88.17% branches, 96.05% functions, and 94.37% lines. In an isolated archive of `e129b4e`, 60 selected regression cases failed and three controls passed.
- All 158 release-safety tests and eight protocol checks passed. The docs build generated 12 pages and passed its three tests. The changelog passed Keep a Changelog 1.1.0 validation, and the root and bundled changelog blobs match. The companion's theme and bundled release-note checks passed.
- The standalone test run also passed all 3,089 tests. The packed Windows candidate passed catalog validation against the published pin and the candidate, install and repair, profiles, launchers, WPF controls, update, diagnostics, DPI, and STDIO. The optional foreground presentation probe warned on this desktop. DPI layout and awareness passed.

## Round 4

| Findings | Changes and regression evidence |
| --- | --- |
| 1–2 | Count-only directory browse reconstructs local offsets after an empty upstream tail. Replays cover 100/53/0 for both an empty tail and repeated categories, and preserve the one-request browse with explicit page bounds. Pages with unknown earlier row counts keep a candidate continuation until the count is reconciled or terminal evidence arrives. The Problems replay follows every continuation through the empty probe and returns all four IDs. |
| 3–4 | The shared page walk probes past short wire pages. Registered tools find an incident number on a later page, reject an ambiguous solution number, preserve the native query, and report a lookup budget error when uniqueness remains undecidable. Headerless calendar, attachment, and dry-run warranty replays verify later records. Hardware and parent task lists keep their continuations. Short unpaged roles still use one GET. Other directory readers check a short page before reporting a total and recognize consistent page-ignoring responses. |
| 5–6 | Direct reads and walks reconcile counts with promised nonempty pages and remaining capacity. Tests reject an impossible next link, an empty advertised hardware page, and a later link contradicting a retained count. Empty and beyond-last controls pass. The shared mapped-list helper validates every wire identity, including audit UUIDs, for generic records, parent tasks and comments, time tracks, and audits. Replays cover missing, malformed, and duplicate identities. |
| 7–9 | Ticket stats reconciles readable fields across equally recent projections. Both stream orders retain the recorded resolution, its 24-hour duration, and the verified null assignee. Malformed optional violations leave overdue deadline evidence usable in both output formats. The published default result carries metric qualifications in MCP metadata. A widget test renders the registered result and the saved 3.6.0 fixture. |
| 10–12 | Both named-team prompts request group identity output. The tools guide distinguishes incomplete or contradictory scans from sparse optional fields on a verified ticket population. The Problems replay preserves the 150-row count, total pages, Link headers, and the captured 12/3 split, alongside the zero-match-first-page control. |

The consumer audit covered incident lists, queues, SLA risk, both stats streams, directory browse and identity resolution, custom fields, number lookups, filtered record search, generic record reads, cross-ticket and parent tasks, comments, attachments, audits, time tracks, warranties, calendar, and safe-delete previews. Existing setup aliases, zero-page sentinels, repeated directories, and recorded tenant responses were checked by local replay. Round 4 made no live-tenant calls.

### Round 4 verification

- Build, typecheck, lint, and all 3,120 tests in 115 files passed. `publishedOutputs.test.ts` compared the default output contracts with the published 3.6.0 snapshot. Registered default results were also validated against the published schemas in the wire replays.
- All 158 release-safety tests, all eight HTTP and STDIO compatibility checks, and the docs build with three prebuild tests passed. The tools guide is add-only relative to the released baseline. Both changelogs are byte-identical and pass Keep a Changelog 1.1.0 validation.
- The packed Windows companion suite passed the pinned and candidate catalogs, install and repair, profiles and launchers, WPF controls, update, diagnostics, DPI layout and awareness, and STDIO. The optional foreground presentation probe warned on this desktop. The original runtime recipe was restored and its pinned runtime reinstalled.

## Round 5

| Review finding | Change and regression evidence |
| --- | --- |
| 1 | Count-only directories use consistent caller offsets across nonempty and empty tails. The five directory readers return all seven IDs exactly once at a caller size of two. Explicit page bounds retain the one-GET browse path, and later responses that omit those bounds reuse the first page's upstream boundaries. A later count-only zero is reconciled with the first page. |
| 2–3 | Repeats cannot establish directory completeness when the second response confirms an advancing position. Group search and named stats scope reject the overlap. Direct pagination and the shared walk enforce the minimum occupancy of earlier explicitly numbered pages. Empty pages past the collection and advancing short pages still pass. |
| 4, 6 | Stats reconciles overdue deadlines and recorded violations independently before assigning breach status. Both projection orders return an unknown exact breach count if the deadline conflict is material. An independent violation verifies a breach. Creation times from both streams remain available for the median even when the newest row omits the field. Unresolved creation-time disagreement excludes the duration and triggers the default conflict error. |
| 5 | Problem, catalog, and solution searches evaluate the two description fields from the same projection after ID-checked hydration. Replays match a fresh HTML body and verify empty and null bodies as empty. |
| 7–8 | Incident summaries and details validate the primary wire ID before projection. Unscoped incident and SLA reads reject exponential IDs as incomplete and accept decimal strings. Group detail validates distinct membership IDs and preserves the separate user IDs. Group browse omits the optional count when memberships are unreadable. |
| 9 | All 148 tool inputs are compared against STDIO discovery from the built `v3.6.0` tag. On 2026-12-08 the input snapshot from tag commit `dbc62a53` exactly matched discovery from the installed npm release. The test allows the existing optional inputs and stats defaults and still verifies every published default output. Registered-tool replays distinguish unrelated extensions from unsupported or misspelled scope filters. |
| 10 | The acknowledged-write hint gives the full identity-format read call and the team discriminator to verify. The replay follows the exact call and verifies the canonical group ID with one additional GET. |

The shared pagination audit covered directory browse and search, custom fields, incident and requester lookups, SLA risk, queues, both stats streams, local record filters, tasks, calendar, comments, audits, attachments, time tracks, warranties, and safe-delete previews. The captured setup aliases, zero-page sentinel, repeated 153-row categories, eight headerless roles, 2,744-group search, and 150-problem 12/3 split remain local regression controls. Round 5 used the supplied wire captures and made no live-tenant calls.

### Round 5 verification

- The selected regression set run on `5c2cd78` yielded 34 failures and five passing controls, including the published input comparison and the registered reproductions.
- Build, typecheck, lint, and all 3,158 tests across 115 files passed. Candidate STDIO discovery confirmed all 147 published open input schemas remain open. Eight transport checks and 158 release-safety tests passed.
- The coverage run also passed all 3,158 tests with 92.11% statements, 88.56% branches, 96.12% functions, and 94.42% lines.
- The changelog follows Keep a Changelog 1.1.0 and its bundled companion copy is byte-identical. The add-only docs built 12 pages and passed the three prebuild checks. Astro reported its existing warnings for the i18n collection and 404 entry.
- The isolated Windows candidate passed pinned and packed catalog checks, install and repair, profile and launcher checks, companion controls, update, diagnostics, native DPI layout and awareness, and all STDIO profiles. The optional foreground presentation probe warned. The runtime recipe and companion script matched the workspace files byte for byte after restoration.

## Round 6 (final)

| Review finding | Change and regression evidence |
| --- | --- |
| 1 | Directory continuations use caller row offsets. A direct positioned read can skip earlier pages only when the advertised size, row count and remaining capacity establish the offset. Registered MCP replays follow the full 2/2/2/1 sequence with both consistent and mixed headers. A verified short tail still takes one GET. |
| 2 | Group search and named-team resolution reject unexplained repeated pages. Tests cover both a missing late match and an ambiguous early match, with zero incident GETs while the group scope is uncertain. An advancing third page can establish a matching team or disprove uniqueness. The captured repeats for categories and short unpaged roles remain valid. |
| 3 | The shared input validator recognizes assignment aliases and their existing typo forms, including on tools where the filter is unsupported. Registered replays reject the reported inputs before any GET and preserve the unrelated extension control. |
| 4 | The shared Link reader recognizes relations in any parameter order and handles quoted separators and escapes. Both orders of a contradictory next link fail through the registered Problems tool. RFC 8288 section 3 defines the parameter and relation syntax. |
| 5 | Local text searches consider both plain-text and visible HTML descriptions. Replays cover empty and nonmatching plain text, visible HTML matches, hidden HTML, and genuinely empty descriptions across Problems, Catalog Items, Solutions and scoped Incidents. |
| 6 | SLA Risk, Queue and Ticket Stats share the deadline and violation evidence rules. Unreadable risk rows qualify the scan and matched total. Named violations, independently overdue deadlines and a verified empty deadline retain their expected results. |
| 7 | Ticket Stats tracks unreadable or conflicting assignee identity separately from unassigned status. Both stream orders preserve the verified population and unassigned counts. Result text and metadata qualify lower-bound assignee counts, and the widget renders the qualification. |
| 8 | Record projections apply the number resolver's decimal wire validator to display numbers. The registered list-to-get replay preserves the malformed row's internal ID and resolves the valid decimal string to its own record. Problem, Solution and generic change projections use the same validator. |

The consumer audit covered mapped lists, scoped incidents and users, both stats
streams, queues and SLA risk, group, requester and personal-group lookups,
number resolution, custom fields, record search, comments, attachments, audits,
time tracks, task variants, warranties, calendar and safe-delete previews.
Local controls preserve SWSD's setup links, empty page-zero sentinels, short
headerless roles, repeating 153-row categories, the 28-page groups capture, and
the 150-row Problems capture and its 12/3 filtered split. No live-tenant calls
were made.

### Round 6 verification

- Build, typecheck, lint and all 3,195 tests across 115 files passed. The published 3.6.0 schema comparison passed for all 148 tools. Registered tool replays also validate default payloads against the published schemas.
- The 158 release-safety tests and eight transport checks passed. The add-only docs built 12 pages and passed three prebuild tests. The changelog passed Keep a Changelog 1.1.0 validation, and the root and bundled copies are byte-identical.
- The Windows companion checks passed on the pinned and packed runtimes, including the catalogs, install and repair, WPF controls, update, diagnostics, DPI layout and awareness, and all STDIO profiles. The optional foreground presentation probe warned. The runtime recipe and companion script were restored byte for byte, and the pinned runtime was reinstalled.

## Round 7 (final)

| Finding | Change and regression evidence |
| --- | --- |
| 1 | Directory browse uses the documented fixed page size when count, page count, body length and explicit position agree. The registered replays use one GET each for group pages 100, 101 and 110 with the 2,744 total, including setup links without a current-page header. Page two of the 10,001 distinct categories retains its total in one GET. Short middle pages and irregular tails still reconcile caller offsets. |
| 2 | The shared validator reserves `assignee_id` including normalized bracket forms and identifies `assignee_email` on tools that accept it. Registration tests cover each guard consumer and assert zero GETs. The unrelated `client_reference` extension still passes. |
| 3 | Scoped incident text and exact update cutoffs verify missing evidence with one long-layout detail GET by internal ID. List Incidents, List My Incidents, My Queue and SLA Risk tests cover matching, nonmatching, unavailable, wrong-ID and still-sparse detail. Undecidable matches retain the partial-result signal and an unknown matched total. |
| 4 | SLA evidence accepts a valid violation ID or documented `sla_type`. Named, ID-only and type-only records count as breaches in Queue, SLA Risk and both Ticket Stats formats. SLA Risk and Get Incident project the documented type into `violation_type`. An empty object remains indeterminate. The violation fields come from `getIncidents` in the pinned `.research/360/swsd-openapi.json`. |
| 5 | Ticket Stats distinguishes explicit empty categories from omitted projections. The default and coverage formats qualify conflicting categories under Unknown without changing the verified ticket total. Coverage records one conflicting projection. Replays exercise both stream orders with null, empty string, blank category name and omission. |
| 6 | The shared description reader excludes descendants of effective inline `display: none` declarations. Registered tests cover visible and hidden HTML in Incidents, Problems, Catalog Items and Solutions, including mixed case, spacing, `!important`, comments and overridden declarations. |
| 7 | The Windows guide qualifies the candidate catalog command before its first use and directs maintainers to the no-argument command while the published runtime remains pinned. The guide change is add-only and the catalog verification covers pinned and candidate metadata. |

The local workflow suite replays the supplied B1–B6 and L1–L5 wire evidence
with redacted fixtures. No live-tenant calls were made.

### Round 7 verification

- Build, typecheck, lint and all 3,263 tests across 115 files passed, including
  widgets and the published 3.6.0 input and default output contract checks.
- All 158 release-safety tests and eight STDIO and HTTP protocol checks passed.
  The docs build passed its three prebuild tests and generated 12 pages.
  Both changelog copies are byte-identical and pass Keep a Changelog 1.1.0
  validation.
- The Windows companion suite passed pinned and candidate catalog checks,
  isolated install and repair, update, diagnostics, WPF, DPI presentation and
  STDIO profiles. It restored the recipe byte for byte. The published runtime
  was reinstalled and passed its catalog and six STDIO profile checks.
- In a scratch directory, the no-argument catalog command reproduced the
  active catalog byte for byte. The command with `dist` produced seven
  candidate description changes. The tracked catalog and version files were
  unchanged.

## Round 8 (live writes)

| Finding | Change and regression evidence |
| --- | --- |
| W1 | A shared mutation response reader accepts bare records and named envelopes. JSON `"ok"`, an empty body and HTTP 204 are acknowledgments. Known IDs support detail or collection read-back. Acknowledgments without a verified record tell callers to check SWSD before repeating the write. Registered replays cover task detail and list fallback, unavailable read-back, sibling updates, assignments, state changes, custom fields and creates. |
| W2 | Task projections use the boolean completion flag, then the state, then `completed_at`. List callers can opt into `include_completed_at` because the published default item schemas are closed. Inline incident tasks expose derived completion. Completion writes send `is_complete` and verify stored completion. Replays cover completion and reopening, a silent no-op, reader precedence and the published default list. The widget suite covers the existing incident views, which have no task completion reader. |
| W3 | Time-track updates read the stored item after PUT and verify the requested name and minutes. The existing `minutes_parsed` field and the additive `minutes` field expose the stored value. Replays cover HTTP 204 and bare detail across incidents, problems, changes and releases, plus a documented envelope with a nonmatching result. |
| W4 | Incident task lists bypass header-based pagination and use body length, with the usual page-limit signal. Task deletion verifies the item by its nested detail endpoint. Replays cover nonempty `0/0` pages, a full page followed by a short page, an empty page, the page limit, the single-task preview/confirm path and the preserved time-track contradiction guard. |
| W5 | Task creation and update send `due_at` unchanged and read the task back. Replays cover the captured twelve-hour shift, date-only noon and equivalent instants in different offsets. The result displays the stored value and recommends a date-only input when timing differs. |
| W6 | Attachment preview and confirmation verify membership through the parent’s long detail response. Incident preview reports the attachment count and retention behavior. An opted-in confirmation deletes attachments first and returns their individual results. A child deletion failure retains the incident. Replays cover unsafe confirmations, write modes, the always-204 standalone GET, and bulk deletion order and partial failure. The Windows catalog checks both the pinned 148-tool runtime and the 149-tool candidate. |

The wire inputs came from `.research/live/LIVE-WRITE-EVIDENCE.md`. Registered tests replay sanitized payloads locally. The published 3.6.0 input and output snapshots are unchanged. No live-tenant calls were made.

### Round 8 verification

- Build, typecheck, lint and all 3,304 tests across 115 files passed, including widgets and the unchanged published 3.6.0 schema snapshots. The full run used the restored published runtime recipe.
- Eight STDIO and HTTP protocol checks passed. A separate offline STDIO call validated the default incident task output against the published schema and exercised opt-in completion timestamps and disabled attachment deletion.
- The docs build generated 12 pages and passed its three prebuild checks. The two changelog copies are byte-identical and pass Keep a Changelog 1.1.0 validation.
- The packed candidate passed the Windows companion suite. Its Operations and Full launchers exposed 149 tools. The restored published runtime passed catalog regeneration and six STDIO profile checks with 148 Operations tools. DPI layout and awareness passed. The optional foreground-window presentation probe warned.

## Round 9 (final review fixes)

| REVIEW-ASTRA-7 | Change and regression evidence |
| --- | --- |
| 1 | Incident deletion previews sorted `attachment_ids`. Confirmation requires the exact set in `confirm_attachment_ids` and checks fresh long detail before any DELETE. The registered replays replace a file with another at the same count, add and remove files, omit confirmation IDs and pass duplicate IDs. They assert a fresh preview and zero DELETEs. The W6 success case confirms in reverse ID order and still deletes children before the parent. |
| 2 | The shared DELETE receipt check verifies reported identities, including decimal-string IDs. A contradictory attachment receipt stops bulk deletion. Empty or different incident `deleted_ids` fail verification. The R9 replays cover individual and bulk child mismatches, both incident mismatches and matching decimal-string receipts. |
| 3 | Task, Incident, Problem, Change, Release and Comment editors compare each requested field with an identity-checked response or read-back. The replays send `"ok"` and keep the old name, comment body or task completion. An omitted field or unreadable result yields an acknowledged, unverified outcome with a check-before-repeating warning. Shifted due dates retain the W5 stored-value warning. |
| 4 | Task completion and time updates can verify matching mutation records and fall back from detail to a bounded parent collection. The R9 replays apply a task PUT or HTTP 204 time PUT before returning HTTP 503 on read-back, and verify the documented matching time PUT envelope without a detail GET. W2 and W3 exercise readable mismatches. |
| 5 | Incident task pagination honors coherent bounds and the effective page size. Body paging applies to the captured nonempty zero-count/zero-pages response and its empty terminal sentinel. The R9 replay keeps total three across two pages at an effective size of two, and a mixed zero-count/positive-pages response still errors. W4 covers the zero-header control. |
| 6 | Directory pagination proves the row offset from page capacity. With slack, it uses one bounded tail read and reuses the tail in the fallback scan. The R9 replay follows every continuation across `[1], [2,3], [4,5], [6,7]` and checks that all seven IDs appear exactly once. The 2,744-group search still visits each of its 28 upstream pages once. The deep 2,744-group and 10,001-category browse replays check the bounded probe and direct terminal-page read. |
| 7 | Incident list, My Queue and SLA Risk consume the reconciled detail, re-evaluate active predicates and scope, and build summaries and risks from it. The replays replace matching text, replace an empty SLA list with an identifiable violation, and move the ticket out of the requested group. |
| 8 | Unassigned, subcategory, origin and custom-field filters distinguish omitted evidence from a readable nonmatch. The replays verify each omitted field with one parent GET and test explicit nonmatches, empty values and failed verification. |
| 9 | Incident task deletion verifies membership via detail or the bounded collection when detail is unsupported. The replays exercise preview and confirmation, an exhausted collection and a scan ending at its bound. The latter two send zero DELETEs. |
| 10 | Task completion checks a valid timestamp or explicit null after the flag and legacy state. Legacy state comparison trims and folds case. The R9 replay covers an empty timestamp, a padded lowercase state, the ordinary list and the completion write. W2 covers offsets, reopen and competing field precedence. |
| 11 | Task creation verifies requested due dates across incidents, problems, changes and releases. The sibling replays cover the captured shift, equivalent instants, date-only input and unavailable verification. The acknowledged result includes the known task and parent IDs if the stored date cannot be verified. |
| 12 | Warranty update verifies the requested child ID and fields through the parent after a response for another warranty. The replays provide the matching target, an unchanged target and an unavailable collection. |
| 13 | Stats reconciles category identity and label independently. Unreadable labels are counted under Unknown and qualified in metric metadata. The replays check known IDs with missing or blank labels, missing fields and explicit null in both the default and coverage results. The total remains verified. |
| 14 | The shared time-track mapper accepts published per-item envelopes and bare rows. The replays exercise both list and read-back shapes and retain the contradictory-pagination guard. |
| 15 | README, Quickstart and Windows setup use the pinned runtime profile counts. The documentation test compares them with the shipped catalog and checks the candidate Operations and Full count. The native launcher checks verify both runtimes. |
| 16 | Both changelogs put `include_completed_at` under Added and pagination under Fixed. The documentation test verifies classification and byte parity. |

### Directory request budget

A full middle page with a stated capacity, total and last page does not establish its row offset when the collection has spare capacity. For example, the same middle-page response and headers can accompany a full preceding page and a short tail, or a short preceding page and a full tail. An independently requested middle page in this case requires the additional tail GET. The 2,744-group and 10,001-category middle-page browse fixtures have this ambiguity. Direct pages with no ambiguity still use one GET. Slicing the irregular collection takes precedence over the requested one-GET budget for ambiguous middle pages.

### Sources and replay provenance

The sanitized W1–W6 fixtures in `tests/unit/tools/incidentWorkflow360.test.ts` are derived from the captured write responses. The pinned SolarWinds OpenAPI in `.research/360/swsd-openapi.json` documents the incident `deleted_ids` receipt, nested time-track PUT and the per-item collection envelope. The R9 replays exercise registered MCP tools and the real HTTP client with local fixture responses. The published input and output snapshots remain unchanged. No live-tenant calls were made.

### Round 9 verification

- The new R9 selection failed 54 cases against `4013e52` in a detached worktree, with at least one failure for each finding. Three controls passed on the baseline. The focused candidate selection of R9, W1–W6, and existing controls passed all 106 cases.
- Build, typecheck, lint, and the full suite passed. The suite ran 3,361 tests across 115 files, including widgets and the published 3.6.0 input and default output contracts. All 158 release-safety tests and eight transport smoke checks passed.
- The docs build passed three prebuild tests and generated 12 pages. The changelog format check passed and the two copies have identical SHA-256 hashes.
- The packed Windows candidate and offline companion checks passed. The launcher exposed 149 tools in Operations and Full. DPI awareness and layout passed, and the optional foreground presentation probe issued a warning. The published recipe was restored byte for byte and the pinned launcher exposed 148 tools in Operations and Full.
