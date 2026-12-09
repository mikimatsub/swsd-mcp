---
title: Tools reference
description: All 149 MCP tools swsd-mcp registers, organized by category with per-profile availability.
---

swsd-mcp registers **149 tools** across 15 categories. Each tool's input schema and full description are discovered by your MCP client at runtime; calls return structured results. Ask your agent _"what swsd tools are available?"_ for the live list.

`operations` exposes every tool in these tables. With [`custom`](/configuration/#custom-profiles), availability follows the explicit CSV/file selection; prompts and widgets also require all tools they use. The catalog form requires the service-request write tool as well as the catalog lookup.

This page is the at-a-glance summary: what each tool does and which [profile](/configuration/#profiles) includes it.

## MCP Apps UI bundles

Ten interactive UI bundles ship with read tools using the [MCP Apps extension](https://modelcontextprotocol.io/extensions/apps/overview) (SEP-1865). Hosts that support MCP Apps render rich UI alongside the structured response, including single-record detail views, filterable and sortable tables, comment threads, audit timelines, searchable explorers, submit-ready forms, SLA risk dashboards, and change/release calendars. This UI appears instead of, or in addition to, plain text. Hosts without MCP Apps support are unaffected: the same tools continue to return their normal text and structured output, and the `_meta.ui.resourceUri` advertisement is silently ignored.

| Tool | Widget | UI |
|---|---|---|
| `swsd_get_incident` | `incident-detail` | Single-record detail view (description, due date, SLA-violation count, resolution) |
| `swsd_get_solution` | `solution-detail` | Single-record detail view with sanitized HTML body |
| `swsd_list_incidents`, `swsd_list_my_incidents`, `swsd_my_queue` | `incident-list` | Filterable, sortable table with overflow scroll |
| `swsd_sla_risk` | `sla-risk` | Risk-count chips + color-coded table with due countdowns |
| `swsd_ticket_stats` | `ticket-stats` | Summary tiles, median resolution time, and breakdowns |
| `swsd_change_calendar` | `change-calendar` | Changes/releases grouped by viewer-local day, with conflict badges |
| `swsd_list_incident_comments` | `comment-thread` | Vertical conversation with author chips, timestamps, private badges, sanitized HTML bodies |
| `swsd_get_record_audits` | `audit-timeline` | Vertical timeline grouped by day with action chips and field-level diffs |
| `swsd_get_catalog_item` | `catalog-item-form` | Renders catalog variables as a form; submits via `swsd_create_service_request` (calls back into the server through `app.callServerTool`) |
| `swsd_describe_custom_fields` | `custom-fields` | Searchable explorer with scope/module filters |

HTML content (solution bodies, incident descriptions, comment bodies, catalog helptext) is sanitized client-side via DOMPurify before insertion. Widget scripts and styles are bundled into the HTML; the host controls network access. Tools with a UI bundle are marked **UI** in the Type column below.

## Record references

Incident, solution, and problem reference tools accept **either** the internal id (≥7 digits) **or** the human-facing number (≤6 digits). Smaller values trigger one list lookup with an exact number match in the returned page; other tools require internal ids. Examples:

- `swsd_get_incident`, `swsd_update_incident`, `swsd_assign_incident`, `swsd_update_incident_state`, `swsd_link_solution_to_incident`
- `swsd_list_incident_comments`, `swsd_add_incident_comment`, `swsd_update_comment`
- `swsd_get_solution`, `swsd_update_solution`, `swsd_delete_solution`
- `swsd_get_problem`, `swsd_update_problem`, `swsd_delete_problem`
- `swsd_get_record_audits` (when `object_type` is `incidents` or `solutions`; other types remain id-only)

Use the reference accepted by each tool's input schema; an asset, directory, catalog, change, or release id is not interchangeable with a displayed number.

## Legend

| Symbol | Meaning |
|---|---|
| ✓ | Tool is registered in this profile |
| W | Write tool: modifies SWSD state. Does not retry on transient failure (avoids duplicate writes). Honors `SWSD_WRITE_MODE`. |
| R | Read tool: safe to retry; auto-retries up to `SWSD_RETRY_MAX_ATTEMPTS` additional times on 429, 5xx, and network/timeout errors. |
| UI | Ships an [MCP Apps](#mcp-apps-ui-bundles) UI bundle (SEP-1865). Capable hosts render a rich interactive view; text-only clients are unaffected. |

---

## Utility (3)

| Tool | Type | triage | agent | knowledge | operations |
|---|---|---|---|---|---|
| `swsd_get_server_info` | R | ✓ | ✓ | ✓ | ✓ |
| `swsd_health_check` | R | ✓ | ✓ | ✓ | ✓ |
| `swsd_get_me` | R | ✓ | ✓ | ✓ | ✓ |

`swsd_get_server_info` returns the name/version, profile, base URL host, API version, and list of enabled tools, making it useful for verifying server configuration from inside the MCP client. It also includes documented SWSD upstream rate limits (`upstream_rate_limit`: 1000 calls/min on Advanced, 1500 on Premier; signal: `429 + Retry-After` only, because SWSD does not return `X-RateLimit-*` headers) so the model can reference these without guessing.

`swsd_health_check` performs a live API call to SWSD (a read against `/incidents.json` with `per_page: 1`) and returns connectivity + auth status. Use this as the first call to confirm your token works.

`swsd_get_me` returns the SWSD user record for the token's owner: `id`, `email`, `name`, `title`, `role`, `department`, `site`, `group_ids`, and assignment status. Combines three identity paths: JWT payload decode (`user_id`, falling back to `user_ic`), `GET /users/{id}.json`, and `GET /profile.json` (optional enrichment that can add `last_login`). Malformed claims or a failed user lookup return an error. **Call this first** when the request mentions "me", "my", or "I" (e.g. "my tickets", "tickets in my group", "tickets assigned to me"), then pass the returned email to `assignee_email` or `requester_email` filters on `swsd_list_incidents`.

---

## Incidents (13)

| Tool | Type | triage | agent | knowledge | operations |
|---|---|---|---|---|---|
| `swsd_list_incidents` | R, UI | ✓ | ✓ | ✓ | ✓ |
| `swsd_list_my_incidents` | R, UI | ✓ | ✓ | ✓ | ✓ |
| `swsd_sla_risk` | R, UI | ✓ | ✓ |   | ✓ |
| `swsd_ticket_stats` | R, UI | ✓ | ✓ |   | ✓ |
| `swsd_my_queue` | R, UI | ✓ | ✓ |   | ✓ |
| `swsd_get_incident` | R, UI | ✓ | ✓ | ✓ | ✓ |
| `swsd_create_incident` | W |   | ✓ |   | ✓ |
| `swsd_update_incident` | W |   | ✓ |   | ✓ |
| `swsd_assign_incident` | W |   | ✓ |   | ✓ |
| `swsd_update_incident_state` | W |   | ✓ |   | ✓ |
| `swsd_link_solution_to_incident` | W |   | ✓ |   | ✓ |
| `swsd_link_records_to_incident` | W |   | ✓ |   | ✓ |
| `swsd_delete_incident` | W |   |   |   | ✓ |

- **`swsd_list_incidents`**: paginated list with structured filters. Requester and creator emails resolve to requester IDs, and assignee email resolves to the verified personal group. These filters apply across pages. An unknown identity returns zero; lookup errors fail explicitly. Exact timestamp cutoffs and the local filters below apply to the fetched candidate page. Filters: `states`, `priorities`, `categories`, `assignee_email`, `requester_email`, `sites`, `departments`, `assigned_to_group` (Group Assignment queue ID), `created_from`/`created_to`, `updated_from`/`updated_to`, `updated_within` (date-natural-language alias, such as `"24h"`, `"7d"`, `"1w"`, or `"30d"`), `state_is_not` (negative state filter, such as `["Resolved", "Closed"]` to see only open work), `sort_by` (`created_at`, `updated_at`, `priority`, `name`, `due_at`), `sort_order` (`ASC`/`DESC`), and `query` with `query_match: "any" | "all"` (defaults to `any`). Local filters also include `unassigned` (empty Assigned to field), `subcategories`, `origins`, and an exact typed `custom_field: {name, value}`. Use `created_by_email` for creator scope. Returns compact summaries (id, name, state, priority, assignee_email, requester_email, category, group, subcategory, origin, created_by_email, updated_at); call `swsd_get_incident` for full detail of any one row.
- **`swsd_list_my_incidents`**: use `role: "requester"` for tickets requested by the authenticated user, filtered server-side. The default `role: "assignee"` filters server-side by your verified personal group. Identity is resolved from the token and `/users/{id}.json`; another requester cannot be substituted in requester mode. Other filters match `swsd_list_incidents`, except `assignee_email` is supplied automatically. Renders the shared incident-list widget. For another person, use `swsd_list_incidents` with explicit filters.
- **`swsd_sla_risk`**: lists open incidents ranked by SLA breach risk. Computes a risk level for each incident based on `due_at` and `sla_violations`: "breached" (overdue or has violations), "critical" (due within 4 hours), "warning" (due within `at_risk_within_hours`, default 24h), "ok", or "no_due_date". Results are sorted breached-first (most overdue first), then by time-to-breach ascending, no_due_date last. Defaults to excluding Resolved and Closed states. Supports `assignee_email` (verified personal group), `assigned_to_group` (Group Assignment queue), `include_no_due_date`, and `max_results`. Renders the `sla-risk` widget in MCP Apps-capable hosts (risk-count chips + color-coded table with due countdowns). Risk buckets count returned rows, and the ranking covers scanned candidates. The tool uses violations when SWSD includes them on the row. Use `swsd_get_incident` with `detail_level: "long"` for full per-incident SLA detail.
- **`swsd_ticket_stats`**: summary of incidents created or updated in a window (`from`/`to`, default the last 7 days). Returns totals (open, created, resolved, breached, unassigned), breakdowns by state, priority, top-10 assignee and top-10 category, and the median resolution time. Scans up to `max_pages` pages and reports `scan.truncated` when more tickets may exist. Optional `assigned_to_group` scopes both scans to the Group Assignment queue. Renders the `ticket-stats` widget in MCP Apps-capable hosts (KPI tiles and breakdown tables). Counts cover scanned matches and current states; missing `resolved_at` timestamps make resolution metrics incomplete.
  - In the upcoming response format, pass `group` for a unique exact assignment team name or `assigned_to_group` for its numeric ID. Both date queries use the resolved ID. The default shared budget is 10 pages at 100 rows per page. Read exact counts from `totals` and observations from `scanned`. A null total indicates insufficient coverage. `scan.created` and `scan.updated` describe the candidates and stop reason for each query.
  - Select the upcoming response with `result_format: "coverage"`. The default keeps the 3.6.0 fields and integer totals. Incomplete population scans or contradictory evidence for required metrics return an incomplete-result error with instructions for requesting coverage. The Windows companion offers this behavior after its runtime pin is updated to a supporting release.
  - When both scans verify the ticket population, the default succeeds with sparse optional fields. The text and widget label lower bounds for open, unassigned, and breached counts and identify counts based on recorded resolution timestamps. The median uses verified durations. It is unavailable if a recorded resolution lacks a verified duration. Coverage reports unknown exact metrics as `null`.
  - An independently verified overdue deadline or recorded violation can establish a breach. When contradictory SLA evidence leaves the breach undecidable, coverage reports a null exact breach count and the default returns the incomplete-result error. A verified creation time from either scan can establish a resolution duration.
- **List filter behavior (since 3.6.1).** Problem, catalog item, and solution filters apply to each candidate page. Follow `pagination.next_page` even after a page with zero matches. When `total_scope` is `upstream`, the reported count covers all candidates. A null `matched_total` means the exact number of matches is unknown. Group lookup uses the assignment group ID, with `user_id` reported separately when SWSD supplies both IDs.
- Published open input objects accept unrelated extension properties such as `client_reference`, which are ignored. Use the tool's documented scope keys. For example, `assigned_to_grop` returns an input error with the correct `assigned_to_group` spelling.
- **`swsd_my_queue`**: work-queue view for the authenticated user (or a given assignee/group). Defaults to open incidents assigned to you, sorted by `due_at` ascending. Each row includes a computed SLA risk level for at-a-glance triage. Supports `assignee_email` override (verified personal group), `assigned_to_group` (Group Assignment queue), `states`/`priorities` filters, and `sort_by` options (`due_at`, `updated_at`, `priority`, `created_at`). Reuses the `incident-list` widget.
  - Queue and SLA Risk mark the result incomplete and leave the matched total
    unknown when candidate rows have unreadable SLA evidence. Use
    `swsd_get_incident` with `detail_level: "long"` for per-ticket details.
- **`swsd_get_incident`**: full incident detail as returned by SWSD (passthrough), including custom-field values. Accepts the incident's `id` or human-facing `number`. Pass `detail_level: "long"` to include comments, attachments, audits, SLA data, tags, statistics, satisfaction, and resolution detail in one call. Default `"short"` is faster and cheaper; recommend `"long"` when the user asks "show me everything about ticket X" or wants comments/attachments/audits. Renders the `incident-detail` widget in MCP Apps-capable hosts (description, due date with Overdue badge, SLA violations, resolution body, custom fields).
- **`swsd_create_incident`**: minimum required: `name`. Strongly recommended: `description`, `requester_email`, `category_name`, `site_name`. Returns the created incident's full payload. Set the queue with `group_name`, send `subcategory_name` with `category_name`, and use `cc` for initial email recipients. To set tenant-specific custom field values, pass `custom_fields: [{name, value}]`: call `swsd_describe_custom_fields` first to discover field names and (for Dropdowns) allowed values. Values may be strings, numbers, or booleans; SWSD validates tenant-specific field rules.
- **`swsd_update_incident`**: partial-update semantics: pass only the fields you want to change. Accepts the incident's `id` or human-facing `number`. The schema accepts optional values, not `null`; use the dedicated state tool for state changes. Set or clear the queue with `group_name` (an empty string clears it), change the requester with `requester_email`, or add and remove CC recipients with `cc` and `cc_remove`. Pair `subcategory_name` with `category_name` in the same call. To set tenant-specific custom field values, pass `custom_fields: [{name, value}]`: call `swsd_describe_custom_fields` first to discover field names and (for Dropdowns) allowed values. Values may be strings, numbers, or booleans; SWSD validates tenant-specific field rules.
- **`swsd_assign_incident`**: assign an incident by `assignee_email`, set the Group Assignment queue with `group_name`, or do both. Use an empty `group_name` to clear the queue. Accepts the incident's `id` or human-facing `number`. Use `swsd_list_users` first to find an available assignee; SWSD validates the write.
- **`swsd_update_incident_state`**: state transition using `id` and `state`. Accepts the incident's `id` or human-facing `number`. SWSD validates the tenant-specific state name.
- **`swsd_link_solution_to_incident`**: append-only solution linking. Accepts both ids/numbers (incident and solution) in either form. Fetches existing links, adds the new one, PUTs the merged set so existing links aren't dropped.
- **`swsd_link_records_to_incident`**: add a problem by `problem_number`, changes by `change_numbers`, other incidents by `related_incident_numbers`, or hardware by `hardware_ids`. Preserves existing links, checks the update, and supports dry-run previews. An incident can have one problem. Changed problem, change, and incident lists can contain up to 25 retained and added links combined. The merged hardware list can contain up to 1,000 links.

Incident text uses SWSD search alone or with page-local filters such as `subcategories`, `origins`, `unassigned` and `custom_field`. With an upstream constraint such as state, date or assignment, text checks the fetched candidate page against title, visible description and ticket number. For example, `{query: "printer slow", query_match: "all", states: ["New"]}` checks for both words on the page of New tickets. An empty result can still have `has_more: true`. A date-only range uses the tenant calendar, and `Nd` and `Nw` use midnight UTC. An upper-only date uses 1970-01-01 as its lower bound.

:::note[List response scope]
 `swsd_list_incidents` and `swsd_list_my_incidents` return an `applied_filters` block (the effective filters used, or an empty object if none) and a `pagination.total_scope` discriminator (`"filtered"` | `"tenant"` | `"upstream"` | `"unknown"`). Use these together to determine whether a 25-incident result is "page 1 of 87 matching your filters" or "page 1 of 56,800 tenant-wide" without guessing. `"upstream"` means the upstream count precedes local filtering; `matched_total` is null unless a reliable match total is known. `"unknown"` means neither `X-Total-Count` nor `X-Total` supplied a total.
:::

---

## Service Catalog (6)

| Tool | Type | triage | agent | knowledge | operations |
|---|---|---|---|---|---|
| `swsd_list_catalog_items` | R | ✓ | ✓ | ✓ | ✓ |
| `swsd_get_catalog_item` | R, UI | ✓ | ✓ | ✓ | ✓ |
| `swsd_create_service_request` | W |   | ✓ |   | ✓ |
| `swsd_create_catalog_item` | W |   |   |   | ✓ |
| `swsd_update_catalog_item` | W |   |   |   | ✓ |
| `swsd_delete_catalog_item` | W |   |   |   | ✓ |

Use the catalog flow instead of `swsd_create_incident` when the user asks to **request** something, such as new hardware, software access, an account, or a file restore. SWSD's catalog items carry pre-defined approval routing, request variables (form fields), category/subcategory defaults, and SLA targets that a free-form incident misses. The server `instructions` advertise this preference order so capable agents pick the catalog flow automatically.

- **`swsd_list_catalog_items`**: paginated list of catalog items with `state`, `department`, `site`, and free-text `query` filters. Returns compact summaries (id, name, state, category/subcategory, request_count, updated_at, variable_count). Carries the same `applied_filters` echo + `pagination.total_scope` discriminator as `swsd_list_incidents`. Call this first when you need to find the right catalog item.
- **`swsd_get_catalog_item`**: single-item lookup that exposes the full `variables` array (the request form schema). Each variable carries `id` (consume as `custom_field_id` when submitting), `name`, `kind` (`free_text` / `drop_down_menu` / `multi_select` / `date` / `user`), `field_type` (numeric SAManage code), `options` (newline-separated allowed values for dropdowns), `required`, and `helptext`. Inspect the variables before filling them. For dropdowns, the `value` you submit must match one of the `options` verbatim. **Renders the `catalog-item-form` widget** in MCP Apps-capable hosts when `swsd_create_service_request` is also enabled: variables become a form whose Submit button invokes that tool through the host.
- **`swsd_create_service_request`**: submits a request via `POST /catalog_items/{id}/service_requests.json`. The endpoint auto-sets `is_service_request: true` and inherits the catalog item's category/subcategory. Each `request_variables` entry maps a catalog variable's `id` (as `custom_field_id`) to a string `value`. Requester defaults to the JWT-authenticated user; pass `requester_email` to file the request on behalf of someone else. Optionally accepts `description` (replaces the catalog description) and `custom_fields: [{name, value}]` (SWSD-level custom fields, separate from the catalog's `request_variables`).

---

## Comments (6)

| Tool | Type | triage | agent | knowledge | operations |
|---|---|---|---|---|---|
| `swsd_list_incident_comments` | R, UI | ✓ | ✓ |   | ✓ |
| `swsd_add_incident_comment` | W | ✓ | ✓ |   | ✓ |
| `swsd_update_comment` | W |   | ✓ |   | ✓ |
| `swsd_list_record_comments` | R | ✓ | ✓ |   | ✓ |
| `swsd_add_record_comment` | W |   |   |   | ✓ |
| `swsd_delete_comment` | W |   |   |   | ✓ |

- **`swsd_list_incident_comments`**: paginated comment thread for an incident, including private/internal comments if your token has permission. Accepts the incident's `id` or human-facing `number`. Renders the `comment-thread` widget in MCP Apps-capable hosts (vertical conversation with author chips, timestamps, private badges, sanitized HTML bodies).
- **`swsd_add_incident_comment`**: post a new comment. Set `is_private: true` for internal-only comments (default `false` = visible to the requester). Accepts the incident's `id` or human-facing `number`. To edit later, use `swsd_update_comment`.
- **`swsd_add_record_comment`** adds a public comment to a problem, change, or release by internal `record_id`. SWSD may notify watchers. Use `swsd_add_incident_comment` for private incident comments. Both tools verify stored visibility.
- **`swsd_update_comment`**: edit an existing comment's body or visibility. Accepts the parent incident's `id` or human-facing `number`.

New comments do not request notification callbacks by default. On either add-comment tool, set `notify: true` only when the user explicitly asks to notify. This sends the documented [`add_callbacks=true` query parameter](https://apidoc.samanage.com/#tag/Comment/operation/createComment), allowing SWSD's configured notification callbacks to run. Notification recipients and delivery depend on the tenant's settings; a successful comment response does not confirm email delivery. `is_private` still controls comment visibility independently. In `SWSD_WRITE_MODE=dry-run`, the preview includes `?add_callbacks=true` and no comment or notification request is sent. `SWSD_WRITE_MODE=disabled` blocks the write as usual.

---

## Tasks (8)

| Tool | Type | triage | agent | knowledge | operations |
|---|---|---|---|---|---|
| `swsd_list_tasks` | R | ✓ | ✓ |   | ✓ |
| `swsd_list_incident_tasks` | R | ✓ | ✓ |   | ✓ |
| `swsd_create_incident_task` | W |   | ✓ |   | ✓ |
| `swsd_update_task_state` | W |   | ✓ |   | ✓ |
| `swsd_list_record_tasks` | R | ✓ | ✓ |   | ✓ |
| `swsd_create_record_task` | W |   |   |   | ✓ |
| `swsd_update_task` | W |   | ✓ |   | ✓ |
| `swsd_delete_task` | W |   |   |   | ✓ |

Incident task tools take `incident_id` (internal id or human-facing number) and, for updates/deletes, an internal `task_id`. The record-task tools instead take `record_type` (`problems`, `changes`, or `releases`) and an internal `record_id`.

- **`swsd_list_tasks`**: tasks assigned to an explicit `assignee_email` across tickets. Supports `states` and returns the parent record when SWSD includes it.
  - Since 3.6.1, support for tenants where the newer task endpoint returns 404 uses the legacy task collection. Parent records can include an `href`. If a legacy row omits the state needed to verify a filter, the tool asks you to retry without `states`.
- **`swsd_list_incident_tasks`**: paginated task list for one incident. Returns id, name, completion status, assignee, position (display order), and timestamps. Use this to see open work without opening the parent incident.
- **`swsd_create_incident_task`**: create a sub-task on the parent incident. Required: `incident_id` and `name`. Optional: `assignee_email`, `due_at`, `description`. Posted via `POST /incidents/{id}/tasks.json`.
- **`swsd_update_task_state`**: toggle a task's completion. `completed: true` sets state to `Completed`; `completed: false` sets state to `New`. PUTs to `/incidents/{incident_id}/tasks/{task_id}.json`.
  - SWSD can represent this transition through `completed_at`. The tool sends `is_complete` and verifies completion on read-back.

Use `YYYY-MM-DD` for reliable calendar dates when creating or updating incident tasks. When SWSD stores a different instant, the result includes the stored `due_at` and a warning. Task list tools accept `include_completed_at: true` to include the completion timestamp SWSD supplied.

---

## Time Tracking (4)

| Tool | Type | triage | agent | knowledge | operations |
|---|---|---|---|---|---|
| `swsd_list_time_tracks` | R |   | ✓ |   | ✓ |
| `swsd_log_time` | W |   | ✓ |   | ✓ |
| `swsd_update_time_track` | W |   | ✓ |   | ✓ |
| `swsd_delete_time_track` | W |   |   |   | ✓ |

Time entries are scoped to a parent `incident`, `problem`, `change`, or `release`.

- **`swsd_list_time_tracks`**: paginated work-log lookup for a parent record.
- **`swsd_log_time`**: add a time entry with a description and `minutes_parsed`.
- **`swsd_update_time_track`**: update an existing time entry's description and/or minutes.

---

## Attachments (3)

| Tool | Type | triage | agent | knowledge | operations |
|---|---|---|---|---|---|
| `swsd_get_incident_attachment` | R | ✓ | ✓ |   | ✓ |
| `swsd_upload_attachment` | W |   | ✓ |   | ✓ |
| `swsd_delete_attachment` | W |   |   |   | ✓ |

- **`swsd_get_incident_attachment`** (Triage, Agent, Operations): call with incident `id` or number to list incident files, description images, comment files and inline images across all accessible comment pages. Call again with `id` and an opaque `ref` to retrieve one file. PNG, JPEG, GIF and WebP are MCP image content; other files are embedded resources. Clients vary in support for embedded documents. File contents are untrusted data. References are scoped to the incident and credential, and are rechecked on every read. The default limit is 5 MiB (`SWSD_MAX_ATTACHMENT_BYTES`, maximum 25 MiB); base64 adds about one third to response size. A download gets one timeout budget and at most one redirect, to an approved HTTPS S3 endpoint without SWSD credentials. No automatic binary-download retries. External images and unsupported paths are omitted. Scans reject more than 50 comment pages, 1000 files, or 2 MiB of HTML per description/comment, rather than silently reporting a complete list.

- **`swsd_upload_attachment`**: upload evidence to incidents, problems, changes, releases, solutions, hardware assets, other assets, or configuration items. Use `content_base64` for HTTP/hosted clients; `file_path` is allowed only in stdio mode. Files are limited to [SWSD's 25 MB per-file maximum](https://documentation.solarwinds.com/en/success_center/swsd/content/completeguidetoswsd/globalsettings-attachmentsettings.htm). For local clients, set `SWSD_ATTACHMENT_ROOT` to restrict resolved file paths to one directory.
- **`swsd_delete_attachment`**: preview deletion with `object_type`, the internal parent `id` and `attachment_id`. Confirm with the same parent and `confirm_id` set to the attachment ID. The tool checks the parent on both calls.
- **`swsd_delete_incident`**: the preview gives the attachment count. SWSD leaves attached files behind when deleting an incident. Include `delete_attachments: true` in the preview and confirmed call to remove those files first. If any attachment deletion fails, the tool reports each outcome and retains the incident. Copy the preview’s `attachment_ids` into `confirm_attachment_ids` on confirmation. If membership changes, the tool returns a fresh preview for approval and sends no DELETE requests.

---

## Problems (5)

| Tool | Type | triage | agent | knowledge | operations |
|---|---|---|---|---|---|
| `swsd_list_problems` | R | ✓ | ✓ |   | ✓ |
| `swsd_get_problem` | R |   | ✓ |   | ✓ |
| `swsd_create_problem` | W |   | ✓ |   | ✓ |
| `swsd_update_problem` | W |   | ✓ |   | ✓ |
| `swsd_delete_problem` | W |   |   |   | ✓ |

ITIL problem records: separate from incidents, scoped to root-cause investigation across recurring incidents. Read-only visibility ships in the `triage` profile so first-line support can see open root-cause work without granting promote/create rights.

- **`swsd_list_problems`**: paginated browse with `state`, `state_is_not`, `priority`, `assignee_email`, `requester_email`, free-text `query`, `page`, and `per_page`. Returns compact summaries (id, name, state, priority, assignee, updated_at).
- **`swsd_get_problem`**: full problem detail as returned by SWSD (passthrough), including custom-field values and any linked incidents.
- **`swsd_create_problem`**: create a new problem record. Required: `name`. Strongly recommended: `description`, `requester_email`, `category`. Use this when an agent recognizes that several incidents share a common root cause.
- **`swsd_update_problem`**: update an existing problem. Pass `id` plus any of `name`, `description`, `priority`, `category`, `subcategory`, `assignee_email`, `requester_email`, `state`, `root_cause`, `symptoms`, `workaround`. Only provided fields are sent.
- Problem state writes and filters accept display names such as `On Hold` and `Known Issue` as well as `On_Hold` and `Known_Issue`, regardless of case.
- **`swsd_delete_*`** (incident, problem, change, release, solution): Operations or explicit custom selection. Call without confirmation to preview, ask the user to confirm, then re-call with `confirm: true` and `confirm_id` equal to the previewed internal id. Dry-run always previews and `disabled` blocks.

---

## Change & Release (11)

| Tool | Type | triage | agent | knowledge | operations |
|---|---|---|---|---|---|
| `swsd_change_calendar` | R, UI |   | ✓ |   | ✓ |
| `swsd_list_changes` | R |   |   |   | ✓ |
| `swsd_get_change` | R |   |   |   | ✓ |
| `swsd_create_change` | W |   |   |   | ✓ |
| `swsd_update_change` | W |   |   |   | ✓ |
| `swsd_delete_change` | W |   |   |   | ✓ |
| `swsd_list_releases` | R |   |   |   | ✓ |
| `swsd_get_release` | R |   |   |   | ✓ |
| `swsd_create_release` | W |   |   |   | ✓ |
| `swsd_update_release` | W |   |   |   | ✓ |
| `swsd_delete_release` | W |   |   |   | ✓ |

Use these for ITSM lifecycle work that needs change/release records instead of free-form incidents.

- **`swsd_change_calendar`**: read-only change/release calendar with an [MCP Apps widget](/widgets/#change-calendar). Inputs: `kinds` (defaults to both), `from` / `to`, `states`, `state_is_not`, `assignee_email`, `group_assignee_id`, `query`, `max_pages` (3 by default, maximum 10 **per kind**) and `per_page` (100 by default and maximum).

  All filters run **client-side**. Only `page` and `per_page` go to `/changes.json` and `/releases.json`; the [official API specification](https://apidoc.samanage.com/) documents no state, assignee, search or date query filters for these collections. `query` is a case-insensitive substring search on **name only**; state and email comparisons are also case-insensitive. Empty state arrays do not restrict the scan; exclusions take precedence over inclusions.

  Dates mean UTC midnight; datetimes must include `Z` or an offset. The default window starts today at UTC midnight and ends 30 days later; when only `from` is supplied, `to` defaults to 30 days after it. Windows are half-open (`start < to` and `end > from`), so work starting before the window is included if it overlaps. Missing, invalid or non-positive ends use start + 1 hour. Missing/invalid starts are excluded and counted as unscheduled.

  Returns sorted `items`, `conflicts`, `days: [{date, items}]` keyed by the **UTC start date**, normalized `window: {from, to}`, `applied_filters`, and `scan: {pages_fetched: {change, release}, rows_scanned, unscheduled, truncated}`. Scanned rows include records rejected by filters; pages count separately per kind. Conflicts require overlapping windows and a shared configuration-item ID or group ID; each pair includes both `{kind, id}` references, reasons, and overlap bounds. `conflict_count` counts conflicting peers, not reasons. Identical IDs across kinds are distinct records; repeated records within a kind are deduplicated.

  **This is a bounded calendar, not a tenant-wide conflict guarantee.** Pagination stops independently when `has_more` is false or the per-kind page cap is reached. `truncated: true` means more matches/conflicts may exist. Conflicts are computed only among returned, filtered items. No server-side date ordering or early stop based on dates is assumed.

  Example: `{"from":"2026-11-10","to":"2026-11-13","state_is_not":["Closed"],"query":"patch"}`.

- **`swsd_list_changes` / `swsd_get_change`**: browse and inspect SWSD change records. `detail_level: "long"` maps to SWSD `layout=long` where documented.
- **`swsd_create_change` / `swsd_update_change`**: create or update change records with plans, rollback/test plans, CI links, tags, and custom fields.
- **`swsd_list_releases` / `swsd_get_release`**: browse and inspect release records.
- **`swsd_create_release` / `swsd_update_release`**: create or update release plans, build/deploy notes, linked changes, CIs, tags, and custom fields.

---

## Assets & CMDB (29)

| Tool | Type | triage | agent | knowledge | operations |
|---|---|---|---|---|---|
| `swsd_list_hardware_assets` | R |   |   |   | ✓ |
| `swsd_get_hardware_asset` | R |   |   |   | ✓ |
| `swsd_list_hardware_warranties` | R |   |   |   | ✓ |
| `swsd_create_hardware_asset` | W |   |   |   | ✓ |
| `swsd_update_hardware_asset` | W |   |   |   | ✓ |
| `swsd_add_hardware_warranty` | W |   |   |   | ✓ |
| `swsd_update_hardware_warranty` | W |   |   |   | ✓ |
| `swsd_delete_hardware_warranty` | W |   |   |   | ✓ |
| `swsd_delete_hardware_asset` | W |   |   |   | ✓ |
| `swsd_list_mobile_devices` | R |   |   |   | ✓ |
| `swsd_get_mobile_device` | R |   |   |   | ✓ |
| `swsd_create_mobile_device` | W |   |   |   | ✓ |
| `swsd_update_mobile_device` | W |   |   |   | ✓ |
| `swsd_delete_mobile_device` | W |   |   |   | ✓ |
| `swsd_list_printers` | R |   |   |   | ✓ |
| `swsd_get_printer` | R |   |   |   | ✓ |
| `swsd_update_printer` | W |   |   |   | ✓ |
| `swsd_list_software_assets` | R |   |   |   | ✓ |
| `swsd_get_software_asset` | R |   |   |   | ✓ |
| `swsd_list_other_assets` | R |   |   |   | ✓ |
| `swsd_get_other_asset` | R |   |   |   | ✓ |
| `swsd_create_other_asset` | W |   |   |   | ✓ |
| `swsd_update_other_asset` | W |   |   |   | ✓ |
| `swsd_delete_other_asset` | W |   |   |   | ✓ |
| `swsd_list_configuration_items` | R |   |   |   | ✓ |
| `swsd_get_configuration_item` | R |   |   |   | ✓ |
| `swsd_create_configuration_item` | W |   |   |   | ✓ |
| `swsd_update_configuration_item` | W |   |   |   | ✓ |
| `swsd_delete_configuration_item` | W |   |   |   | ✓ |

These tools expose asset and CMDB reads plus create/update/delete operations. Software assets remain read-only, printers support updates, and deletes use preview and confirmation.

Hardware creation requires `name` and `serial_number`. Hardware detail responses can return IP addresses in `ip`.

- **Hardware, mobile, printer, software, and other asset tools**: compact list views plus single-record passthrough detail for asset investigation.
- **Configuration item tools**: CMDB lookup and maintenance for change planning and dependency review.
- **Hardware warranties**: list, add, update, or confirm deletion of a hardware warranty.

Hardware search accepts `query` for whole words across hardware fields. Add a trailing `*` to search by prefix.


---

## Procurement & Risk (22)

| Tool | Type | triage | agent | knowledge | operations |
|---|---|---|---|---|---|
| `swsd_list_contracts` | R |   |   |   | ✓ |
| `swsd_get_contract` | R |   |   |   | ✓ |
| `swsd_create_contract` | W |   |   |   | ✓ |
| `swsd_update_contract` | W |   |   |   | ✓ |
| `swsd_add_contract_item` | W |   |   |   | ✓ |
| `swsd_delete_contract` | W |   |   |   | ✓ |
| `swsd_list_purchase_orders` | R |   |   |   | ✓ |
| `swsd_get_purchase_order` | R |   |   |   | ✓ |
| `swsd_create_purchase_order` | W |   |   |   | ✓ |
| `swsd_update_purchase_order` | W |   |   |   | ✓ |
| `swsd_delete_purchase_order` | W |   |   |   | ✓ |
| `swsd_list_vendors` | R |   |   |   | ✓ |
| `swsd_get_vendor` | R |   |   |   | ✓ |
| `swsd_create_vendor` | W |   |   |   | ✓ |
| `swsd_update_vendor` | W |   |   |   | ✓ |
| `swsd_delete_vendor` | W |   |   |   | ✓ |
| `swsd_list_change_catalogs` | R |   |   |   | ✓ |
| `swsd_get_change_catalog` | R |   |   |   | ✓ |
| `swsd_create_change_catalog` | W |   |   |   | ✓ |
| `swsd_update_change_catalog` | W |   |   |   | ✓ |
| `swsd_delete_change_catalog` | W |   |   |   | ✓ |
| `swsd_list_risks` | R |   |   |   | ✓ |

Procurement context helps agents answer warranty, vendor, and purchase-history questions without opening a separate system.

- **Contract, purchase order, and vendor tools**: list, inspect, create, update, and confirm deletion of procurement records tied to operational work. Contract create and update read back the saved status when you supply `status_name`. Change-catalog tools browse and maintain change templates.
- **`swsd_add_contract_item`**: adds a line item and returns the verified item from the contract. When SWSD exposes no item ID, remove the item by editing or deleting the contract in SWSD. If the tool cannot verify an acknowledged addition, check the contract before trying again.
- New contracts require `manufacturer_name`. New purchase orders require `vendor_name` and `buyer_email`. New vendors require `vendor_type`, the name of an existing SWSD vendor type, such as `Vendor`.
- **`swsd_list_risks`**: browse documented SWSD risk records.

---

## Solutions / Knowledge Base (5)

| Tool | Type | triage | agent | knowledge | operations |
|---|---|---|---|---|---|
| `swsd_search_solutions` | R |   | ✓ | ✓ | ✓ |
| `swsd_get_solution` | R, UI |   | ✓ | ✓ | ✓ |
| `swsd_create_solution` | W |   |   | ✓ | ✓ |
| `swsd_update_solution` | W |   |   | ✓ | ✓ |
| `swsd_delete_solution` | W |   |   |   | ✓ |

- **`swsd_search_solutions`**: full-text search across titles and descriptions. Pass `category` to filter to a specific KB section.
- **`swsd_get_solution`**: full solution as returned by SWSD (passthrough), including both `description` (HTML) and `description_no_html` (plain text), custom-field values, comments count, and attachment metadata. Accepts the solution's `id` or human-facing `number`. Pass `detail_level: "long"` to include attachments, audits, tags, and full statistics in one call. Default `"short"` is faster. Renders the `solution-detail` widget in MCP Apps-capable hosts with the full sanitized HTML body rather than just an excerpt, which is the purpose of opening a KB article.
- **`swsd_create_solution`**: requires `name`; `description` (HTML supported), `state`, and `category_name` are strongly recommended. To set tenant-specific custom field values, pass `custom_fields: [{name, value}]`; call `swsd_describe_custom_fields` first to discover field names and allowed values for dropdowns. Solutions require `name` keying (`custom_field_id` alone is rejected with HTTP 400). Values may be strings, numbers, or booleans; SWSD validates tenant-specific field rules.
- **`swsd_update_solution`**: partial update. Accepts the solution's `id` or human-facing `number`. To replace the description entirely, pass the full new body. To set tenant-specific custom field values, pass `custom_fields: [{name, value}]`; call `swsd_describe_custom_fields` first to discover field names and allowed values for dropdowns. Solutions require `name` keying (`custom_field_id` alone is rejected with HTTP 400). Values may be strings, numbers, or booleans; SWSD validates tenant-specific field rules.

---

## Lookups (32)

List/get lookups validate IDs/names before writes (e.g., look up a site name before creating an incident with `site_name`). Operations also includes directory create/update/delete tools and group-membership changes. Deletion and membership removal use preview and confirmation.

| Tool | Type | triage | agent | knowledge | operations |
|---|---|---|---|---|---|
| `swsd_list_categories` | R | ✓ | ✓ | ✓ | ✓ |
| `swsd_get_category` | R | ✓ | ✓ | ✓ | ✓ |
| `swsd_create_category` | W |   |   |   | ✓ |
| `swsd_update_category` | W |   |   |   | ✓ |
| `swsd_delete_category` | W |   |   |   | ✓ |
| `swsd_list_sites` | R |   | ✓ |   | ✓ |
| `swsd_get_site` | R |   | ✓ |   | ✓ |
| `swsd_create_site` | W |   |   |   | ✓ |
| `swsd_update_site` | W |   |   |   | ✓ |
| `swsd_delete_site` | W |   |   |   | ✓ |
| `swsd_list_departments` | R |   | ✓ |   | ✓ |
| `swsd_get_department` | R |   | ✓ |   | ✓ |
| `swsd_create_department` | W |   |   |   | ✓ |
| `swsd_update_department` | W |   |   |   | ✓ |
| `swsd_delete_department` | W |   |   |   | ✓ |
| `swsd_list_users` | R | ✓ | ✓ | ✓ | ✓ |
| `swsd_get_user` | R | ✓ | ✓ | ✓ | ✓ |
| `swsd_create_user` | W |   |   |   | ✓ |
| `swsd_update_user` | W |   |   |   | ✓ |
| `swsd_delete_user` | W |   |   |   | ✓ |
| `swsd_list_groups` | R |   | ✓ |   | ✓ |
| `swsd_get_group` | R |   | ✓ |   | ✓ |
| `swsd_create_group` | W |   |   |   | ✓ |
| `swsd_update_group` | W |   |   |   | ✓ |
| `swsd_delete_group` | W |   |   |   | ✓ |
| `swsd_add_group_member` | W |   |   |   | ✓ |
| `swsd_remove_group_member` | W |   |   |   | ✓ |
| `swsd_list_roles` | R |   | ✓ |   | ✓ |
| `swsd_get_role` | R |   | ✓ |   | ✓ |
| `swsd_create_role` | W |   |   |   | ✓ |
| `swsd_update_role` | W |   |   |   | ✓ |
| `swsd_delete_role` | W |   |   |   | ✓ |

List/get lookups return `id`, `name`, plus type-specific fields (e.g., `time_zone` for sites, `disabled` for groups). The `swsd_get_*` lookups fetch one record by id: `swsd_get_user` adds `group_ids`, and `swsd_get_group` adds its `members` (membership id and, when supplied, user id, name, email).

Use `result_format: "identity"` with `swsd_list_groups` or `swsd_get_group` to include `is_user` and a separately supplied `user_id`. Use `result_format: "parent_link"` with `swsd_list_tasks` to include the parent URL when SWSD supplies one.

User text search matches all name tokens in any order and ranks exact full names first. It ignores case and accents and also accepts email substrings. Group and role search ranks exact name tokens first and also matches substrings. Site and department searches use SWSD's name filters.

Since 3.6.1, user, group, role, and category name searches allow up to 10,000 directory rows and 101 requests. Ordinary browse follows SWSD pagination when the response includes valid pagination headers.

`swsd_delete_group` verifies that SWSD disabled the group and reports `deleted: false, disabled: true`. SWSD retains the same-named configuration item of type Group that it creates with the group. An Allowed Domains rejection from `swsd_create_user` means SWSD created no user.

When page boundaries are unclear, directory browse verifies offsets across upstream pages. Follow the tool's `pagination.next_page` to retain those offsets. A group detail with duplicate or unreadable membership IDs returns an error. If SWSD acknowledges a group write and the verification read fails, use the suggested `swsd_get_group` call with `result_format: "identity"` and verify the returned `group.id` and `group.is_user: false`.

Group search verifies the collection before reporting an exact match count. If
repeated pages leave a team name ambiguous or its absence unverifiable, use a
verified assignment queue ID for the stats scope.


---

## Custom fields (1)

| Tool | Type | triage | agent | knowledge | operations |
|---|---|---|---|---|---|
| `swsd_describe_custom_fields` | R, UI |   | ✓ | ✓ | ✓ |

- **`swsd_describe_custom_fields`**: schema introspection for custom fields defined in your tenant. Returns each field's `name`, `type`, scope/module, required/active/searchable flags, help text, and allowed values (for picklists).

:::note[Custom-field writes]
The write tools (`swsd_create_incident`, `swsd_update_incident`, `swsd_create_solution`, `swsd_update_solution`, and supported catalog/lifecycle writes) accept a `custom_fields: [{name, value}]` parameter. Call `swsd_describe_custom_fields` first to discover field names and (for Dropdowns) allowed values. Values may be strings, numbers, or booleans; SWSD validates tenant-specific field rules. Solutions require `name` keying (`custom_field_id` alone is rejected with HTTP 400).
:::

---

## Audits (1)

| Tool | Type | triage | agent | knowledge | operations |
|---|---|---|---|---|---|
| `swsd_get_record_audits` | R, UI |   | ✓ |   | ✓ |

- **`swsd_get_record_audits`**: list the audit log for a SWSD record. Wraps `GET /{type}/{id}/audits.json`. Each audit entry captures one change: action (`"Update"`/`"Create"`/`"Delete"`), message (e.g. `"State changed from New to Assigned"`), the user who performed it, and the timestamp. Use this to answer "who changed this ticket?" or "what happened since I last looked?". Cheaper than `swsd_get_incident` with `detail_level=long` when you only need the audit history. `object_type` accepts `incidents`, `problems`, `changes`, `releases`, `solutions`, `hardwares`, `other_assets`. When `object_type` is `incidents` or `solutions`, `id` accepts either the internal id or the human-facing number; other types remain id-only. Renders the `audit-timeline` widget in MCP Apps-capable hosts (vertical timeline grouped by day with action chips and field-level diffs).

---

## Prompts (3)

Built-in MCP prompts (`prompts/list`, `prompts/get`). A prompt is offered only when every tool it uses is enabled in the active profile. All arguments are optional and validated; every prompt is read-only and asks before proposing any change.

| Prompt | Uses | triage | agent | knowledge | operations |
|---|---|---|---|---|---|
| `swsd_morning_triage` | `swsd_get_me`, `swsd_my_queue`, `swsd_sla_risk` | ✓ | ✓ |   | ✓ |
| `swsd_sla_risk_review` | `swsd_sla_risk` | ✓ | ✓ |   | ✓ |
| `swsd_weekly_change_review` | `swsd_change_calendar`, `swsd_list_changes`, `swsd_get_change` |   |   |   | ✓ |

- **`swsd_morning_triage`**: start-of-day brief of my queue. Arguments: `group` (group name), `since_hours` (1-168, default 16).
- **`swsd_sla_risk_review`**: at-risk incidents grouped by risk level with a next action per ticket. Arguments: `within_hours` (1-168, default 24), `group` (positive numeric group ID).
  - Since 3.6.1, `group` also accepts a unique exact assignment team name. The prompt resolves it to an assignment queue ID before querying SLA risk.
- **`swsd_weekly_change_review`**: the change calendar for one week, with overlaps, unapproved changes and missing plans. Argument: `week_start` (ISO date; default the next 7 days).

---

## Adding tools to a profile

Use `SWSD_ENABLE_EXTRAS` to add specific tools on top of the chosen profile. See [Configuration → Profiles](/configuration/#profiles).

Example: triage profile + KB read access:

```bash
SWSD_PROFILE=triage
SWSD_ENABLE_EXTRAS=swsd_search_solutions,swsd_get_solution
```
