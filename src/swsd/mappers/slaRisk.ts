import { compareIncidentTimestamps, parseIncidentTimestamp, type IncidentTimestamp } from '../../utils/incidentTimestamp.js';
import { record, wireId } from '../recordShape.js';
import type { IncidentSlaViolation } from '../types.js';

export type SlaRiskLevel = 'breached' | 'critical' | 'warning' | 'ok' | 'no_due_date';

export interface SlaRiskResult {
  due_at: string | undefined;
  minutes_to_breach: number | undefined;
  risk: SlaRiskLevel;
  sla_violations: IncidentSlaViolation[];
}

export function readSlaViolations(value: unknown): IncidentSlaViolation[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap(row => {
    const entry = record(row);
    const name = typeof entry?.name === 'string' && entry.name.trim() ? entry.name : undefined;
    const violation_type = [entry?.violation_type, entry?.sla_type].find(
      (type): type is string => typeof type === 'string' && Boolean(type.trim()),
    );
    return name || violation_type || wireId(entry?.id) ? [{ name, violation_type }] : [];
  });
}

/** A readable overdue deadline or violation can independently establish a breach. */
export function readSlaEvidence(dueAt: unknown, rawViolations: unknown, now: IncidentTimestamp) {
  const deadline = parseIncidentTimestamp(dueAt);
  const overdue = deadline ? compareIncidentTimestamps(deadline, now) < 0
    : dueAt === null || dueAt === '' ? false : undefined;
  const violations = readSlaViolations(rawViolations);
  const violation = violations.length > 0 ? true
    : Array.isArray(rawViolations) && rawViolations.length === 0 ? false : undefined;
  return { deadline, overdue, violation, violations };
}

export function computeSlaRisk(
  dueAt: unknown,
  rawViolations: unknown,
  atRiskWithinHours: number,
  now: Date,
): SlaRiskResult | undefined {
  const { deadline, overdue, violation, violations } = readSlaEvidence(
    dueAt, rawViolations, parseIncidentTimestamp(now.toISOString())!,
  );
  const breached = overdue === true || violation === true;
  if (!breached && (overdue === undefined || violation === undefined)) return undefined;

  const due_at = deadline && typeof dueAt === 'string' ? dueAt : undefined;
  const diffMs = due_at === undefined ? undefined : Date.parse(due_at) - now.getTime();
  const minutes_to_breach = diffMs === undefined ? undefined : Math.round(diffMs / 60_000);
  const risk = breached ? 'breached'
    : diffMs === undefined ? 'no_due_date'
    : diffMs <= 4 * 3_600_000 ? 'critical'
    : diffMs <= atRiskWithinHours * 3_600_000 ? 'warning' : 'ok';
  return { due_at, minutes_to_breach, risk, sla_violations: violations };
}

/**
 * Sort incidents by SLA risk priority.
 *
 * Order: breached first (most overdue first), then critical/warning/ok by
 * minutes_to_breach ascending, no_due_date last.
 */
export function sortByRisk<T extends { minutes_to_breach?: number; risk: SlaRiskLevel }>(
  items: T[],
): T[] {
  const riskOrder: Record<SlaRiskLevel, number> = {
    breached: 0,
    critical: 1,
    warning: 2,
    ok: 3,
    no_due_date: 4,
  };

  return [...items].sort((a, b) => {
    const ra = riskOrder[a.risk];
    const rb = riskOrder[b.risk];
    if (ra !== rb) return ra - rb;

    if (a.risk === 'breached') {
      const ma = a.minutes_to_breach ?? 0;
      const mb = b.minutes_to_breach ?? 0;
      return ma - mb;
    }

    if (a.risk === 'no_due_date') return 0;

    const ma = a.minutes_to_breach ?? Number.MAX_SAFE_INTEGER;
    const mb = b.minutes_to_breach ?? Number.MAX_SAFE_INTEGER;
    return ma - mb;
  });
}
