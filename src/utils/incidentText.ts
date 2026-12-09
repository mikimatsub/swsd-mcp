import { parseFragment, type DefaultTreeAdapterTypes } from 'parse5';
import { MAX_QUERY_CHARS } from '../schemas/limits.js';
import { wireId } from '../swsd/recordShape.js';
import { InputError } from './idResolver.js';

const TEXT_BOUNDARIES = new Set([
  'address', 'article', 'aside', 'blockquote', 'br', 'dd', 'div', 'dl', 'dt', 'fieldset',
  'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header',
  'hr', 'li', 'main', 'nav', 'ol', 'p', 'pre', 'section', 'table', 'td', 'th', 'tr', 'ul',
]);
const HIDDEN_ELEMENTS = new Set(['script', 'style', 'template', 'noscript', 'title']);
const DISPLAY_OUTSIDE = new Set(['block', 'inline', 'run-in']);
const DISPLAY_INSIDE = new Set(['flow', 'flow-root', 'table', 'flex', 'grid', 'ruby', 'math']);
const DISPLAY_KEYWORDS = new Set([
  'none', 'contents', 'inline-block', 'inline-flex', 'inline-grid', 'inline-table',
  'table-row-group', 'table-header-group', 'table-footer-group', 'table-row', 'table-cell',
  'table-column-group', 'table-column', 'table-caption', 'ruby-base', 'ruby-text',
  'ruby-base-container', 'ruby-text-container', 'initial', 'inherit', 'unset', 'revert', 'revert-layer',
  '-webkit-box', '-webkit-inline-box',
]);

function isDisplayValue(value: string): boolean {
  if (DISPLAY_KEYWORDS.has(value)) return true;
  const words = value.split(/\s+/);
  const list = words.includes('list-item');
  const outside = words.filter(word => DISPLAY_OUTSIDE.has(word)).length;
  const inside = words.filter(word => list ? word === 'flow' || word === 'flow-root' : DISPLAY_INSIDE.has(word)).length;
  return inside <= 1 && outside <= 1 && words.length === outside + inside + Number(list);
}

function inlineDisplayNone(style: string): boolean {
  if (!/display/i.test(style)) return false;
  let declaration = '';
  let depth = 0;
  let hidden = false;
  let important = false;
  // Ignore semicolons inside strings, comments and nested CSS values.
  const tokens = `${style};`.matchAll(/(\/\*[\s\S]*?\*\/)|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\\.|[()[\]{};]|[^/\\'"()[\]{};]+|./gs);
  for (const [token, comment] of tokens) {
    if (token === ';' && depth === 0) {
      const display = /^\s*display\s*:\s*([\w-]+(?:\s+[\w-]+)*)(?:\s*!\s*(important))?\s*$/i.exec(declaration);
      const value = display?.[1]?.toLowerCase();
      if (value && isDisplayValue(value) && (!important || display?.[2])) {
        hidden = value === 'none';
        important = Boolean(display?.[2]);
      }
      declaration = '';
    } else {
      if (token === '(' || token === '[' || token === '{') depth++;
      if (token === ')' || token === ']' || token === '}') depth = Math.max(0, depth - 1);
      declaration += comment ? ' ' : token;
    }
  }
  return hidden;
}

export function hasDescriptionText(row: Record<string, unknown>): boolean {
  return typeof row.description_no_html === 'string' || typeof row.description === 'string' || row.description === null;
}

export function* descriptionText(row: Record<string, unknown>): Generator<string> {
  if (typeof row.description_no_html === 'string') yield row.description_no_html;
  if (typeof row.description !== 'string') return;
  const stack: Array<DefaultTreeAdapterTypes.ChildNode | ' '> = parseFragment(row.description).childNodes.slice().reverse();
  const text: string[] = [];
  while (stack.length) {
    const node = stack.pop()!;
    if (node === ' ') text.push(node);
    else if ('value' in node) text.push(node.value);
    else if ('tagName' in node && !HIDDEN_ELEMENTS.has(node.tagName) && !node.attrs.some(
      attr => attr.name === 'hidden' || (attr.name === 'style' && inlineDisplayNone(attr.value)),
    )) {
      if (TEXT_BOUNDARIES.has(node.tagName)) {
        text.push(' ');
        stack.push(' ');
      }
      for (let child = node.childNodes.length - 1; child >= 0; child--) stack.push(node.childNodes[child]!);
    }
  }
  yield text.join('');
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
  const match = (row: Record<string, unknown>): boolean | undefined => {
    const fields = [typeof row.name === 'string' ? row.name.toLowerCase() : '', String(wireId(row.number) ?? '')];
    let remaining = words.filter(word => !fields.some(field => field.includes(word)));
    const matched = () => mode === 'all' ? remaining.length === 0 : remaining.length < words.length;
    if (matched()) return true;
    for (const description of descriptionText(row)) {
      const text = description.toLowerCase();
      remaining = remaining.filter(word => !text.includes(word));
      if (matched()) return true;
    }
    return hasDescriptionText(row) && typeof row.name === 'string' ? false : undefined;
  };
  return { echo: { query: text, query_match: mode }, query: scoped ? undefined : expression, match: scoped ? match : undefined };
}
