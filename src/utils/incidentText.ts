import { MAX_QUERY_CHARS } from '../schemas/limits.js';
import { record } from '../swsd/recordShape.js';
import { InputError } from './idResolver.js';

const HTML_ENTITIES: Record<string, string> = {
  nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'",
};

function plainDescription(row: Record<string, unknown>): string {
  if (typeof row.description_no_html === 'string') return row.description_no_html;
  if (typeof row.description !== 'string') return '';
  return row.description
    .replace(/<!--[^]*?-->|<(script|style)\b[^>]*>[^]*?<\/\1\s*>/gi, ' ')
    .replace(/<\/?[a-z](?:"[^"]*"|'[^']*'|[^'">])*>/gi, ' ')
    .replace(/&(nbsp|amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);/gi, (_, entity: string) => {
      const key = entity.toLowerCase();
      if (!key.startsWith('#')) return HTML_ENTITIES[key] ?? ' ';
      const codePoint = key.startsWith('#x') ? Number.parseInt(key.slice(2), 16) : Number(key.slice(1));
      return codePoint > 0 && codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : ' ';
    });
}

export function planIncidentText(query: string | undefined, mode: 'any' | 'all' = 'any', scoped: boolean) {
  const text = query?.trim();
  if (!text) return {};
  const terms = mode === 'all'
    ? text.replace(/"/g, ' ').split(/\s+/).map(word => word.replace(/^'+|'+$/g, ''))
      .filter(word => word && !/^(and|or)$/i.test(word))
    : text.split(/\s+/);
  if (!terms.length) throw new InputError('Supply at least one search word for query_match=all.');
  const expression = mode === 'all' ? terms.join(' AND ') : text;
  if (!scoped && expression.length > MAX_QUERY_CHARS) {
    throw new InputError('The incident search expression exceeds 2,000 characters after adding AND. Shorten the query.');
  }
  const words = terms.map(word => word.toLowerCase());
  const match = (value: unknown) => {
    const row = record(value);
    if (!row) return false;
    const fields = [row.name, plainDescription(row), String(row.number ?? '')]
      .map(field => typeof field === 'string' ? field.toLowerCase() : '');
    const includes = (word: string) => fields.some(field => field.includes(word));
    return mode === 'all' ? words.every(includes) : words.some(includes);
  };
  return { echo: { query: text, query_match: mode }, query: scoped ? undefined : expression, match: scoped ? match : undefined };
}
