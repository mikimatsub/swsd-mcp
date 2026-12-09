/**
 * Documentation contract tests for README.md and the docs-site configuration
 * page.
 *
 * Asserts that the human-maintained facts match the single source of truth
 * in src/. These tests exist because the tool-count drift bug (PR #11) showed
 * that documented claims about counts/lists/defaults silently rot when the
 * underlying code changes.
 *
 * **Scope split (changed in the v2.1 docs overhaul):**
 *
 * The README intentionally documents only the high-signal env vars
 * (SWSD_TOKEN, SWSD_BASE_URL, SWSD_PROFILE, SWSD_WRITE_MODE) — everything else lives in
 * `docs-site/src/content/docs/configuration.md`, which is the canonical
 * full env-var reference. The Configuration-tables tests below enforce:
 *   - The README's high-signal rows match EnvSchema defaults.
 *   - Every other EnvSchema key (minus SKIP) is documented in the docs-site
 *     configuration.md with a default that matches EnvSchema.
 * This keeps the no-drift guarantee while letting the README stay focused.
 *
 * If a test here fails, you have two options:
 *   1. The doc is stale — update it.
 *   2. The source genuinely changed — update the doc to match.
 * In either case, never edit the test to make it pass.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PROFILE_TOOLS } from '../../../src/config/profiles.js';
import { EnvSchema } from '../../../src/config/env.js';

const README = readFileSync(resolve('README.md'), 'utf-8');
const TOOLS_DOC = readFileSync(resolve('docs-site/src/content/docs/tools.md'), 'utf-8');
const CONFIG_DOC = readFileSync(
  resolve('docs-site/src/content/docs/configuration.md'),
  'utf-8',
);

/** Vars that the README's slim configuration table is responsible for. */
const README_ESSENTIALS = new Set(['SWSD_BASE_URL', 'SWSD_PROFILE', 'SWSD_WRITE_MODE']);

it('review 22 keeps every docs-site tool category count aligned with its rows', () => {
  const categories = [...TOOLS_DOC.matchAll(/^## (?!Prompts\b)(.+) \((\d+)\)\r?\n([^]*?)(?=^## |(?![^]))/gm)];
  expect(categories).toHaveLength(15);
  for (const [, name, count, section] of categories) {
    const rows = section!.match(/^\| `swsd_[a-z_]+` \|/gm) ?? [];
    expect(rows.length, name).toBe(Number(count));
  }
});

it('3.6.0 classifies restored SWSD filters as fixes and ships identical release notes', () => {
  const root = readFileSync(resolve('CHANGELOG.md'));
  const release = root.toString().split(/^## /m).find((section) => section.startsWith('[3.6.0] - ')) ?? '';
  const fixes = release.split(/^### Fixed\r?\n/m)[1]?.split(/^### /m)[0] ?? '';
  expect(fixes).toContain('(#259)');
  expect(fixes).toContain('(#260)');
  expect(readFileSync(resolve('plugins/swsd/assets/CHANGELOG.md')).equals(root)).toBe(true);
});

it('R2-16 documents the 3.6.1 directory limits and named SLA scope', () => {
  expect(TOOLS_DOC).toMatch(/Since 3\.6\.1, user, group, role, and category name searches allow up to 10,000 directory rows and 101 requests/);
  expect(TOOLS_DOC).toMatch(/swsd_sla_risk_review[^\n]*\r?\n[^\n]*Since 3\.6\.1, .*unique exact assignment team name/);
});

it('R2-17 documents the stats compatibility path in both changelogs', () => {
  const root = readFileSync(resolve('CHANGELOG.md'));
  const unreleased = root.toString().split(/^## /m).find(section => section.startsWith('[3.6.1] - ')) ?? '';
  expect(unreleased).toContain('result_format: "coverage"');
  expect(unreleased).toMatch(/retain the 3\.6\.0\s+integer totals, top-level breakdowns, median, and scan fields/);
  expect(readFileSync(resolve('plugins/swsd/assets/CHANGELOG.md')).equals(root)).toBe(true);
});

it('R9 #15 documents the pinned Windows profile counts and the candidate alias', () => {
  const quickstart = readFileSync(resolve('docs-site/src/content/docs/quickstart.md'), 'utf8');
  const windows = readFileSync(resolve('docs-site/src/content/docs/windows.mdx'), 'utf8');
  const catalog = JSON.parse(readFileSync(resolve('plugins/swsd/assets/tool-catalog.json'), 'utf8')) as
    { profiles: string[]; unreleased?: boolean }[];
  for (const label of ['Triage', 'Agent', 'Knowledge', 'Operations']) {
    const count = catalog.filter(tool => !tool.unreleased && tool.profiles.includes(label.toLowerCase())).length;
    for (const doc of [README, quickstart]) {
      expect(doc).toContain(`**${label}** (${count}${label === 'Triage' ? ' tools' : ''})`);
    }
    expect(windows).toContain(`| ${label} | ${count} |`);
  }
  expect(windows).toContain(`${PROFILE_TOOLS.operations.length} tools in Operations and its Full alias`);
  for (const doc of [README, windows]) expect(doc).toMatch(/screenshots[^\n]*companion 3\.3\.0/);
});

it('R9 #16 classifies optional completion timestamps under Added in both changelogs', () => {
  const root = readFileSync(resolve('CHANGELOG.md'));
  expect(readFileSync(resolve('plugins/swsd/assets/CHANGELOG.md')).equals(root)).toBe(true);
  const unreleased = root.toString().split(/^## /m).find(section => section.startsWith('[3.6.1] - ')) ?? '';
  const added = unreleased.split(/^### Added\r?\n/m)[1]?.split(/^### /m)[0];
  const fixed = unreleased.split(/^### Fixed\r?\n/m)[1]?.split(/^### /m)[0];
  expect(added).toContain('include_completed_at');
  expect(fixed).toMatch(/incident (?:sub-)?task pagination/);
  expect(fixed).not.toContain('include_completed_at');
});

it('documents stats errors for incomplete populations or contradictory evidence and success for sparse fields', () => {
  expect(TOOLS_DOC).toContain('Incomplete population scans or contradictory evidence for required metrics return an incomplete-result error');
  expect(TOOLS_DOC).toContain('When both scans verify the ticket population, the default succeeds with sparse optional fields');
  expect(TOOLS_DOC).not.toContain('If any required count cannot be established');
});

describe('README documentation contract', () => {
  describe('Profiles table', () => {
    for (const profile of Object.keys(PROFILE_TOOLS) as (keyof typeof PROFILE_TOOLS)[]) {
      it(`${profile} row shows the correct tool count`, () => {
        const expected = PROFILE_TOOLS[profile].length;
        // Match: | `triage` | description | 8 |
        const row = README.match(new RegExp(`\\|\\s*\`${profile}\`\\s*\\|[^|]+\\|\\s*(\\d+)\\s*\\|`));
        expect(row, `Missing or malformed Profiles-table row for "${profile}"`).not.toBeNull();
        const documented = Number(row![1]);
        expect(documented).toBe(expected);
      });
    }

    it('documents custom selection without advertising full as a separate profile', () => {
      for (const doc of [README, CONFIG_DOC]) {
        expect(doc).toMatch(/\| `custom` \|[^\n]+\| Varies \|/);
        expect(doc).not.toMatch(/^\| `full` \|/m);
        expect(doc).toContain('SWSD_TOOLS');
        expect(doc).toContain('SWSD_PROFILE_FILE');
        expect(doc).toContain('schemas/swsd-profile.schema.json');
      }
    });
  });

  describe('"Tools" header', () => {
    const headerMatch = README.match(/^## Tools \((\d+) across (\d+) categories\)/m);

    it('exists in the expected format', () => {
      expect(headerMatch, 'Could not find "## Tools (N across M categories)" header').not.toBeNull();
    });

    it('total count matches PROFILE_TOOLS.operations.length', () => {
      const documented = Number(headerMatch![1]);
      expect(documented).toBe(PROFILE_TOOLS.operations.length);
    });

    it('category count matches the number of category rows in the table', () => {
      const documentedCategories = Number(headerMatch![2]);
      // Extract the table that immediately follows the "## Tools" header.
      const toolsSection = README.match(/^## Tools[^]*?(?=^## )/m);
      expect(toolsSection, 'Could not extract Tools section').not.toBeNull();
      // Count rows that look like: | **Category** | tools... |
      const categoryRows = toolsSection![0].match(/^\|\s*\*\*[^*]+\*\*\s*\|/gm) ?? [];
      expect(categoryRows.length).toBe(documentedCategories);
    });
  });

  describe('Tools-by-category table', () => {
    const toolsSection = README.match(/^## Tools[^]*?(?=^## )/m)?.[0] ?? '';
    const documentedTools = new Set<string>();
    for (const m of toolsSection.matchAll(/`(swsd_[a-z_]+)`/g)) {
      documentedTools.add(m[1]!);
    }

    const fullProfileTools = new Set<string>(PROFILE_TOOLS.operations);

    it('lists every tool registered in operations', () => {
      const missing = [...fullProfileTools].filter((t) => !documentedTools.has(t));
      expect(missing, `Tools missing from README "Tools" table: ${missing.join(', ')}`).toEqual([]);
    });

    it('does not list any tool that is not in operations', () => {
      const extra = [...documentedTools].filter((t) => !fullProfileTools.has(t));
      expect(extra, `README "Tools" table lists tools not registered in any profile: ${extra.join(', ')}`).toEqual([]);
    });
  });

  describe('Configuration tables', () => {
    // Parse with empty input to get all schema-level defaults.
    const defaults = EnvSchema.parse({}) as Record<string, unknown>;

    /**
     * Cases where we deliberately do NOT cross-check documented defaults:
     * - SWSD_TOKEN: no schema default; "Required" semantic varies by transport
     * - SWSD_ENABLE_EXTRAS / SWSD_ALLOWED_ORIGINS: optional CSV transforms;
     *   schema parses to [] but the docs correctly show em-dash for "unset"
     */
    const SKIP = new Set(['SWSD_TOKEN', 'SWSD_ENABLE_EXTRAS', 'SWSD_ALLOWED_ORIGINS', 'SWSD_TOOLS']);

    /**
     * Match a Configuration-table row in markdown:
     *   | `KEY` | `default` | notes |   ← preferred backtick-wrapped form
     *   | `KEY` | default   | notes |   ← bare-token form
     *   | `KEY` | _(empty)_ | notes |   ← italic placeholder
     */
    function findRowDefault(text: string, key: string): string | null {
      const m = text.match(new RegExp(`\\|\\s*\`${key}\`\\s*\\|\\s*\`?([^|\`]+?)\`?\\s*\\|`));
      return m ? m[1]!.trim() : null;
    }

    describe('README essentials', () => {
      // The README only documents the highest-signal vars; the rest live in
      // the docs-site configuration page (asserted in the next describe).
      for (const key of README_ESSENTIALS) {
        if (SKIP.has(key)) continue;
        const expected = defaults[key];
        if (expected === undefined) continue;
        it(`README default for ${key} matches EnvSchema default (${String(expected)})`, () => {
          const documented = findRowDefault(README, key);
          expect(documented, `Missing Configuration-table row for "${key}" in README.md`).not.toBeNull();
          expect(documented).toBe(String(expected));
        });
      }
    });

    describe('docs-site full reference', () => {
      // Every EnvSchema key (minus SKIP) must be documented in
      // docs-site/src/content/docs/configuration.md with a default matching
      // EnvSchema. This is the no-drift guarantee for the canonical reference.
      for (const key of Object.keys(EnvSchema.shape)) {
        if (SKIP.has(key)) continue;
        const expected = defaults[key];
        if (expected === undefined) continue;
        it(`docs-site default for ${key} matches EnvSchema default (${String(expected)})`, () => {
          const documented = findRowDefault(CONFIG_DOC, key);
          expect(
            documented,
            `Missing Configuration-table row for "${key}" in docs-site/src/content/docs/configuration.md`,
          ).not.toBeNull();
          expect(documented).toBe(String(expected));
        });
      }
    });

    it('documents the Windows companion app before Quick start', () => {
      const windows = README.match(/^## Windows companion app[\s\S]*?(?=^## Quick start)/m);
      expect(windows, 'Windows companion app section should precede Quick start').not.toBeNull();
      const section = windows![0];
      for (const heading of [
        '### Set up this PC',
        '### Connection and status',
        '### Tool guide',
        '### Custom profiles',
        '### Appearance',
        '### Updates, diagnostics, and release notes',
        '### Help and issue links',
      ]) {
        expect(section).toContain(heading);
      }
      expect(section).toContain('SWSD Setup');
      expect(section).toContain('Report a bug');
      expect(section).toContain('Request a feature');
      expect(section).toContain("What's new");
      expect(section).toContain('./docs-site/public/windows/setup.png');
      expect(section).toContain('./docs-site/public/windows/tools.png');
      expect(section).toContain('./docs-site/public/windows/profile-builder.png');
      expect(section).not.toMatch(/API token|Service Desk|Reset JSON Web Token|3\.3\.1|home-appearance|tool-search|import-error|whats-new\.png/i);
      expect(README).toContain('**Windows plugin setup:**');
      for (const image of [
        'docs-site/public/windows/setup.png',
        'docs-site/public/windows/tools.png',
        'docs-site/public/windows/profile-builder.png',
        'docs-site/public/windows/tool-search.png',
        'docs-site/public/windows/import-error.png',
        'docs-site/public/windows/whats-new.png',
      ]) {
        expect(readFileSync(resolve(image)).byteLength).toBeGreaterThan(10000);
      }
    });

    it('README links to the canonical docs-site configuration page', () => {
      // Defensive: if someone later removes the link out, the contract that
      // README intentionally trims to essentials breaks silently.
      expect(
        README.match(/mcp-swsd\.pages\.dev\/configuration/i),
        'README should link to https://mcp-swsd.pages.dev/configuration/ for the full env-var reference',
      ).not.toBeNull();
    });
  });
});
