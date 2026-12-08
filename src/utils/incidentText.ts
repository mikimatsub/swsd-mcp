import { parseFragment, type DefaultTreeAdapterTypes } from 'parse5';
import { MAX_QUERY_CHARS } from '../schemas/limits.js';
import { record } from '../swsd/recordShape.js';
import { InputError } from './idResolver.js';

const TEXT_BOUNDARIES = new Set([
  'address', 'article', 'aside', 'blockquote', 'br', 'dd', 'div', 'dl', 'dt', 'fieldset',
  'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header',
  'hr', 'li', 'main', 'nav', 'ol', 'p', 'pre', 'section', 'table', 'td', 'th', 'tr', 'ul',
]);
const HIDDEN_ELEMENTS = new Set(['script', 'style', 'template', 'noscript', 'title']);

export function plainDescription(row: Record<string, unknown>): string {
  if (typeof row.description_no_html === 'string') return row.description_no_html;
  if (typeof row.description !== 'string') return '';
  const stack: Array<DefaultTreeAdapterTypes.ChildNode | ' '> = parseFragment(row.description).childNodes.slice().reverse();
  const text: string[] = [];
  while (stack.length) {
    const node = stack.pop()!;
    if (node === ' ') text.push(node);
    else if ('value' in node) text.push(node.value);
    else if ('tagName' in node && !HIDDEN_ELEMENTS.has(node.tagName) && !node.attrs.some(attr => attr.name === 'hidden')) {
      if (TEXT_BOUNDARIES.has(node.tagName)) {
        text.push(' ');
        stack.push(' ');
      }
      for (let child = node.childNodes.length - 1; child >= 0; child--) stack.push(node.childNodes[child]!);
    }
  }
  return text.join('');
}

export function planIncidentText(query: string | undefined, mode: 'any' | 'all' = 'any', scoped: boolean) {
  const text = query?.trim();
  if (!text) return {};
  const terms = mode === 'all'
    ? text.replace(/"/g, ' ').split(/\s+/)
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
