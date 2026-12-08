# Review assets for swsd-mcp 3.6.1

Never merge. Dark-mode screenshots for the 3.6.1 review on PR #275 (live-tenant compatibility fixes). All widget pictures are rendered from the production `dist/ui` bundles with the repo's synthetic fixtures; no tenant data.

| Widget | Before (3.6.0) | After (3.6.1) |
| --- | --- | --- |
| Ticket stats, default response for a partial scan: totals that the scan could not verify now show **Unknown** with the observed count instead of a number that looked exact | ![](review-3.6.1/widget-ticket-stats-before-dark.png) | ![](review-3.6.1/widget-ticket-stats-after-dark.png) |
| Ticket stats, opt-in `result_format: "coverage"` | (new) | ![](review-3.6.1/widget-ticket-stats-coverage-after-dark.png) |
| Incident list | ![](review-3.6.1/widget-incident-list-before-dark.png) | ![](review-3.6.1/widget-incident-list-after-dark.png) |
| Incident list, new partial-results notice when SWSD returns an incomplete page | (new) | ![](review-3.6.1/widget-incident-list-partial-after-dark.png) |
| SLA risk | ![](review-3.6.1/widget-sla-risk-before-dark.png) | ![](review-3.6.1/widget-sla-risk-after-dark.png) |
| SLA risk, new "page limit reached" scope label | (new) | ![](review-3.6.1/widget-sla-risk-page-limit-after-dark.png) |
