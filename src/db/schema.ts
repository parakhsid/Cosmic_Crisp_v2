import { relations } from 'drizzle-orm';
import {
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';
import type {
  AlertThresholds,
  DispatchedAlertLog,
  FarmSettings,
  HarvestLogEntry,
  LocationOption,
  UserRole,
} from '../types/agronomy.ts';

export const users = pgTable('users', {
  id: text('id').primaryKey(),
  username: text('username').notNull(),
  usernameLower: text('username_lower').notNull().unique(),
  displayName: text('display_name').notNull(),
  role: text('role').$type<UserRole>().notNull(),
  passwordSalt: text('password_salt').notNull(),
  passwordHash: text('password_hash').notNull(),
  tokenVersion: integer('token_version').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const sessions = pgTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    tokenHash: text('token_hash').notNull().unique(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenVersion: integer('token_version').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    lastActiveAt: timestamp('last_active_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('sessions_user_id_idx').on(table.userId),
    index('sessions_expires_at_idx').on(table.expiresAt),
  ]
);

export const farms = pgTable(
  'farms',
  {
    id: text('id').primaryKey(),
    ownerUserId: text('owner_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    location: jsonb('location').$type<LocationOption>().notNull(),
    settings: jsonb('settings').$type<FarmSettings>().notNull(),
    alertThresholds: jsonb('alert_thresholds').$type<AlertThresholds>().notNull(),
    harvestLogs: jsonb('harvest_logs').$type<HarvestLogEntry[]>().notNull(),
    alertHistory: jsonb('alert_history').$type<DispatchedAlertLog[]>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('farms_owner_user_id_idx').on(table.ownerUserId)]
);

export const usersRelations = relations(users, ({ many }) => ({
  sessions: many(sessions),
  farms: many(farms),
}));

export const sessionsRelations = relations(sessions, ({ one }) => ({
  user: one(users, {
    fields: [sessions.userId],
    references: [users.id],
  }),
}));

export const farmsRelations = relations(farms, ({ one }) => ({
  owner: one(users, {
    fields: [farms.ownerUserId],
    references: [users.id],
  }),
}));
