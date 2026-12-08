import type { CallToolResult } from '@modelcontextprotocol/server';
import { redactValue } from '../utils/secrets.js';

export function structuredResult<T extends Record<string, unknown>>(
  structured: T,
  summaryText: string,
  meta?: CallToolResult['_meta'],
): CallToolResult {
  return {
    content: [{ type: 'text', text: redactValue(summaryText) }],
    structuredContent: redactValue(structured),
    ...(meta && { _meta: redactValue(meta) }),
  };
}

export function textResult(text: string): CallToolResult {
  return {
    content: [{ type: 'text', text: redactValue(text) }],
  };
}
