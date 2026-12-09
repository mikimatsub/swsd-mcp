// Humanization follows the A3 design; metadata comes from actual server registration.
import { readFile, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

if (process.argv.includes('--help')) {
  console.log('Usage: node scripts/build-a3-catalog.mjs [server-dist-directory]\nDefaults to the installed companion runtime. Registers tools without calling handlers or an HTTP client.');
  process.exit(0);
}
const runtime = resolve(process.argv[2] ?? 'plugins/swsd/runtime/node_modules/swsd-mcp/dist');
const load = file => import(pathToFileURL(join(runtime, file)).href);
const [{ createMcpServer }, { registerTools }, { PROFILE_TOOLS }, { parseEnv }] = await Promise.all([
  load('mcp/server.js'), load('config/toolRegistry.js'), load('config/profiles.js'), load('config/env.js'),
]);
const token = randomBytes(32).toString('hex');
const completeProfile = Object.hasOwn(PROFILE_TOOLS, 'full') ? 'full' : 'operations';
const env = parseEnv({ SWSD_TOKEN: token, SWSD_PROFILE: completeProfile, SWSD_ENABLE_EXTRAS: '' });
const server = createMcpServer();
const client = new Proxy({}, { get() { throw new Error('Catalog generation must never call an HTTP client'); } });
let tools;
try {
  registerTools(server, { env, client, token, profile: env.SWSD_PROFILE, enabledTools: [] });
  tools = Object.entries(server._registeredTools).map(([name, metadata]) => ({
    name, description: metadata.description, annotations: metadata.annotations,
    profiles: [...new Set(Object.entries(PROFILE_TOOLS).filter(([, names]) => names.includes(name))
      .map(([profile]) => profile === 'full' ? 'operations' : profile))],
  })).sort((a, b) => a.name.localeCompare(b.name));
} finally { await server.close(); }
const areas = [
  ['Attachments', /^swsd_(get_incident|delete)_attachment$/],
  ['Incidents', /incident|sla_risk|ticket_stats|my_queue/], ['Problems', /problem/],
  ['Changes', /change(?!_catalog)|change_calendar/], ['Releases', /release/],
  ['Comments & tasks', /comment|task|time_track|log_time|attachment/], ['Knowledge', /solution/],
  ['Service catalog', /catalog|service_request/],
  ['Assets & CMDB', /hardware|mobile|printer|software|other_asset|configuration_item|warrant|risk/],
  ['Contracts & vendors', /contract|purchase|vendor/],
  ['Directory', /user|group|site|department|role|categor|me$/], ['Utilities', /./],
];
const special = { sla: 'SLA', cmdb: 'CMDB', swsd: 'SWSD', id: 'ID', jwt: 'JWT' };
const firstRuntime = {
  swsd_list_tasks: '3.6.0',
  swsd_link_records_to_incident: '3.6.0',
};
const unreleased = new Set(['swsd_delete_attachment']);
const examples = {
  swsd_list_my_incidents: 'Show my open P1 incidents',
  swsd_list_tasks: 'Show assigned tasks for alex@example.com',
  swsd_link_records_to_incident: 'Link change 264 to incident 60310',
  swsd_get_incident_attachment: 'Show me the screenshots and files on incident 60310',
  swsd_delete_attachment: 'Preview deleting attachment 42 from this incident',
  swsd_sla_risk: 'Which tickets are about to breach SLA today?',
  swsd_delete_incident: 'Preview deleting test incident 48213',
};
const shortOverrides = {
  swsd_list_my_incidents: 'Incidents assigned to you or requested by you',
  swsd_get_incident_attachment: 'View files and screenshots attached to a ticket',
  swsd_get_incident: 'Open one incident by ID',
  swsd_list_incidents: 'Search and browse incidents',
  swsd_list_tasks: 'Find a person’s assigned tasks across tickets',
  swsd_link_records_to_incident: 'Add record links to a ticket while preserving existing links',
  swsd_list_problems: 'Search and browse problems',
  swsd_ticket_stats: 'Counts for tickets created or updated in a date range',
  swsd_my_queue: 'Your work queue (or another assignee or group)',
  swsd_remove_group_member: 'Remove someone from a group after preview',
  swsd_add_record_comment: 'Add a public comment to a problem, change, or release',
  swsd_add_contract_item: 'Add a contract item. Remove items without IDs from the contract in SWSD',
  swsd_create_contract: 'Create a contract with a name and manufacturer',
  swsd_create_hardware_asset: 'Create a hardware asset with a name and serial number',
  swsd_create_purchase_order: 'Create a purchase order with a name, vendor, and buyer',
  swsd_create_vendor: 'Create a vendor with a name and vendor type',
  swsd_delete_group: 'Disable a group after preview. SWSD keeps its configuration item',
};
const catalog = tools.map(t => {
  const words = t.name.slice(5).split('_').map(w => special[w] ?? w).join(' ');
  const friendly = words[0].toUpperCase() + words.slice(1);
  const humanized = t.description.trim()
    .replace(/SolarWinds Service Desk/g, 'SWSD')
    .replace(/^DESTRUCTIVE\s*—\s*/i, '')
    .replace(/the authenticated user/gi, 'you')
    .replace(/numeric ID/gi, 'ID')
    .replace(/List (.+?) with structured filters and pagination/gi, 'Search and browse $1')
    .replace(/structured filters and pagination/gi, 'search and browse');
  const sentence = shortOverrides[t.name] ?? (t.name.startsWith('swsd_delete_')
    ? `Permanently delete this ${friendly.slice('Delete '.length).toLowerCase()} after preview`
    : humanized.split(/(?<=[.!?])\s/)[0].replace(/\.$/, ''));
  const short = sentence.length <= 90 ? sentence : sentence.slice(0, 87).replace(/\s\S*$/, '') + '…';
  // destructiveHint also marks edits. Only deletion/membership removal has the D badge.
  const kind = t.annotations.readOnlyHint ? 'read' : t.annotations.destructiveHint && /^swsd_(delete_|remove_group_member$)/.test(t.name) ? 'delete' : 'edit';
  return { ...t, ...(firstRuntime[t.name] && { minimumRuntimeVersion: firstRuntime[t.name] }),
    ...(unreleased.has(t.name) && { unreleased: true }),
    area: areas.find(([, rx]) => rx.test(t.name))[0], friendly, short, kind,
    example: examples[t.name] ?? (kind === 'delete' ? `Preview: ${friendly.toLowerCase()} in SWSD` : `${friendly} in SWSD`) };
});
const catalogPath = new URL('../plugins/swsd/assets/tool-catalog.json', import.meta.url);
const previous = JSON.parse(await readFile(catalogPath, 'utf8'));
for (const pending of previous) {
  if (pending.unreleased && unreleased.has(pending.name) && !catalog.some(tool => tool.name === pending.name)) catalog.push(pending);
}
catalog.sort((a, b) => a.name.localeCompare(b.name));
await writeFile(catalogPath, JSON.stringify(catalog, null, 2) + '\n');
console.log(`Wrote ${catalog.length} tools.`);
