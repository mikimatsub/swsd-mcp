import { describe, it, expect } from 'vitest';
import { PageWalk, PaginationIntegrityError, parseLinkHeader, extractPagination, withTotalScope } from '../../src/swsd/pagination.js';

function makeHeaders(init: Record<string, string>): Headers {
  const h = new Headers();
  for (const [k, v] of Object.entries(init)) h.set(k, v);
  return h;
}

function observe(walk: PageWalk, page: number, ids: number[], init: HeadersInit = {}, requestedSize = 25,
  path = '/incidents.json') {
  const headers = new Headers(init);
  const collection = new URL(path, 'https://pagination.invalid');
  let pagination;
  try {
    pagination = extractPagination(headers, page, requestedSize, ids.length, collection);
  } catch (error) {
    if (!(error instanceof PaginationIntegrityError)) throw error;
    pagination = { page, per_page: requestedSize, has_more: false, lastPage: undefined };
  }
  return walk.observe(page, { pagination, headers, collection }, ids.map(id => ({ id })));
}

describe('withTotalScope', () => {
  it.each([
    { local: false, server: false, scope: 'tenant', matched: 200 },
    { local: false, server: true, scope: 'filtered', matched: 200 },
    { local: true, server: false, scope: 'upstream', matched: null },
    { local: true, server: true, scope: 'upstream', matched: null },
  ])('keeps upstream totals honest for local=$local and server=$server', ({ local, server, scope, matched }) => {
    expect(withTotalScope({ page: 1, per_page: 25, total: 200, has_more: true }, local, server, 2))
      .toEqual({ page: 1, per_page: 25, total: 200, has_more: true, total_scope: scope, matched_total: matched });
  });

  it('can know complete local matches without an upstream total', () => {
    expect(withTotalScope({ page: 1, per_page: 25, has_more: false }, true, false, 0))
      .toMatchObject({ total_scope: 'unknown', matched_total: 0 });
  });

  it('keeps both totals unknown for an incomplete scan without a total header', () => {
    expect(withTotalScope({ page: 1, per_page: 25, has_more: true }, false, false, 25))
      .toMatchObject({ total_scope: 'unknown', matched_total: null });
  });
});

describe('parseLinkHeader', () => {
  it('parses single rel=next', () => {
    const m = parseLinkHeader('<https://api.example.com/incidents?page=2>; rel="next"');
    expect(m.get('next')).toBe('https://api.example.com/incidents?page=2');
  });

  it('parses multiple links', () => {
    const m = parseLinkHeader(
      '<https://api.example.com/incidents?page=2>; rel="next", <https://api.example.com/incidents?page=10>; rel="last"',
    );
    expect(m.get('next')).toBe('https://api.example.com/incidents?page=2');
    expect(m.get('last')).toBe('https://api.example.com/incidents?page=10');
  });

  it('handles missing or empty header', () => {
    expect(parseLinkHeader(null).size).toBe(0);
    expect(parseLinkHeader(undefined).size).toBe(0);
    expect(parseLinkHeader('').size).toBe(0);
  });

  it('parses unquoted rel values', () => {
    const m = parseLinkHeader('<https://example.com/?page=2>; rel=next');
    expect(m.get('next')).toBe('https://example.com/?page=2');
  });

  it('reads later parameters and keeps commas, semicolons and escaped quotes inside their values', () => {
    const header = String.raw`</incidents.json?page=2>; title="Quoted \"text\", <?page=99>; rel=last"; type="application/json"; REL="Next",
      <?page=3&tag=a,b>; type="application/json"; rel=last; rel=next, <?page=4>; anchor="/other.json"; rel=next`;
    expect([...parseLinkHeader(header)]).toEqual([
      ['next', '/incidents.json?page=2'], ['last', '?page=3&tag=a,b'],
    ]);
  });
});

describe('extractPagination', () => {
  it.each([
    { Link: '<?page=3>; rel="next", <?page=2>; rel="next"' },
    { Link: '<?page=2&page=3>; rel="next"' },
    { 'X-Current-Page': '2' },
  ])('R2-5 rejects conflicting direct pagination evidence %j', headers => {
    expect(() => extractPagination(new Headers(headers as HeadersInit), 1, 25, 1)).toThrow(PaginationIntegrityError);
  });

  it('R2-5 accepts an empty beyond-last page with consistent headers', () => {
    const headers = makeHeaders({ 'X-Current-Page': '3', 'X-Total-Pages': '2', 'X-Total-Count': '26',
      Link: '<?page=2>; rel="prev last"' });
    expect(extractPagination(headers, 3, 25, 0)).toMatchObject({ page: 3, total: 26, has_more: false });
  });

  it('uses X-Total-Count when present', () => {
    const h = makeHeaders({ 'X-Total-Count': '120' });
    const p = extractPagination(h, 1, 25, 25);
    expect(p.total).toBe(120);
    expect(p.has_more).toBe(true);
    expect(p.next_page).toBe(2);
  });

  it('uses Link header next when present (extracts page from URL)', () => {
    const h = makeHeaders({
      Link: '<https://api.example.com/incidents?page=3&per_page=25>; rel="next"',
    });
    const p = extractPagination(h, 2, 25, 25);
    expect(p.has_more).toBe(true);
    expect(p.next_page).toBe(3);
  });

  it('returns a candidate continuation for a short nonempty page without headers', () => {
    const h = makeHeaders({});
    const p = extractPagination(h, 1, 25, 10);
    expect(p).toMatchObject({ has_more: true, next_page: 2 });
  });

  it('returns has_more=true when full page returned without total', () => {
    const h = makeHeaders({});
    const p = extractPagination(h, 1, 25, 25);
    expect(p.has_more).toBe(true);
    expect(p.next_page).toBe(2);
  });

  it.each(['49', '50'])('retains a short-page continuation without the prior row count (total=%s)', total => {
    const h = makeHeaders({ 'X-Total-Count': total, 'X-Per-Page': '25' });
    expect(extractPagination(h, 2, 100, 24)).toMatchObject({ has_more: true, next_page: 3 });
  });

  it('keeps a continuation on a full count-only page when earlier pages may be short', () => {
    const h = makeHeaders({ 'X-Total-Count': '75', 'X-Per-Page': '25' });
    expect(extractPagination(h, 3, 25, 25)).toMatchObject({ has_more: true, next_page: 4 });
  });

  it('keeps a continuation when the count is unresolved and the effective size is unknown', () => {
    const h = makeHeaders({ 'X-Total-Count': '50' });
    expect(extractPagination(h, 2, 100, 25)).toMatchObject({ has_more: true, next_page: 3 });
  });

  it('flags an explicit continuation beyond the tool page limit', () => {
    const h = makeHeaders({ Link: '<?page=10001>; rel="next"' });
    const pagination = extractPagination(h, 10000, 25, 25);
    expect(pagination).toMatchObject({ has_more: false, page_limit_reached: true });
    expect(pagination.next_page).toBeUndefined();
  });

  it('honors a terminal Link relation even when prior row counts are unknown', () => {
    const h = makeHeaders({ 'X-Total-Count': '101', Link: '<?page=2>; rel="prev"' });
    expect(extractPagination(h, 3, 25, 1)).toMatchObject({ has_more: false, next_page: undefined });
  });

  it('stops after an empty count-only continuation request', () => {
    const h = makeHeaders({ 'X-Total-Count': '51' });
    expect(extractPagination(h, 4, 100, 0)).toMatchObject({ has_more: false, next_page: undefined });
  });

  it.each([2, 3])('rejects a nonempty numbered page %d beyond its count without next/last links', page => {
    const wire = { 'X-Total-Count': String(page - 1), 'X-Per-Page': '1', 'X-Current-Page': String(page) };
    expect(() => extractPagination(makeHeaders(wire), page, 1, 1)).toThrow(PaginationIntegrityError);
    expect(observe(new PageWalk(page), page, [21], wire, 1))
      .toMatchObject({ incomplete: true, nextPage: undefined, pagination: { total: undefined } });
    expect(extractPagination(makeHeaders(wire), page, 1, 0)).toMatchObject({ has_more: false, total: page - 1 });
  });

  it('uses confirmed earlier pages and actual rows rather than assuming full earlier pages', () => {
    const wire = { 'X-Total-Count': '4', 'X-Per-Page': '10', 'X-Current-Page': '3' };
    expect(extractPagination(makeHeaders(wire), 3, 10, 2)).toMatchObject({ has_more: false, total: 4 });
    const walk = new PageWalk(3);
    expect(observe(walk, 3, [21], wire, 10)).toMatchObject({ nextPage: 4, incomplete: false });
    expect(observe(walk, 4, [22], {}, 10)).toMatchObject({ nextPage: undefined, incomplete: false });
  });

  it('falls back to x-total when x-total-count is missing', () => {
    const h = makeHeaders({ 'X-Total': '7' });
    const p = extractPagination(h, 1, 25, 7);
    expect(p.total).toBe(7);
    expect(p.has_more).toBe(false);
  });
});

describe('PageWalk', () => {
  it('R2-5 never exposes a skipped continuation supplied by a client', () => {
    const pagination = { page: 1, per_page: 1, has_more: true, next_page: 3 };
    const observed = new PageWalk().observe(1, { pagination, headers: new Headers() }, [{ id: 1 }]);
    expect(observed).toMatchObject({ incomplete: true, nextPage: undefined,
      pagination: { has_more: false, next_page: undefined } });
  });

  it('reconciles the exact same-origin users alias after format normalization', () => {
    expect(observe(new PageWalk(), 1, [10], {
      'x-total-count': '1', 'x-total-pages': '1', 'x-current-page': '1', 'x-per-page': '100',
      link: '<https://pagination.invalid/setup/users.json?email=user%40example.com&page=1&per_page=100>; rel="first", ' +
        '<https://pagination.invalid/setup/users.json?email=user%40example.com&page=1&per_page=100>; rel="last"',
    }, 100, '/users.json')).toMatchObject({ complete: true, pagination: { total: 1 } });
  });

  it('accepts the zero sentinel only for a consistent empty first page', () => {
    const link = '</setup/users.json?page=0>; rel="first", </setup/users.json?page=0>; rel="prev"';
    expect(observe(new PageWalk(), 1, [], { 'x-total-count': '0', 'x-total-pages': '0', link }, 100, '/users.json'))
      .toMatchObject({ complete: true, pagination: { total: 0, has_more: false } });
    expect(observe(new PageWalk(), 1, [1], { link }, 100, '/users.json')).toMatchObject({ incomplete: true });
    expect(observe(new PageWalk(), 1, [], { link, 'x-total-count': '1' }, 100, '/users.json')).toMatchObject({ incomplete: true });
  });

  it('accepts the canonical empty last link and rejects it with records or a positive count', () => {
    const link = '<?page=1>; rel="first", <?page=0>; rel="last"';
    const headers = new Headers({ 'x-total-count': '0', 'x-total-pages': '0', 'x-current-page': '1', 'x-per-page': '25', link });
    expect(extractPagination(headers, 1, 25, 0)).toMatchObject({ page: 1, total: 0, has_more: false });
    headers.set('x-current-page', '2');
    expect(extractPagination(headers, 2, 25, 0)).toMatchObject({ page: 2, total: 0, has_more: false });
    headers.set('x-current-page', '1');
    expect(() => extractPagination(headers, 1, 25, 1)).toThrow(PaginationIntegrityError);
    headers.set('x-total-count', '1');
    headers.delete('x-per-page');
    expect(() => extractPagination(headers, 1, 25, 0)).toThrow(PaginationIntegrityError);
  });

  it('rejects a terminal deficit using the effective size and total retained by a partial-start walk', () => {
    const walk = new PageWalk(2);
    expect(observe(walk, 2, [3, 4], { 'x-total-count': '6', 'x-total-pages': '3', 'x-per-page': '2' }))
      .toMatchObject({ nextPage: 3, incomplete: false });
    expect(observe(walk, 3, [5])).toMatchObject({ incomplete: true, pagination: { total: undefined } });
  });

  it.each([
    { target: 'https://foreign.example.com/setup/users.json?page=1', rel: 'last' },
    { target: '/users/active.json?page=1', rel: 'last' },
    { target: '/setup/users.json?page=3', rel: 'next' },
    { target: '/setup/users.json?page=0', rel: 'next' },
    { target: '/setup/users.json?page=2', rel: 'last' },
  ])('still rejects a contradictory users link (%j)', ({ target, rel }) => {
    expect(observe(new PageWalk(), 1, [10], {
      'x-total-count': '1', 'x-total-pages': '1', link: `<${target}>; rel="${rel}"`,
    }, 100, '/users.json')).toMatchObject({ complete: false, incomplete: true });
  });

  it.each([
    { 'X-Total-Pages': '3', 'X-Per-Page': '1' },
    { 'X-Total-Count': '3', 'X-Per-Page': '1' },
    { Link: '<?page=2>; rel="next", <?page=3>; rel="last"', 'X-Per-Page': '1' },
  ])('retains advertised bounds after later pages omit %j', headers => {
    const walk = new PageWalk();
    expect(observe(walk, 1, [21], headers as HeadersInit)).toMatchObject({ nextPage: 2, complete: false });
    expect(observe(walk, 2, [22])).toMatchObject({ nextPage: 3, complete: false, pagination: { per_page: 1 } });
    expect(observe(walk, 3, [23])).toMatchObject({ nextPage: undefined, complete: true, distinct: 3 });
  });

  it('retains an effective size without treating a short page as terminal', () => {
    const walk = new PageWalk();
    expect(observe(walk, 1, [21, 22], { 'X-Per-Page': '2' }).nextPage).toBe(2);
    expect(observe(walk, 2, [23, 24]).nextPage).toBe(3);
    expect(observe(walk, 3, [25]).nextPage).toBe(4);
    expect(observe(walk, 4, []).complete).toBe(true);
  });

  it.each([26, 27])('follows a capped page with an explicit next link and reconciles total %s', total => {
    const walk = new PageWalk();
    const headers = { 'X-Total-Count': String(total), Link: '<?page=2>; rel="next"' };
    expect(observe(walk, 1, Array.from({ length: 24 }, (_, i) => i + 1), headers, 100))
      .toMatchObject({ nextPage: 2, incomplete: false });
    expect(observe(walk, 2, [25, 26], { Link: '<?page=1>; rel="prev"' }, 100))
      .toMatchObject({ distinct: 26, nextPage: undefined, complete: total === 26, incomplete: total !== 26 });
  });

  it.each([undefined, '<?page=3>; rel="next"'])('follows the advertised last page past a short middle page (%s)', link => {
    const walk = new PageWalk();
    const headers = { 'X-Per-Page': '3', 'X-Total-Pages': '3' };
    expect(observe(walk, 1, [21, 22, 23], headers).nextPage).toBe(2);
    expect(observe(walk, 2, [24, 25], link ? { Link: link } : {}))
      .toMatchObject({ nextPage: 3, incomplete: false });
    expect(observe(walk, 3, [26])).toMatchObject({ distinct: 6, complete: true });
  });

  it('uses the retained effective size for a headerless tail as wide as the request', () => {
    const walk = new PageWalk();
    expect(observe(walk, 1, Array.from({ length: 50 }, (_, i) => i + 1), { 'X-Per-Page': '50' }).nextPage).toBe(2);
    expect(observe(walk, 2, Array.from({ length: 25 }, (_, i) => i + 51)))
      .toMatchObject({ distinct: 75, nextPage: 3, complete: false, pagination: { per_page: 50 } });
    expect(observe(walk, 3, [])).toMatchObject({ complete: true, distinct: 75 });
  });

  it.each([
    { 'X-Total-Pages': '4' },
    { 'X-Total-Count': '4' },
    { 'X-Per-Page': '2' },
    { Link: '<?page=1>; rel="prev"' },
    { Link: '<https://mismatch.invalid/incidents.json?page=3>; rel="next"' },
    { Link: '<?page=4>; rel="next"' },
  ])('rejects a changed or discontinuous bound %j', headers => {
    const walk = new PageWalk();
    observe(walk, 1, [21], { 'X-Total-Pages': '3', 'X-Total-Count': '3', 'X-Per-Page': '1' });
    expect(observe(walk, 2, [22], headers as HeadersInit)).toMatchObject({ nextPage: undefined, incomplete: true, complete: false });
  });

  it('deduplicates verified IDs and keeps an advertised terminal page terminal', () => {
    const walk = new PageWalk();
    observe(walk, 1, [21], { 'X-Total-Pages': '2', 'X-Total-Count': '2', 'X-Per-Page': '1' });
    expect(observe(walk, 2, [21])).toMatchObject({ items: [], distinct: 1, incomplete: true, complete: false,
      pagination: { has_more: false, total: undefined } });
  });

  it('uses distinct IDs when a count-only walk starts at page one', () => {
    const walk = new PageWalk();
    expect(observe(walk, 1, [21, 21], { 'X-Total-Count': '3', 'X-Per-Page': '2' })).toMatchObject({ nextPage: 2 });
    expect(observe(walk, 2, [22])).toMatchObject({ distinct: 2, nextPage: 3 });
    expect(observe(walk, 3, [23])).toMatchObject({ distinct: 3, nextPage: undefined, incomplete: true });
  });

  it.each([true, false])('honors a consistent client-supplied has_more=%s', has_more => {
    const pagination = { page: 1, per_page: 1, total: has_more ? 2 : 1, has_more };
    expect(new PageWalk().observe(1, { pagination, headers: new Headers() }, [{ id: 21 }]).pagination)
      .toMatchObject({ has_more, next_page: has_more ? 2 : undefined });
  });

  it('does not clear conflicting rows on subsequent clean pages', () => {
    const walk = new PageWalk();
    const first = observe(walk, 1, [21, 21, 0], { 'X-Total-Pages': '2' });
    expect(first).toMatchObject({ items: [{ id: 21 }], nextPage: 2, incomplete: true });
    expect(observe(walk, 2, [22])).toMatchObject({ distinct: 2, incomplete: true, complete: false });
  });

  it.each([{ ids: [21] }, { ids: [21, 22, 23, 24] }])('enforces the row bounds of a restarted probe for $ids', ({ ids }) => {
    const walk = new PageWalk(1, { min: 2, max: 3 });
    const first = observe(walk, 1, ids);
    expect(first.nextPage === undefined ? first : observe(walk, 2, [])).toMatchObject({ incomplete: true, complete: false });
  });

  it('does not accept an empty page that was explicitly linked from the previous page', () => {
    const walk = new PageWalk();
    expect(observe(walk, 1, [21], { Link: '<?page=2>; rel="next"' }).nextPage).toBe(2);
    expect(observe(walk, 2, [])).toMatchObject({ incomplete: true, complete: false });
  });

  it('does not claim a complete walk when starting after page one', () => {
    expect(observe(new PageWalk(2), 2, [21], { 'X-Total-Pages': '2' }))
      .toMatchObject({ incomplete: false, complete: false });
  });

  it('uses the retained effective size and actual rows read in a walk from page two', () => {
    const walk = new PageWalk(2);
    expect(observe(walk, 2, [24, 25], { 'X-Total-Count': '7', 'X-Per-Page': '3' })).toMatchObject({ nextPage: 3 });
    expect(observe(walk, 3, [26])).toMatchObject({ nextPage: 4 });
    expect(observe(walk, 4, [27]).nextPage).toBe(5);
    expect(observe(walk, 5, [])).toMatchObject({
      nextPage: undefined, complete: false, incomplete: false, pagination: { has_more: false, total: 7 },
    });
  });

  it('rejects continuation when a retained count leaves no room for a promised page', () => {
    const walk = new PageWalk();
    expect(observe(walk, 1, [1], { 'x-total-count': '2' }).nextPage).toBe(2);
    expect(observe(walk, 2, [2], { Link: '<?page=3>; rel="next"' })).toMatchObject({ incomplete: true, nextPage: undefined });
  });

  it.each(['1', '51'])('withholds a total of %s when it cannot fit in two pages of up to 25', total => {
    expect(observe(new PageWalk(), 1, [21], { 'X-Total-Pages': '2', 'X-Total-Count': total, 'X-Per-Page': '25' }))
      .toMatchObject({ pagination: { total: undefined }, incomplete: true, complete: false });
  });
});
