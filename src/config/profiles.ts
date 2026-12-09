import type { ProfileName } from './env.js';

const READ_BASE = [
  'swsd_get_server_info',
  'swsd_health_check',
  'swsd_get_me',
  'swsd_list_incidents',
  'swsd_list_my_incidents',
  'swsd_sla_risk',
  'swsd_ticket_stats',
  'swsd_my_queue',
  'swsd_get_incident',
  'swsd_get_incident_attachment',
  'swsd_list_incident_comments',
  'swsd_list_categories',
  'swsd_list_users',
  'swsd_get_user',
  'swsd_get_category',
  'swsd_list_catalog_items',
  'swsd_get_catalog_item',
] as const;

const TIME_AND_ATTACHMENT_TOOLS = [
  'swsd_list_time_tracks',
  'swsd_log_time',
  'swsd_update_time_track',
  'swsd_upload_attachment',
] as const;

const OPERATIONS_RECORD_TOOLS = [
  'swsd_add_record_comment',
  'swsd_create_record_task',
  'swsd_list_changes',
  'swsd_get_change',
  'swsd_create_change',
  'swsd_update_change',
  'swsd_list_releases',
  'swsd_get_release',
  'swsd_create_release',
  'swsd_update_release',
  'swsd_list_hardware_assets',
  'swsd_get_hardware_asset',
  'swsd_list_hardware_warranties',
  'swsd_list_mobile_devices',
  'swsd_get_mobile_device',
  'swsd_list_printers',
  'swsd_get_printer',
  'swsd_list_software_assets',
  'swsd_get_software_asset',
  'swsd_list_other_assets',
  'swsd_get_other_asset',
  'swsd_list_configuration_items',
  'swsd_get_configuration_item',
  'swsd_list_contracts',
  'swsd_get_contract',
  'swsd_list_change_catalogs',
  'swsd_get_change_catalog',
  'swsd_list_purchase_orders',
  'swsd_get_purchase_order',
  'swsd_list_vendors',
  'swsd_get_vendor',
  'swsd_list_risks',
] as const;

const DIRECTORY_WRITE_TOOLS = [
  'swsd_create_user',
  'swsd_update_user',
  'swsd_create_group',
  'swsd_update_group',
  'swsd_create_site',
  'swsd_update_site',
  'swsd_create_department',
  'swsd_update_department',
  'swsd_create_category',
  'swsd_update_category',
  'swsd_create_role',
  'swsd_update_role',
  'swsd_add_group_member',
] as const;

const ASSET_WRITE_TOOLS = [
  'swsd_create_hardware_asset',
  'swsd_update_hardware_asset',
  'swsd_create_mobile_device',
  'swsd_update_mobile_device',
  'swsd_create_other_asset',
  'swsd_update_other_asset',
  'swsd_create_configuration_item',
  'swsd_update_configuration_item',
  'swsd_update_printer',
] as const;

const ASSET_SUBRESOURCE_WRITE_TOOLS = [
  'swsd_add_hardware_warranty',
  'swsd_update_hardware_warranty',
  'swsd_add_contract_item',
] as const;

const PROCUREMENT_WRITE_TOOLS = [
  'swsd_create_contract',
  'swsd_update_contract',
  'swsd_create_purchase_order',
  'swsd_update_purchase_order',
  'swsd_create_vendor',
  'swsd_update_vendor',
  'swsd_create_catalog_item',
  'swsd_update_catalog_item',
  'swsd_create_change_catalog',
  'swsd_update_change_catalog',
] as const;

const DELETE_TOOLS = [
  'swsd_delete_comment',
  'swsd_delete_task',
  'swsd_delete_time_track',
  'swsd_delete_hardware_warranty',
  'swsd_delete_contract',
  'swsd_delete_purchase_order',
  'swsd_delete_vendor',
  'swsd_delete_catalog_item',
  'swsd_delete_change_catalog',
  'swsd_delete_hardware_asset',
  'swsd_delete_mobile_device',
  'swsd_delete_other_asset',
  'swsd_delete_configuration_item',
  'swsd_delete_incident',
  'swsd_delete_attachment',
  'swsd_delete_problem',
  'swsd_delete_change',
  'swsd_delete_release',
  'swsd_delete_solution',
  'swsd_delete_user',
  'swsd_delete_group',
  'swsd_delete_site',
  'swsd_delete_department',
  'swsd_delete_category',
  'swsd_delete_role',
  'swsd_remove_group_member',
] as const;

const AGENT_TOOLS = [
  ...READ_BASE,
  'swsd_change_calendar',
  'swsd_add_incident_comment',
  'swsd_update_comment',
  'swsd_create_incident',
  'swsd_update_incident',
  'swsd_assign_incident',
  'swsd_update_incident_state',
  'swsd_link_solution_to_incident',
  'swsd_link_records_to_incident',
  // Service catalog WRITE — submit a catalog request as an SR-flagged incident
  'swsd_create_service_request',
  'swsd_list_sites',
  'swsd_list_departments',
  'swsd_list_groups',
  'swsd_list_roles',
  'swsd_get_role',
  // Directory get-by-id lookups (user + category are in READ_BASE)
  'swsd_get_group',
  'swsd_get_site',
  'swsd_get_department',
  // Solution reads — agents often check the KB while triaging
  'swsd_search_solutions',
  'swsd_get_solution',
  // Custom-field schema introspection (validate before writing)
  'swsd_describe_custom_fields',
  // Audit log lookup — "who changed this ticket and when?"
  'swsd_get_record_audits',
  // Sub-task workflow — list/create/mark-complete inline-only sub-tasks
  'swsd_list_incident_tasks',
  'swsd_list_tasks',
  'swsd_create_incident_task',
  'swsd_update_task_state',
  'swsd_update_task',
  // Problem records — list/get/create lets agents promote recurring
  // incidents to a problem record for root-cause investigation.
  'swsd_list_problems',
  'swsd_list_record_comments',
  'swsd_list_record_tasks',
  'swsd_get_problem',
  'swsd_create_problem',
  'swsd_update_problem',
  // Work-log and evidence workflow for active ticket handling.
  ...TIME_AND_ATTACHMENT_TOOLS,
] as const;

export const PROFILE_TOOLS = {
  triage: [
    ...READ_BASE,
    'swsd_add_incident_comment',
    // Sub-task visibility helps triagers see open work without escalating
    'swsd_list_incident_tasks',
    'swsd_list_tasks',
    // Read-only problem visibility — surface root-cause records without
    // granting promote/create rights to first-line support.
    'swsd_list_problems',
    'swsd_list_record_comments',
    'swsd_list_record_tasks',
  ],
  agent: AGENT_TOOLS,
  operations: [...new Set([...AGENT_TOOLS, ...OPERATIONS_RECORD_TOOLS, ...DIRECTORY_WRITE_TOOLS, ...ASSET_WRITE_TOOLS, ...ASSET_SUBRESOURCE_WRITE_TOOLS, ...PROCUREMENT_WRITE_TOOLS, ...DELETE_TOOLS, 'swsd_create_solution', 'swsd_update_solution'])],
  knowledge: [
    'swsd_get_server_info',
    'swsd_health_check',
    'swsd_get_me',
    'swsd_list_incidents',
    'swsd_list_my_incidents',
    'swsd_get_incident',
    'swsd_list_categories',
    'swsd_get_category',
    'swsd_list_users',
    'swsd_get_user',
    'swsd_list_catalog_items',
    'swsd_get_catalog_item',
    // Full solution CRUD for KB authors
    'swsd_search_solutions',
    'swsd_get_solution',
    'swsd_create_solution',
    'swsd_update_solution',
    'swsd_describe_custom_fields',
  ],
} as const satisfies Record<Exclude<ProfileName, 'custom'>, readonly string[]>;
