import { unwrapRecord, wireId } from './recordShape.js';
import type { SwsdClient } from './client.js';
import type { z } from 'zod';
import type { AttachmentParentType } from '../schemas/attachment.js';

export type AttachmentCollection = z.infer<typeof AttachmentParentType>;

const parentKey: Record<AttachmentCollection, string> = {
  incidents: 'incident', problems: 'problem', changes: 'change', releases: 'release',
  solutions: 'solution', hardwares: 'hardware', other_assets: 'other_asset', configuration_items: 'configuration_item',
};

export function attachmentPath(id: number) {
  return `/attachments/${id}.json`;
}

export function parentAttachments(parent: Record<string, unknown>) {
  if (!Array.isArray(parent.attachments)) return undefined;
  const attachments = new Map<number, { id: number; name?: string }>();
  for (const value of parent.attachments as unknown[]) {
    const raw = unwrapRecord(value, 'attachment');
    const id = wireId(raw?.id);
    if (!raw || id === undefined || attachments.has(id)) return undefined;
    const name = raw.filename ?? raw.file_name ?? raw.name;
    attachments.set(id, { id, ...(typeof name === 'string' && { name }) });
  }
  return attachments;
}

export async function readAttachmentParent(client: SwsdClient, type: AttachmentCollection, id: number) {
  const { body } = await client.get(`/${type}/${id}.json`, { layout: 'long' }, undefined, { detail: true });
  const raw = unwrapRecord(body, parentKey[type]);
  return wireId(raw?.id) === id ? raw : undefined;
}
