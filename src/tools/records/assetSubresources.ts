import { PaginationParams } from '../../schemas/common.js';
import { InputError } from '../../utils/idResolver.js';
import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { ToolContext } from '../../config/toolRegistry.js';
import { IsoDateOrDateTimeInput, MAX_LABEL_CHARS } from '../../schemas/limits.js';
import { structuredResult } from '../../mcp/output.js';
import { toolError } from '../../mcp/errors.js';
import { mapSwsdError } from '../../swsd/errors.js';
import { toGenericRecordDetail } from '../../swsd/mappers/record.js';
import { PageWalk } from '../../swsd/pagination.js';
import { unwrapRecord, wireId } from '../../swsd/recordShape.js';
import { findListItem } from '../../swsd/list-helper.js';
import { compareIncidentTimestamps, parseIncidentTimestamp } from '../../utils/incidentTimestamp.js';
import { SafeDeleteInput } from '../shared/safeDelete.js';
import { checkWriteMode } from '../shared/writeMode.js';
import { acknowledgedWrite, isWriteAcknowledgement, mutationRecord, readWriteDetail, unresolvedWrite, unverifiedWrite, verifiedWriteResult, verifyWrite, writeDateFields } from '../shared/writeResult.js';

const InternalId = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const Label = z.string().min(1).max(MAX_LABEL_CHARS);
const HardwareInput = z.object({ hardware_id: InternalId.describe('Internal hardware asset ID.') });
const WarrantyRefInput = HardwareInput.extend({ warranty_id: InternalId.describe('Internal warranty ID.') });
const ContractInput = z.object({ contract_id: InternalId.describe('Internal contract ID.') });
const WarrantyFields = z.object({
  service: Label,
  provider: Label.optional(),
  start_date: IsoDateOrDateTimeInput.optional(),
  end_date: IsoDateOrDateTimeInput.optional(),
  status: Label.optional(),
});
const ItemFields = z.object({
  name: Label,
  version: z.string().max(MAX_LABEL_CHARS).optional(),
  tag: z.string().max(MAX_LABEL_CHARS).optional(),
  quantity: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional()
    .describe('Item quantity; sent to SWSD as `qty`.'),
});
const Confirmation = SafeDeleteInput.pick({ confirm: true, confirm_id: true });

const SUBRESOURCES = {
  warranty: {
    kind: 'hardware warranty', stem: 'hardware_warranty', root: 'warranty',
    parent: 'hardware_id', child: 'warranty_id', collection: 'hardwares', children: 'warranties',
    add: HardwareInput.extend(WarrantyFields.shape),
    update: WarrantyRefInput.extend(WarrantyFields.partial().shape),
    delete: WarrantyRefInput.extend(Confirmation.shape),
    fields: Object.keys(WarrantyFields.shape), identity: ['service', 'provider'],
  },
} as const;

type Subresource = typeof SUBRESOURCES[keyof typeof SUBRESOURCES];

function unwrap(raw: unknown, root: string): unknown {
  return raw && typeof raw === 'object' && root in raw
    ? (raw as Record<string, unknown>)[root]
    : raw;
}

function readRecord(raw: unknown, root: string) {
  const record = toGenericRecordDetail(unwrapRecord(raw, root));
  return record && Number.isSafeInteger(record.id) && record.id > 0 ? record : null;
}

function collectionPath(cfg: Subresource, parentId: number): string {
  return '/' + cfg.collection + '/' + String(parentId) + '/' + cfg.children;
}

export function registerListHardwareWarranties(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'swsd_list_hardware_warranties',
    {
      description: 'List a page of warranties for an SWSD hardware asset by internal hardware_id.',
      inputSchema: HardwareInput.extend(PaginationParams.shape),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true, idempotentHint: true },
    },
    async (input) => {
      try {
        const path = collectionPath(SUBRESOURCES.warranty, input.hardware_id) + '.json';
        const response = await ctx.client.get<unknown>(path, { page: input.page, per_page: input.per_page }, 'warranties');
        const rows = unwrap(response.body, 'warranties');
        if (!Array.isArray(rows)) return toolError('Could not parse hardware warranties response from SWSD.');
        const mapped = rows.map(row => readRecord(row, 'warranty'));
        if (mapped.some(row => row === null)) return toolError('Could not parse hardware warranties response from SWSD.');
        const observed = new PageWalk(input.page).observe(input.page, response, mapped);
        if (observed.incomplete) {
          return toolError('Could not verify hardware warranties because SWSD returned inconsistent records or pagination.');
        }
        const { items: warranties, pagination } = observed;
        return structuredResult(
          { hardware_id: input.hardware_id, warranties, pagination },
          'Returned ' + String(warranties.length) + ' warranties for hardware ' + String(input.hardware_id) + '.',
        );
      } catch (err) {
        return mapSwsdError(err);
      }
    },
  );
}

function registerSubresourceWrite(server: McpServer, ctx: ToolContext, cfg: Subresource, update: boolean): void {
  server.registerTool(
    'swsd_' + (update ? 'update_' : 'add_') + cfg.stem,
    {
      description:
        (update ? 'Update an SWSD ' : 'Add an SWSD ') + cfg.kind + '. Requires internal ' + cfg.parent +
        (update ? ' and ' + cfg.child + '. Only provided fields are sent. ' : '. Required: ' + cfg.fields[0] + '. ') +
        'WRITE — honors SWSD_WRITE_MODE and does not retry on transient failure.',
      inputSchema: update ? cfg.update : cfg.add,
      annotations: { readOnlyHint: false, destructiveHint: update, openWorldHint: true, idempotentHint: false },
    },
    async (input: Record<string, unknown>) => {
      try {
        const fields: Record<string, unknown> = {};
        for (const key of cfg.fields) {
          if (input[key] !== undefined) fields[key] = input[key];
        }
        const changed = cfg.fields.filter((key) => input[key] !== undefined);
        if (update && changed.length === 0) {
          return toolError('No fields to update — provide at least one field besides the parent and child IDs.');
        }
        const payload = { [cfg.root]: fields };
        const path = collectionPath(cfg, input[cfg.parent] as number) +
          (update ? '/' + String(input[cfg.child]) : '') + '.json';
        const gated = checkWriteMode(ctx, {
          method: update ? 'PUT' : 'POST', path, body: payload,
          action: (update ? 'update ' : 'add ') + cfg.kind,
        });
        if (gated) return gated;
        const response = update ? await ctx.client.put(path, payload) : await ctx.client.post(path, payload);
        const map = (raw: unknown) => readRecord(raw, cfg.root);
        if (update && !map(response.body) && !isWriteAcknowledgement(response)) {
          return unresolvedWrite(response, `updated-${cfg.root}`, `${cfg.kind} update accepted`);
        }
        const parentId = input[cfg.parent] as number;
        const receipt = unwrapRecord(response.body, cfg.root);
        const childId = update ? wireId(input[cfg.child]) : wireId(receipt?.id);
        const requested = update ? fields : writeDateFields(fields);
        let record;
        let evidence;
        if (childId !== undefined && Object.keys(requested).length) {
          evidence = await verifyWrite(response, cfg.root, childId, requested, async () =>
            (await findListItem(ctx.client, collectionPath(cfg, parentId) + '.json',
              cfg.children, cfg.root, childId, map)).item);
          const unverified = unverifiedWrite(response, cfg.kind, { [cfg.parent]: parentId, [cfg.child]: childId }, evidence,
            update ? 'update' : 'creation', { id: childId, number: wireId(receipt?.number) });
          if (unverified) return unverified;
          record = map(evidence!.raw);
        } else {
          record = await mutationRecord(response, cfg.root, map);
        }
        if (!record) return unresolvedWrite(response, `${update ? 'updated' : 'created'}-${cfg.root}`,
          `${cfg.kind} ${update ? 'update' : 'creation'} accepted`);
        return verifiedWriteResult(
          { [cfg.root]: record, ...(update ? { changed_fields: changed } : {}) },
          (update ? 'Updated ' : 'Added ') + cfg.kind + ' ' + String(record.id) +
            (update ? ' (' + changed.join(', ') + ').' : '.'),
          evidence,
        );
      } catch (err) {
        return mapSwsdError(err);
      }
    },
  );
}

async function findWarranty(ctx: ToolContext, path: string, id: number) {
  const walk = new PageWalk();
  for (let page = 1; page <= 20; page++) {
    const response = await ctx.client.get<unknown>(path, page === 1 ? undefined : { page }, 'warranties');
    const rows = unwrap(response.body, 'warranties');
    if (!Array.isArray(rows)) throw new InputError('Could not verify the SWSD warranty list.');
    const observed = walk.observe(page, response, rows.map(row => readRecord(row, 'warranty')));
    if (observed.incomplete) break;
    const found = observed.items.find(row => row.id === id);
    if (found || observed.complete) return found;
    if (observed.nextPage === undefined) break;
  }
  throw new InputError('Could not verify the warranty within the pagination limit.');
}

function registerSubresourceDelete(server: McpServer, ctx: ToolContext, cfg: typeof SUBRESOURCES.warranty): void {
  server.registerTool(
    'swsd_delete_' + cfg.stem,
    {
      description:
        'DESTRUCTIVE — delete an SWSD ' + cfg.kind + '. Requires internal ' + cfg.parent + ' and ' + cfg.child + '. ' +
        'First call without confirmation to preview the record from its parent. Ask the user to confirm, ' +
        'then re-call with confirm:true and confirm_id equal to the previewed child id. ' +
        'Dry-run mode always previews; disabled mode blocks. Does not retry DELETE requests.',
      inputSchema: cfg.delete,
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true, idempotentHint: true },
    },
    async (input: Record<string, unknown>) => {
      try {
        const parentId = input[cfg.parent] as number;
        const id = input[cfg.child] as number;
        const request = { method: 'DELETE' as const, path: collectionPath(cfg, parentId) + '/' + String(id) + '.json' };
        // Follow safeDelete: disabled blocks before any lookup, and dry-run always previews.
        const gated = checkWriteMode(ctx, { ...request, action: 'delete ' + cfg.kind + ' ' + String(id) });
        if (gated?.isError) return gated;
        const found = await findWarranty(ctx, collectionPath(cfg, parentId) + '.json', id);
        if (!found) return toolError('Not found: ' + cfg.kind + ' ' + String(id) + '. No DELETE request was sent.');
        const record: Record<string, unknown> = { id, [cfg.parent]: parentId };
        // Only identity fields are exposed, never the raw record, parent, or headers.
        for (const key of cfg.identity) record[key] = typeof found[key] === 'string' ? found[key] : null;
        if (gated || input.confirm !== true || input.confirm_id !== id) {
          const hint = 'Ask the user to confirm deletion of this ' + cfg.kind +
            ', then re-call with confirm:true and confirm_id:' + String(id) + ' (the internal child id).';
          return structuredResult(
            {
              ...(gated ? { dry_run: true } : { confirmation_required: true }),
              would_delete: record, request, hint,
            },
            (gated ? 'Dry run' : 'Confirmation required') + ': would delete ' + cfg.kind + ' ' + String(id) +
              '. No DELETE request was sent. ' + hint,
          );
        }
        await ctx.client.delete(request.path);
        return structuredResult(
          { deleted: true, record, request },
          'Deleted ' + cfg.kind + ' ' + String(id) + '.',
        );
      } catch (err) {
        return mapSwsdError(err);
      }
    },
  );
}

export const registerAddHardwareWarranty = (server: McpServer, ctx: ToolContext): void =>
  registerSubresourceWrite(server, ctx, SUBRESOURCES.warranty, false);
export const registerUpdateHardwareWarranty = (server: McpServer, ctx: ToolContext): void =>
  registerSubresourceWrite(server, ctx, SUBRESOURCES.warranty, true);
export const registerDeleteHardwareWarranty = (server: McpServer, ctx: ToolContext): void =>
  registerSubresourceDelete(server, ctx, SUBRESOURCES.warranty);

function contractItemQuantity(item: Record<string, unknown>) {
  const raw = item.quantity ?? item.qty;
  if (raw == null) return null;
  const quantity = typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : raw;
  return typeof quantity === 'number' && Number.isSafeInteger(quantity) && quantity >= 0 ? quantity : undefined;
}

type ContractItem = Record<string, unknown>;

function matchesContractItemFields(left: ContractItem, right: ContractItem) {
  const quantity = contractItemQuantity(left);
  return left.name === right.name && (left.version ?? null) === (right.version ?? null) &&
    (left.tag ?? null) === (right.tag ?? null) && quantity !== undefined && quantity === contractItemQuantity(right);
}

function matchesContractItemTimestamp(expected: unknown, actual: unknown) {
  const left = parseIncidentTimestamp(expected);
  const right = parseIncidentTimestamp(actual);
  if (!left || !right || typeof expected !== 'string' || typeof actual !== 'string') return false;
  if (expected.length === 10) return expected === actual.slice(0, 10);
  return actual.length > 10 && compareIncidentTimestamps(left, right) === 0;
}

function matchesContractItemReceipt(created: ContractItem, stored: ContractItem) {
  const createdId = wireId(created.id);
  const storedId = wireId(stored.id);
  return (createdId === undefined || storedId === undefined || createdId === storedId) &&
    (created.created_at == null || matchesContractItemTimestamp(created.created_at, stored.created_at));
}

function sameContractItemCreation(before: ContractItem, after: ContractItem) {
  const beforeId = wireId(before.id);
  const afterId = wireId(after.id);
  if (beforeId !== undefined && afterId !== undefined) return beforeId === afterId;
  return before.created_at == null ? after.created_at == null
    : matchesContractItemTimestamp(before.created_at, after.created_at);
}

async function readContractItems(client: ToolContext['client'], path: string, id: number) {
  const body = await readWriteDetail(client, path).catch(() => undefined);
  const contract = unwrapRecord(body, 'contract');
  if (wireId(contract?.id) !== id || !Array.isArray(contract?.items)) return undefined;
  const items: ContractItem[] = [];
  const ids = new Set<number>();
  for (const row of contract.items as unknown[]) {
    const item = unwrapRecord(row, 'item');
    if (!item || typeof item.name !== 'string' || contractItemQuantity(item) === undefined ||
        (item.version != null && typeof item.version !== 'string') || (item.tag != null && typeof item.tag !== 'string')) return undefined;
    const itemId = wireId(item.id);
    if (itemId !== undefined) {
      if (ids.has(itemId)) return undefined;
      ids.add(itemId);
    }
    items.push(item);
  }
  return items;
}

function addedContractItem(before: ContractItem[], after: ContractItem[]) {
  if (after.length !== before.length + 1) return undefined;
  // Account for one occurrence of each previous item, including ID-less duplicates.
  const added = [...after];
  for (const previous of before) {
    const previousId = wireId(previous.id);
    const index = added.findIndex(item => {
      const itemId = wireId(item.id);
      if (previousId !== undefined && itemId !== undefined) return previousId === itemId;
      return matchesContractItemFields(previous, item) && sameContractItemCreation(previous, item);
    });
    if (index === -1) return undefined;
    added.splice(index, 1);
  }
  return added[0];
}

const contractItemRemovalNote = 'SWSD exposes no item ID for this item. To remove it, edit or delete the contract in SWSD.';
const contractItemClockSkewMs = 2 * 60 * 1_000;

function hasRecentContractItemCreation(created: Record<string, unknown>, stored: Record<string, unknown>, requestStartedAt: number) {
  const timestamp = created.created_at ?? stored.created_at;
  return typeof timestamp === 'string' && timestamp.length > 10 && parseIncidentTimestamp(timestamp) !== undefined &&
    Date.parse(timestamp) >= requestStartedAt - contractItemClockSkewMs;
}

export function registerAddContractItem(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'swsd_add_contract_item',
    {
      description: 'Add an SWSD contract item. Requires internal contract_id and name. ' +
        'Verifies the stored item by reading the contract. When SWSD exposes no item ID, remove the item by editing or deleting the contract in SWSD. ' +
        'WRITE — honors SWSD_WRITE_MODE and does not retry on transient failure.',
      inputSchema: ContractInput.extend(ItemFields.shape),
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true, idempotentHint: false },
    },
    async ({ contract_id, quantity, ...fields }) => {
      const parentPath = `/contracts/${contract_id}.json`;
      const path = `/contracts/${contract_id}/items.json`;
      const payload = { item: { ...fields, ...(quantity === undefined ? {} : { qty: quantity }) } };
      const gated = checkWriteMode(ctx, { method: 'POST', path, body: payload, action: 'add contract item' });
      if (gated) return gated;
      try {
        const before = await readContractItems(ctx.client, parentPath, contract_id);
        const requestStartedAt = Date.now();
        const response = await ctx.client.post(path, payload);
        const created = unwrapRecord(response.body, 'item');
        const id = wireId(created?.id);
        const unverified = () => acknowledgedWrite(response.status,
          id === undefined ? 'Contract item creation accepted' : `SWSD accepted the add request for item ${id} on contract ${contract_id}`,
          { contract_id, ...(id !== undefined && { item_id: id, id }) },
          'Check the contract in SWSD before repeating the operation.');
        if (!created || created.name !== fields.name ||
            (fields.version !== undefined && (created.version ?? '') !== fields.version) ||
            (fields.tag !== undefined && (created.tag ?? '') !== fields.tag) ||
            (quantity !== undefined && contractItemQuantity(created) !== quantity)) return unverified();

        const after = await readContractItems(ctx.client, parentPath, contract_id);
        if (!before || !after) return unverified();
        const previousIds = new Set(before.map(item => wireId(item.id)).filter(itemId => itemId !== undefined));
        if (id !== undefined && previousIds.has(id)) return unverified();
        // Use the checked receipt to account for defaults SWSD supplies for omitted fields.
        const matches = after.filter(item => {
          const itemId = wireId(item.id);
          return (itemId === undefined || !previousIds.has(itemId)) &&
            matchesContractItemFields(created, item) && matchesContractItemReceipt(created, item);
        });
        const recent = matches.filter(item =>
          hasRecentContractItemCreation(created, item, requestStartedAt) &&
          !before.some(previous => sameContractItemCreation(previous, item)));
        const item = recent.length === 1 ? recent[0] : addedContractItem(before, after);
        if (!item || !matches.includes(item)) return unverified();

        const itemId = wireId(item.id);
        const note = itemId === undefined ? contractItemRemovalNote : undefined;
        return structuredResult(
          { item: itemId === undefined ? item : { ...item, id: itemId }, verified: true, ...(note ? { note } : {}) },
          `Added and verified contract item ${fields.name}.${note ? ` ${note}` : ''}`,
        );
      } catch (err) {
        return mapSwsdError(err);
      }
    },
  );
}
