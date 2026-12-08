import crypto from 'node:crypto';
import {and, asc, eq, gt, isNull, lt, ne, sql} from 'drizzle-orm';
import {
  DEFAULT_OWNED_EQUIPMENT,
  GLOBAL_FARM_HUBS,
} from '../src/data/cropsAndLocations.ts';
import {db} from '../src/db/index.ts';
import {farms, sessions, users} from '../src/db/schema.ts';
import type {
  AlertThresholds,
  AuthUser,
  DispatchedAlertLog,
  FarmProfileRecord,
  FarmProfileSummary,
  FarmSettings,
  HarvestLogEntry,
  LocationOption,
  SyncQueueMutation,
  UserRole,
} from '../src/types/agronomy.ts';
import {
  generateSessionToken,
  getEnvAdminUsername,
  hashPassword,
  hashSessionToken,
  isEnvAdminConfigured,
  SESSION_TTL_SECONDS,
  toPublicUser,
  type StoredSessionRecord,
  type StoredUserRecord,
} from './auth.ts';

export const DEFAULT_THRESHOLDS: AlertThresholds = {
  pushEnabled: false,
  frostTempC: 2,
  heatTempC: 35,
  droughtWetnessPct: 32,
  heavyRainMm: 35,
};

function handleDbError(context: string, err: unknown): never {
  console.error(`[DB Error - ${context}]`, err);
  throw new Error('Database operation failed. Please try again.', {cause: err});
}

function isPgUniqueViolation(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as {code?: string; cause?: {code?: string}}).code ??
    (err as {cause?: {code?: string}}).cause?.code;
  return code === '23505';
}

function mapUserRow(row: typeof users.$inferSelect): StoredUserRecord {
  return {
    id: row.id,
    username: row.username,
    displayName: row.displayName,
    role: row.role,
    passwordSalt: row.passwordSalt,
    passwordHash: row.passwordHash,
    tokenVersion: row.tokenVersion,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function mapSessionRow(row: typeof sessions.$inferSelect): StoredSessionRecord {
  return {
    id: row.id,
    userId: row.userId,
    tokenVersion: row.tokenVersion,
    expiresAt: row.expiresAt,
    lastActiveAt: row.lastActiveAt,
    revokedAt: row.revokedAt,
    createdAt: row.createdAt,
  };
}

function mapFarmRow(row: typeof farms.$inferSelect): FarmProfileRecord {
  return {
    id: row.id,
    ownerUserId: row.ownerUserId,
    name: row.name,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    location: row.location,
    settings: row.settings,
    alertThresholds: row.alertThresholds,
    harvestLogs: row.harvestLogs,
    alertHistory: row.alertHistory,
  };
}

function buildStarterFarmValues(
  ownerUserId: string,
  id: string,
  name = 'My Farm · Story County, IA'
): typeof farms.$inferInsert {
  const now = new Date();
  const storyIa = GLOBAL_FARM_HUBS[0];
  return {
    id,
    ownerUserId,
    name,
    location: storyIa,
    settings: {
      currentCropId: 'corn',
      harvestMonth: now.getMonth(),
      areaAcres: 80,
      waterAvailability: 'rainfed',
      laborAvailability: 'moderate',
      slopeClass: 'flat',
      ownedEquipment: [...DEFAULT_OWNED_EQUIPMENT],
      prioritizeOwnedEquipment: false,
      lang: 'en',
      unitSystem: 'imperial',
      irrigationPlan: {
        scenarioOverride: 'live',
        scarcityLevel: 'moderate',
        waterSource: 'well',
        selectedMethod: 'sprinkler',
        isManualMethodOverride: false,
        completedContingencyIds: [],
      },
      pestPlan: {
        posture: 'ipm',
        scenarioOverride: 'live',
        completedPrepIds: [],
      },
    },
    alertThresholds: {...DEFAULT_THRESHOLDS},
    harvestLogs: [],
    alertHistory: [],
    createdAt: now,
    updatedAt: now,
  };
}

function buildAdminSeedFarms(ownerUserId: string): Array<typeof farms.$inferInsert> {
  const now = new Date();
  const storyIa = GLOBAL_FARM_HUBS[0];
  const ludhianaIn =
    GLOBAL_FARM_HUBS.find((h) => h.id === 'ludhiana-in') ?? GLOBAL_FARM_HUBS[4];

  return [
    {
      id: 'north-40-iowa',
      ownerUserId,
      name: 'North 40 · Story County, IA',
      location: storyIa,
      settings: {
        currentCropId: 'corn',
        harvestMonth: now.getMonth(),
        areaAcres: 120,
        waterAvailability: 'rainfed',
        laborAvailability: 'moderate',
        slopeClass: 'flat',
        ownedEquipment: [...DEFAULT_OWNED_EQUIPMENT],
        prioritizeOwnedEquipment: false,
        lang: 'en',
        unitSystem: 'imperial',
        irrigationPlan: {
          scenarioOverride: 'live',
          scarcityLevel: 'moderate',
          waterSource: 'well',
          selectedMethod: 'sprinkler',
          isManualMethodOverride: false,
          completedContingencyIds: [],
        },
        pestPlan: {
          posture: 'ipm',
          scenarioOverride: 'live',
          completedPrepIds: [],
        },
      },
      alertThresholds: {...DEFAULT_THRESHOLDS},
      harvestLogs: [
        {
          id: 'seed-log-ia-1',
          locationKey: storyIa.id,
          locationName: storyIa.name,
          cropId: 'corn',
          harvestDate: '2025-10-14',
          areaAcres: 120,
          actualYieldTHa: 10.6,
          notes: 'Strong stand, minimal stalk lodging after dry September.',
        },
        {
          id: 'seed-log-ia-2',
          locationKey: storyIa.id,
          locationName: storyIa.name,
          cropId: 'soybeans',
          harvestDate: '2024-10-03',
          areaAcres: 120,
          actualYieldTHa: 3.8,
          notes: 'No-till drilled into corn residue; clean nodulation.',
        },
      ],
      alertHistory: [],
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'block-a-punjab',
      ownerUserId,
      name: 'Block A · Ludhiana, Punjab',
      location: ludhianaIn,
      settings: {
        currentCropId: 'rice',
        harvestMonth: 9,
        areaAcres: 24,
        waterAvailability: 'full',
        laborAvailability: 'high',
        slopeClass: 'flat',
        ownedEquipment: [
          'tractor_tillage',
          'sprayer_spreader',
          'paddy_harvester',
          'grain_combine',
        ],
        prioritizeOwnedEquipment: false,
        lang: 'en',
        unitSystem: 'imperial',
        irrigationPlan: {
          scenarioOverride: 'live',
          scarcityLevel: 'severe',
          waterSource: 'well',
          selectedMethod: 'sprinkler',
          isManualMethodOverride: false,
          completedContingencyIds: [],
        },
        pestPlan: {
          posture: 'ipm',
          scenarioOverride: 'live',
          completedPrepIds: [],
        },
      },
      alertThresholds: {
        ...DEFAULT_THRESHOLDS,
        heatTempC: 38,
        heavyRainMm: 45,
      },
      harvestLogs: [
        {
          id: 'seed-log-pb-1',
          locationKey: ludhianaIn.id,
          locationName: ludhianaIn.name,
          cropId: 'rice',
          harvestDate: '2025-10-22',
          areaAcres: 24,
          actualYieldTHa: 6.9,
          notes: 'Kharif paddy harvested cleanly; ready for rabi wheat seeding.',
        },
      ],
      alertHistory: [],
      createdAt: now,
      updatedAt: now,
    },
  ];
}

export async function checkDbHealth(): Promise<{ok: boolean; farmCount: number}> {
  try {
    const [row] = await db
      .select({count: sql<number>`count(*)::int`})
      .from(farms);
    return {
      ok: true,
      farmCount: row?.count ?? 0,
    };
  } catch (err) {
    handleDbError('checkDbHealth', err);
  }
}

// ============================================================================
// User & Authentication Repository (Cloud SQL PostgreSQL)
// ============================================================================

export async function hasAnyAdmin(): Promise<boolean> {
  try {
    const rows = await db
      .select({id: users.id})
      .from(users)
      .where(eq(users.role, 'admin'))
      .limit(1);
    return rows.length > 0;
  } catch (err) {
    handleDbError('hasAnyAdmin', err);
  }
}

export async function getUserById(userId: string): Promise<StoredUserRecord | null> {
  try {
    const [row] = await db
      .select()
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    return row ? mapUserRow(row) : null;
  } catch (err) {
    handleDbError('getUserById', err);
  }
}

export async function getUserByUsername(
  username: string
): Promise<StoredUserRecord | null> {
  const normalized = username.trim().toLowerCase();
  if (!normalized) return null;
  try {
    const [row] = await db
      .select()
      .from(users)
      .where(eq(users.usernameLower, normalized))
      .limit(1);
    return row ? mapUserRow(row) : null;
  } catch (err) {
    handleDbError('getUserByUsername', err);
  }
}

export async function listUsersWithFarmCounts(): Promise<AuthUser[]> {
  try {
    const [allUsers, farmCounts] = await Promise.all([
      db.select().from(users).orderBy(asc(users.createdAt)),
      db
        .select({
          ownerUserId: farms.ownerUserId,
          count: sql<number>`count(*)::int`,
        })
        .from(farms)
        .groupBy(farms.ownerUserId),
    ]);

    const countMap = new Map<string, number>();
    for (const row of farmCounts) {
      countMap.set(row.ownerUserId, row.count);
    }

    return allUsers.map((u) => toPublicUser(mapUserRow(u), countMap.get(u.id) ?? 0));
  } catch (err) {
    handleDbError('listUsersWithFarmCounts', err);
  }
}

export async function ensureEnvAdminUser(): Promise<StoredUserRecord | null> {
  if (!isEnvAdminConfigured()) return null;
  const envUsername = getEnvAdminUsername();
  const envLower = envUsername.toLowerCase();
  const envPassword = process.env.ADMIN_INITIAL_PASSWORD!.trim();

  try {
    return await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(users)
        .where(eq(users.usernameLower, envLower))
        .limit(1);

      const now = new Date();
      let adminRow = existing;

      if (adminRow) {
        if (adminRow.role !== 'admin') {
          const [updated] = await tx
            .update(users)
            .set({role: 'admin', updatedAt: now})
            .where(eq(users.id, adminRow.id))
            .returning();
          adminRow = updated;
        }
      } else {
        const {salt, hash} = await hashPassword(envPassword);
        const id = `usr-${crypto.randomBytes(6).toString('hex')}`;
        const [inserted] = await tx
          .insert(users)
          .values({
            id,
            username: envUsername,
            usernameLower: envLower,
            displayName: 'Administrator',
            role: 'admin',
            passwordSalt: salt,
            passwordHash: hash,
            tokenVersion: 1,
            createdAt: now,
            updatedAt: now,
          })
          .returning();
        adminRow = inserted;
      }

      const ownedFarms = await tx
        .select({id: farms.id})
        .from(farms)
        .where(eq(farms.ownerUserId, adminRow.id))
        .limit(1);

      if (ownedFarms.length === 0) {
        await tx
          .insert(farms)
          .values(buildAdminSeedFarms(adminRow.id))
          .onConflictDoNothing();
      }

      return mapUserRow(adminRow);
    });
  } catch (err) {
    handleDbError('ensureEnvAdminUser', err);
  }
}

export async function setupInitialAdmin(input: {
  username: string;
  displayName: string;
  password: string;
}): Promise<
  | {ok: true; user: StoredUserRecord}
  | {ok: false; status: number; error: string}
> {
  if (isEnvAdminConfigured()) {
    return {
      ok: false,
      status: 409,
      error: 'Initial admin is managed via environment configuration.',
    };
  }

  const trimmedUsername = input.username.trim();
  const normalized = trimmedUsername.toLowerCase();
  const {salt, hash} = await hashPassword(input.password);

  try {
    return await db.transaction(async (tx) => {
      const existingAdmins = await tx
        .select({id: users.id})
        .from(users)
        .where(eq(users.role, 'admin'))
        .limit(1);
      if (existingAdmins.length > 0) {
        return {
          ok: false as const,
          status: 409,
          error: 'Admin account has already been initialized.',
        };
      }

      const conflict = await tx
        .select({id: users.id})
        .from(users)
        .where(eq(users.usernameLower, normalized))
        .limit(1);
      if (conflict.length > 0) {
        return {
          ok: false as const,
          status: 409,
          error: 'Username is already in use.',
        };
      }

      const now = new Date();
      const id = `usr-${crypto.randomBytes(6).toString('hex')}`;
      const [inserted] = await tx
        .insert(users)
        .values({
          id,
          username: trimmedUsername,
          usernameLower: normalized,
          displayName: input.displayName.trim(),
          role: 'admin',
          passwordSalt: salt,
          passwordHash: hash,
          tokenVersion: 1,
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      await tx
        .insert(farms)
        .values(buildAdminSeedFarms(id))
        .onConflictDoNothing();

      return {ok: true as const, user: mapUserRow(inserted)};
    });
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      return {
        ok: false,
        status: 409,
        error: 'Username is already in use.',
      };
    }
    handleDbError('setupInitialAdmin', err);
  }
}

export async function createUser(input: {
  username: string;
  displayName: string;
  password: string;
  role: UserRole;
}): Promise<
  | {ok: true; user: StoredUserRecord}
  | {ok: false; status: number; error: string}
> {
  const trimmedUsername = input.username.trim();
  const normalized = trimmedUsername.toLowerCase();
  const displayName = input.displayName.trim();
  const {salt, hash} = await hashPassword(input.password);

  try {
    return await db.transaction(async (tx) => {
      const conflict = await tx
        .select({id: users.id})
        .from(users)
        .where(eq(users.usernameLower, normalized))
        .limit(1);
      if (conflict.length > 0) {
        return {
          ok: false as const,
          status: 409,
          error: `Username "${trimmedUsername}" already exists.`,
        };
      }

      const now = new Date();
      const id = `usr-${crypto.randomBytes(6).toString('hex')}`;
      const [inserted] = await tx
        .insert(users)
        .values({
          id,
          username: trimmedUsername,
          usernameLower: normalized,
          displayName,
          role: input.role,
          passwordSalt: salt,
          passwordHash: hash,
          tokenVersion: 1,
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      const starterFarmId = `farm-${id.slice(4, 12)}-starter`;
      await tx.insert(farms).values(
        buildStarterFarmValues(
          id,
          starterFarmId,
          `${displayName}'s Farm · Story County, IA`
        )
      );

      return {ok: true as const, user: mapUserRow(inserted)};
    });
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      return {
        ok: false,
        status: 409,
        error: `Username "${trimmedUsername}" already exists.`,
      };
    }
    handleDbError('createUser', err);
  }
}

export async function updateUserRole(
  userId: string,
  nextRole: UserRole
): Promise<
  | {ok: true; user: StoredUserRecord}
  | {ok: false; status: number; error: string}
> {
  try {
    return await db.transaction(async (tx) => {
      const [target] = await tx
        .select()
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);
      if (!target) {
        return {ok: false as const, status: 404, error: 'User not found.'};
      }

      if (target.role === 'admin' && nextRole !== 'admin') {
        const otherAdmins = await tx
          .select({id: users.id})
          .from(users)
          .where(and(eq(users.role, 'admin'), ne(users.id, userId)))
          .limit(1);
        if (otherAdmins.length === 0) {
          return {
            ok: false as const,
            status: 400,
            error: 'Cannot demote the last remaining administrator.',
          };
        }
      }

      if (target.role !== nextRole) {
        const now = new Date();
        const [updated] = await tx
          .update(users)
          .set({
            role: nextRole,
            tokenVersion: target.tokenVersion + 1,
            updatedAt: now,
          })
          .where(eq(users.id, userId))
          .returning();

        await tx
          .update(sessions)
          .set({revokedAt: now})
          .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));

        return {ok: true as const, user: mapUserRow(updated)};
      }

      return {ok: true as const, user: mapUserRow(target)};
    });
  } catch (err) {
    handleDbError('updateUserRole', err);
  }
}

export async function resetUserPassword(
  userId: string,
  newPassword: string
): Promise<
  | {ok: true; user: StoredUserRecord}
  | {ok: false; status: number; error: string}
> {
  const {salt, hash} = await hashPassword(newPassword);

  try {
    return await db.transaction(async (tx) => {
      const [target] = await tx
        .select()
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);
      if (!target) {
        return {ok: false as const, status: 404, error: 'User not found.'};
      }

      const now = new Date();
      const [updated] = await tx
        .update(users)
        .set({
          passwordSalt: salt,
          passwordHash: hash,
          tokenVersion: target.tokenVersion + 1,
          updatedAt: now,
        })
        .where(eq(users.id, userId))
        .returning();

      await tx
        .update(sessions)
        .set({revokedAt: now})
        .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));

      return {ok: true as const, user: mapUserRow(updated)};
    });
  } catch (err) {
    handleDbError('resetUserPassword', err);
  }
}

export async function deleteUser(
  userId: string,
  actingAdminId: string
): Promise<{ok: true} | {ok: false; status: number; error: string}> {
  if (userId === actingAdminId) {
    return {
      ok: false,
      status: 400,
      error: 'You cannot delete your own active account.',
    };
  }

  try {
    return await db.transaction(async (tx) => {
      const [target] = await tx
        .select()
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);
      if (!target) {
        return {ok: false as const, status: 404, error: 'User not found.'};
      }

      if (target.role === 'admin') {
        const otherAdmins = await tx
          .select({id: users.id})
          .from(users)
          .where(and(eq(users.role, 'admin'), ne(users.id, userId)))
          .limit(1);
        if (otherAdmins.length === 0) {
          return {
            ok: false as const,
            status: 400,
            error: 'Cannot delete the last remaining administrator.',
          };
        }
      }

      // ON DELETE CASCADE on farms & sessions clears owned farms and active sessions
      await tx.delete(users).where(eq(users.id, userId));
      return {ok: true as const};
    });
  } catch (err) {
    handleDbError('deleteUser', err);
  }
}

// ============================================================================
// Persistent Sliding Session Repository (10-Minute Idle Timeout)
// ============================================================================

export async function createSession(user: StoredUserRecord): Promise<{
  token: string;
  sessionId: string;
  expiresAt: string;
  ttlSeconds: number;
}> {
  const rawToken = generateSessionToken();
  const tokenHash = hashSessionToken(rawToken);
  const sessionId = `ses-${crypto.randomBytes(8).toString('hex')}`;
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_SECONDS * 1000);

  try {
    await db.insert(sessions).values({
      id: sessionId,
      tokenHash,
      userId: user.id,
      tokenVersion: user.tokenVersion,
      expiresAt,
      lastActiveAt: now,
      revokedAt: null,
      createdAt: now,
    });

    // Opportunistic background cleanup of sessions expired > 24h ago
    void purgeExpiredSessions().catch(() => undefined);

    return {
      token: rawToken,
      sessionId,
      expiresAt: expiresAt.toISOString(),
      ttlSeconds: SESSION_TTL_SECONDS,
    };
  } catch (err) {
    handleDbError('createSession', err);
  }
}

export async function getValidSessionWithUser(rawToken: string): Promise<{
  session: StoredSessionRecord;
  user: StoredUserRecord;
} | null> {
  const tokenHash = hashSessionToken(rawToken);
  const now = new Date();
  try {
    const rows = await db
      .select({
        session: sessions,
        user: users,
      })
      .from(sessions)
      .innerJoin(users, eq(sessions.userId, users.id))
      .where(
        and(
          eq(sessions.tokenHash, tokenHash),
          isNull(sessions.revokedAt),
          gt(sessions.expiresAt, now)
        )
      )
      .limit(1);

    const row = rows[0];
    if (!row) return null;
    if (row.session.tokenVersion !== row.user.tokenVersion) {
      return null;
    }

    return {
      session: mapSessionRow(row.session),
      user: mapUserRow(row.user),
    };
  } catch (err) {
    handleDbError('getValidSessionWithUser', err);
  }
}

export async function touchSessionExpiry(
  sessionId: string
): Promise<Date | null> {
  const now = new Date();
  const nextExpiresAt = new Date(now.getTime() + SESSION_TTL_SECONDS * 1000);
  try {
    const [updated] = await db
      .update(sessions)
      .set({
        lastActiveAt: now,
        expiresAt: nextExpiresAt,
      })
      .where(
        and(
          eq(sessions.id, sessionId),
          isNull(sessions.revokedAt),
          gt(sessions.expiresAt, now)
        )
      )
      .returning({expiresAt: sessions.expiresAt});

    return updated ? updated.expiresAt : null;
  } catch (err) {
    handleDbError('touchSessionExpiry', err);
  }
}

export async function revokeSessionById(sessionId: string): Promise<void> {
  try {
    await db
      .update(sessions)
      .set({revokedAt: new Date()})
      .where(and(eq(sessions.id, sessionId), isNull(sessions.revokedAt)));
  } catch (err) {
    handleDbError('revokeSessionById', err);
  }
}

export async function revokeSessionByToken(rawToken: string): Promise<void> {
  const tokenHash = hashSessionToken(rawToken);
  try {
    await db
      .update(sessions)
      .set({revokedAt: new Date()})
      .where(and(eq(sessions.tokenHash, tokenHash), isNull(sessions.revokedAt)));
  } catch (err) {
    handleDbError('revokeSessionByToken', err);
  }
}

export async function revokeAllUserSessions(userId: string): Promise<void> {
  try {
    await db
      .update(sessions)
      .set({revokedAt: new Date()})
      .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));
  } catch (err) {
    handleDbError('revokeAllUserSessions', err);
  }
}

export async function purgeExpiredSessions(): Promise<void> {
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);
  await db.delete(sessions).where(lt(sessions.expiresAt, cutoff));
}

// ============================================================================
// Ownership-Scoped Farm Profile Repository (Cloud SQL PostgreSQL)
// ============================================================================

export async function listFarmSummaries(
  ownerUserId: string
): Promise<FarmProfileSummary[]> {
  try {
    let rows = await db
      .select()
      .from(farms)
      .where(eq(farms.ownerUserId, ownerUserId))
      .orderBy(asc(farms.createdAt));

    if (rows.length === 0) {
      const [owner] = await db
        .select({displayName: users.displayName})
        .from(users)
        .where(eq(users.id, ownerUserId))
        .limit(1);

      const starterId = `farm-${ownerUserId.slice(4, 12) || 'usr'}-${crypto
        .randomBytes(3)
        .toString('hex')}`;
      const starterValues = buildStarterFarmValues(
        ownerUserId,
        starterId,
        owner
          ? `${owner.displayName}'s Farm · Story County, IA`
          : 'My Farm · Story County, IA'
      );

      const [inserted] = await db
        .insert(farms)
        .values(starterValues)
        .returning();
      rows = [inserted];
    }

    return rows.map((f) => ({
      id: f.id,
      name: f.name,
      locationName: f.location.name,
      updatedAt: f.updatedAt.toISOString(),
    }));
  } catch (err) {
    handleDbError('listFarmSummaries', err);
  }
}

export async function getFarmById(
  farmId: string,
  ownerUserId: string
): Promise<FarmProfileRecord | null> {
  try {
    const [row] = await db
      .select()
      .from(farms)
      .where(and(eq(farms.id, farmId), eq(farms.ownerUserId, ownerUserId)))
      .limit(1);
    return row ? mapFarmRow(row) : null;
  } catch (err) {
    handleDbError('getFarmById', err);
  }
}

export async function createFarmProfile(
  input: {
    id?: string;
    name: string;
    location?: LocationOption;
    settings?: Partial<FarmSettings>;
  },
  ownerUserId: string
): Promise<FarmProfileRecord> {
  try {
    const slugBase = input.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 36);
    let id =
      input.id ??
      `${slugBase || 'farm'}-${crypto.randomBytes(3).toString('hex')}`;

    const [existing] = await db
      .select()
      .from(farms)
      .where(eq(farms.id, id))
      .limit(1);
    if (existing) {
      if (existing.ownerUserId === ownerUserId) {
        return mapFarmRow(existing);
      }
      id = `${slugBase || 'farm'}-${crypto.randomBytes(4).toString('hex')}`;
    }

    const now = new Date();
    const loc = input.location ?? GLOBAL_FARM_HUBS[0];
    const settings: FarmSettings = {
      currentCropId: 'corn',
      harvestMonth: now.getMonth(),
      areaAcres: 80,
      waterAvailability: 'rainfed',
      laborAvailability: 'moderate',
      slopeClass: 'flat',
      ownedEquipment: [...DEFAULT_OWNED_EQUIPMENT],
      prioritizeOwnedEquipment: false,
      lang: 'en',
      unitSystem: 'imperial',
      irrigationPlan: {
        scenarioOverride: 'live',
        scarcityLevel: 'moderate',
        waterSource: 'well',
        selectedMethod: 'sprinkler',
        isManualMethodOverride: false,
        completedContingencyIds: [],
      },
      pestPlan: {
        posture: 'ipm',
        scenarioOverride: 'live',
        completedPrepIds: [],
      },
      ...(input.settings ?? {}),
    };

    const [inserted] = await db
      .insert(farms)
      .values({
        id,
        ownerUserId,
        name: input.name,
        location: loc,
        settings,
        alertThresholds: {...DEFAULT_THRESHOLDS},
        harvestLogs: [],
        alertHistory: [],
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    return mapFarmRow(inserted);
  } catch (err) {
    handleDbError('createFarmProfile', err);
  }
}

export async function patchFarmSettings(
  farmId: string,
  patch: Partial<FarmSettings> & {location?: LocationOption},
  ownerUserId: string
): Promise<FarmProfileRecord | null> {
  try {
    return await db.transaction(async (tx) => {
      const [farm] = await tx
        .select()
        .from(farms)
        .where(and(eq(farms.id, farmId), eq(farms.ownerUserId, ownerUserId)))
        .limit(1);
      if (!farm) return null;

      const {location, ...settingsPatch} = patch;
      const nextLocation =
        location && farmId !== 'north-40-iowa' && farmId !== 'block-a-punjab'
          ? location
          : farm.location;

      const nextSettings: FarmSettings = {
        ...farm.settings,
        ...settingsPatch,
      };

      const [updated] = await tx
        .update(farms)
        .set({
          location: nextLocation,
          settings: nextSettings,
          updatedAt: new Date(),
        })
        .where(and(eq(farms.id, farmId), eq(farms.ownerUserId, ownerUserId)))
        .returning();

      return updated ? mapFarmRow(updated) : null;
    });
  } catch (err) {
    handleDbError('patchFarmSettings', err);
  }
}

export async function addHarvestLog(
  farmId: string,
  entry: HarvestLogEntry,
  ownerUserId: string
): Promise<FarmProfileRecord | null> {
  try {
    return await db.transaction(async (tx) => {
      const [farm] = await tx
        .select()
        .from(farms)
        .where(and(eq(farms.id, farmId), eq(farms.ownerUserId, ownerUserId)))
        .limit(1);
      if (!farm) return null;

      const nextLogs = [...farm.harvestLogs];
      const existingIdx = nextLogs.findIndex((l) => l.id === entry.id);
      if (existingIdx >= 0) {
        nextLogs[existingIdx] = entry;
      } else {
        nextLogs.unshift(entry);
      }
      nextLogs.sort((a, b) => b.harvestDate.localeCompare(a.harvestDate));

      const [updated] = await tx
        .update(farms)
        .set({
          harvestLogs: nextLogs,
          updatedAt: new Date(),
        })
        .where(and(eq(farms.id, farmId), eq(farms.ownerUserId, ownerUserId)))
        .returning();

      return updated ? mapFarmRow(updated) : null;
    });
  } catch (err) {
    handleDbError('addHarvestLog', err);
  }
}

export async function removeHarvestLog(
  farmId: string,
  logId: string,
  ownerUserId: string
): Promise<{farm: FarmProfileRecord; removed: boolean} | null> {
  try {
    return await db.transaction(async (tx) => {
      const [farm] = await tx
        .select()
        .from(farms)
        .where(and(eq(farms.id, farmId), eq(farms.ownerUserId, ownerUserId)))
        .limit(1);
      if (!farm) return null;

      const nextLogs = farm.harvestLogs.filter((l) => l.id !== logId);
      const removed = nextLogs.length !== farm.harvestLogs.length;
      if (!removed) {
        return {farm: mapFarmRow(farm), removed: false};
      }

      const [updated] = await tx
        .update(farms)
        .set({
          harvestLogs: nextLogs,
          updatedAt: new Date(),
        })
        .where(and(eq(farms.id, farmId), eq(farms.ownerUserId, ownerUserId)))
        .returning();

      return {farm: mapFarmRow(updated), removed: true};
    });
  } catch (err) {
    handleDbError('removeHarvestLog', err);
  }
}

export async function updateAlertThresholds(
  farmId: string,
  thresholds: AlertThresholds,
  ownerUserId: string
): Promise<FarmProfileRecord | null> {
  try {
    const [updated] = await db
      .update(farms)
      .set({
        alertThresholds: thresholds,
        updatedAt: new Date(),
      })
      .where(and(eq(farms.id, farmId), eq(farms.ownerUserId, ownerUserId)))
      .returning();

    return updated ? mapFarmRow(updated) : null;
  } catch (err) {
    handleDbError('updateAlertThresholds', err);
  }
}

export async function appendAlertHistory(
  farmId: string,
  entry: DispatchedAlertLog,
  ownerUserId: string
): Promise<FarmProfileRecord | null> {
  try {
    return await db.transaction(async (tx) => {
      const [farm] = await tx
        .select()
        .from(farms)
        .where(and(eq(farms.id, farmId), eq(farms.ownerUserId, ownerUserId)))
        .limit(1);
      if (!farm) return null;

      const withoutDup = farm.alertHistory.filter((a) => a.id !== entry.id);
      const nextHistory = [entry, ...withoutDup].slice(0, 30);

      const [updated] = await tx
        .update(farms)
        .set({
          alertHistory: nextHistory,
          updatedAt: new Date(),
        })
        .where(and(eq(farms.id, farmId), eq(farms.ownerUserId, ownerUserId)))
        .returning();

      return updated ? mapFarmRow(updated) : null;
    });
  } catch (err) {
    handleDbError('appendAlertHistory', err);
  }
}

export async function applySyncMutations(
  farmId: string,
  mutations: SyncQueueMutation[],
  ownerUserId: string
): Promise<FarmProfileRecord | null> {
  try {
    return await db.transaction(async (tx) => {
      const [farm] = await tx
        .select()
        .from(farms)
        .where(and(eq(farms.id, farmId), eq(farms.ownerUserId, ownerUserId)))
        .limit(1);
      if (!farm) return null;

      let nextLocation = farm.location;
      let nextSettings = {...farm.settings};
      let nextThresholds = {...farm.alertThresholds};
      let nextLogs = [...farm.harvestLogs];
      let nextHistory = [...farm.alertHistory];

      for (const m of mutations) {
        if (m.type === 'settings') {
          const {location, ...settingsPatch} = m.payload;
          if (location && farmId !== 'north-40-iowa' && farmId !== 'block-a-punjab') {
            nextLocation = location;
          }
          nextSettings = {...nextSettings, ...settingsPatch};
        } else if (m.type === 'thresholds') {
          nextThresholds = m.payload;
        } else if (m.type === 'log_add') {
          const idx = nextLogs.findIndex((l) => l.id === m.payload.id);
          if (idx >= 0) nextLogs[idx] = m.payload;
          else nextLogs.unshift(m.payload);
        } else if (m.type === 'log_delete') {
          nextLogs = nextLogs.filter((l) => l.id !== m.payload.logId);
        } else if (m.type === 'alert_history') {
          const withoutDup = nextHistory.filter((a) => a.id !== m.payload.id);
          nextHistory = [m.payload, ...withoutDup].slice(0, 30);
        }
      }

      nextLogs.sort((a, b) => b.harvestDate.localeCompare(a.harvestDate));

      const [updated] = await tx
        .update(farms)
        .set({
          location: nextLocation,
          settings: nextSettings,
          alertThresholds: nextThresholds,
          harvestLogs: nextLogs,
          alertHistory: nextHistory,
          updatedAt: new Date(),
        })
        .where(and(eq(farms.id, farmId), eq(farms.ownerUserId, ownerUserId)))
        .returning();

      return updated ? mapFarmRow(updated) : null;
    });
  } catch (err) {
    handleDbError('applySyncMutations', err);
  }
}
