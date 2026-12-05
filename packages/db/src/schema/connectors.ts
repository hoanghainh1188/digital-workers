import {
  foreignKey,
  index,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { tasks } from './tasks.ts';
import { companies, members } from './tenancy.ts';
import { workers } from './workers.ts';

/**
 * Connectors (change add-connector-google-sheets, design D2, D4, D8). Every table has
 * company_id NOT NULL, RLS ENABLE + FORCE and composite foreign keys so a row never points at
 * another company's row.
 */

export const connectorStatus = pgEnum('connector_status', ['active', 'needs_check']);
/** Cumulative: `draft` includes `read`, `write` includes both (0.2 #209). */
export const grantLevel = pgEnum('grant_level', ['read', 'draft', 'write']);

const createdAt = timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

/** At most one connection per connector per company (0.2 #208). */
export const connectorConnections = pgTable(
  'connector_connections',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    connectorKey: text('connector_key').notNull(),
    status: connectorStatus('status').notNull().default('active'),
    /** `seal(credentials JSON, 'connector:<id>')` — never returned, never logged (D2). */
    credentialsSealed: text('credentials_sealed').notNull(),
    /** What the user may see, e.g. `{ serviceAccountEmail, projectId }`. */
    publicInfo: jsonb('public_info').$type<Record<string, string>>().notNull(),
    createdBy: uuid('created_by').notNull(),
    updatedBy: uuid('updated_by').notNull(),
    checkedAt: timestamp('checked_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt,
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('connector_connections_company_id_id_unique').on(table.companyId, table.id),
    unique('connector_connections_company_key_unique').on(table.companyId, table.connectorKey),
    foreignKey({
      name: 'connector_connections_company_created_by_fk',
      columns: [table.companyId, table.createdBy],
      foreignColumns: [members.companyId, members.id],
    }),
    foreignKey({
      name: 'connector_connections_company_updated_by_fk',
      columns: [table.companyId, table.updatedBy],
      foreignColumns: [members.companyId, members.id],
    }),
  ],
);

/**
 * Which company first connected an outside identity (a service account email). Platform-wide
 * key, never deleted (design D2, 0.2 #207): the company's files stay shared with that email
 * on Google, so the email never moves to another company.
 */
export const connectorIdentities = pgTable(
  'connector_identities',
  {
    connectorKey: text('connector_key').notNull(),
    identity: text('identity').notNull(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    createdAt,
  },
  (table) => [
    primaryKey({
      name: 'connector_identities_pk',
      columns: [table.connectorKey, table.identity],
    }),
    index('connector_identities_company_idx').on(table.companyId),
  ],
);

/** A file registered for a connection (0.2 #208). Removed with its connection. */
export const connectorResources = pgTable(
  'connector_resources',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    connectionId: uuid('connection_id').notNull(),
    /** The id on the outside system (spreadsheet id). */
    externalId: text('external_id').notNull(),
    /** Outside data: shown as text, wrapped as data for the model (D4). */
    title: text('title').notNull(),
    /**
     * Form resources only (change add-connector-email D5): the stored config, e.g. an email
     * filter `{ folder, senders }`. Null for link resources (Google Sheets).
     */
    config: jsonb('config'),
    addedBy: uuid('added_by').notNull(),
    createdAt,
  },
  (table) => [
    unique('connector_resources_company_id_id_unique').on(table.companyId, table.id),
    unique('connector_resources_connection_external_unique').on(
      table.connectionId,
      table.externalId,
    ),
    foreignKey({
      name: 'connector_resources_company_connection_fk',
      columns: [table.companyId, table.connectionId],
      foreignColumns: [connectorConnections.companyId, connectorConnections.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'connector_resources_company_added_by_fk',
      columns: [table.companyId, table.addedBy],
      foreignColumns: [members.companyId, members.id],
    }),
  ],
);

/** A worker's level on one file (`WorkerGrant`, 0.2 #209). Removed with its file. */
export const workerGrants = pgTable(
  'worker_grants',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    workerId: uuid('worker_id').notNull(),
    resourceId: uuid('resource_id').notNull(),
    level: grantLevel('level').notNull(),
    grantedBy: uuid('granted_by').notNull(),
    createdAt,
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('worker_grants_company_id_id_unique').on(table.companyId, table.id),
    unique('worker_grants_worker_resource_unique').on(table.workerId, table.resourceId),
    foreignKey({
      name: 'worker_grants_company_worker_fk',
      columns: [table.companyId, table.workerId],
      foreignColumns: [workers.companyId, workers.id],
    }),
    foreignKey({
      name: 'worker_grants_company_resource_fk',
      columns: [table.companyId, table.resourceId],
      foreignColumns: [connectorResources.companyId, connectorResources.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'worker_grants_company_granted_by_fk',
      columns: [table.companyId, table.grantedBy],
      foreignColumns: [members.companyId, members.id],
    }),
    index('worker_grants_resource_idx').on(table.companyId, table.resourceId),
  ],
);

/**
 * One row per Task stopped for lack of a grant (design D8): the manager is told once.
 * `notified_at` is set when told, or at once when another notice covers it (schedules).
 */
export const grantDenials = pgTable(
  'grant_denials',
  {
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    taskId: uuid('task_id').notNull(),
    /** Tool name only: no file id, no file name. */
    tool: text('tool').notNull(),
    createdAt,
    notifiedAt: timestamp('notified_at', { withTimezone: true }),
  },
  (table) => [
    primaryKey({ name: 'grant_denials_pk', columns: [table.companyId, table.taskId] }),
    foreignKey({
      name: 'grant_denials_company_task_fk',
      columns: [table.companyId, table.taskId],
      foreignColumns: [tasks.companyId, tasks.id],
    }),
  ],
);
