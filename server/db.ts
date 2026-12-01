import crypto from 'node:crypto';
import {promises as fs} from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_OWNED_EQUIPMENT,
  GLOBAL_FARM_HUBS,
} from '../src/data/cropsAndLocations.ts';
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
  getEnvAdminUsername,
  hashPassword,
  isEnvAdminConfigured,
  toPublicUser,
  type StoredUserRecord,
} from './auth.ts';

interface CosmicCrispDbSchema {
  version: 1;
  users: Record<string, StoredUserRecord>;
  farms: Record<string, FarmProfileRecord>;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_FILE = path.join(DATA_DIR, 'cosmic-crisp-db.json');

export const DEFAULT_THRESHOLDS: AlertThresholds = {
  pushEnabled: false,
  frostTempC: 2,
  heatTempC: 35,
  droughtWetnessPct: 32,
  heavyRainMm: 35,
};

function buildStarterFarmRecord(
  ownerUserId: string,
  id: string,
  name = 'My Farm · Story County, IA'
): FarmProfileRecord {
  const now = new Date().toISOString();
  const storyIa = GLOBAL_FARM_HUBS[0];
  return {
    id,
    ownerUserId,
    name,
    createdAt: now,
    updatedAt: now,
    location: storyIa,
    settings: {
      currentCropId: 'corn',
      harvestMonth: new Date().getMonth(),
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
        selectedMethod: 'rain_pipes',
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
  };
}

function buildSeedDb(): CosmicCrispDbSchema {
  const now = new Date().toISOString();
  const storyIa = GLOBAL_FARM_HUBS[0];
  const ludhianaIn =
    GLOBAL_FARM_HUBS.find((h) => h.id === 'ludhiana-in') ?? GLOBAL_FARM_HUBS[4];

  return {
    version: 1,
    users: {},
    farms: {
      'north-40-iowa': {
        id: 'north-40-iowa',
        name: 'North 40 · Story County, IA',
        createdAt: now,
        updatedAt: now,
        location: storyIa,
        settings: {
          currentCropId: 'corn',
          harvestMonth: new Date().getMonth(),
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
            selectedMethod: 'rain_pipes',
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
      },
      'block-a-punjab': {
        id: 'block-a-punjab',
        name: 'Block A · Ludhiana, Punjab',
        createdAt: now,
        updatedAt: now,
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
            selectedMethod: 'rain_pipes',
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
      },
    },
  };
}

let writeQueue: Promise<unknown> = Promise.resolve();

async function ensureDbFile(): Promise<CosmicCrispDbSchema> {
  await fs.mkdir(DATA_DIR, {recursive: true});
  try {
    const raw = await fs.readFile(DB_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<CosmicCrispDbSchema>;
    if (parsed && parsed.version === 1 && parsed.farms && typeof parsed.farms === 'object') {
      let repaired = false;
      if (!parsed.users || typeof parsed.users !== 'object') {
        parsed.users = {};
        repaired = true;
      }
      const storyIa = GLOBAL_FARM_HUBS[0];
      const ludhianaIn =
        GLOBAL_FARM_HUBS.find((h) => h.id === 'ludhiana-in') ?? GLOBAL_FARM_HUBS[4];
      if (
        parsed.farms['north-40-iowa'] &&
        parsed.farms['north-40-iowa'].location?.id !== storyIa.id
      ) {
        parsed.farms['north-40-iowa'].location = storyIa;
        repaired = true;
      }
      if (
        parsed.farms['block-a-punjab'] &&
        parsed.farms['block-a-punjab'].location?.id !== ludhianaIn.id
      ) {
        parsed.farms['block-a-punjab'].location = ludhianaIn;
        repaired = true;
      }
      const normalized = parsed as CosmicCrispDbSchema;
      if (repaired) {
        await atomicWriteDb(normalized);
      }
      return normalized;
    }
  } catch {
    // File does not exist yet or is malformed; initialize cleanly
  }
  const seeded = buildSeedDb();
  await atomicWriteDb(seeded);
  return seeded;
}

async function atomicWriteDb(db: CosmicCrispDbSchema): Promise<void> {
  await fs.mkdir(DATA_DIR, {recursive: true});
  const tmpFile = `${DB_FILE}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmpFile, JSON.stringify(db, null, 2), 'utf8');
  await fs.rename(tmpFile, DB_FILE);
}

function runSerialized<T>(fn: (db: CosmicCrispDbSchema) => Promise<T> | T): Promise<T> {
  const next = writeQueue.then(async () => {
    const db = await ensureDbFile();
    return await fn(db);
  });
  writeQueue = next.catch(() => undefined);
  return next;
}

function claimUnownedFarmsForAdmin(db: CosmicCrispDbSchema, adminUserId: string): boolean {
  let claimedAny = false;
  for (const farm of Object.values(db.farms)) {
    if (!farm.ownerUserId) {
      farm.ownerUserId = adminUserId;
      claimedAny = true;
    }
  }
  const hasOwnedFarm = Object.values(db.farms).some(
    (f) => f.ownerUserId === adminUserId
  );
  if (!hasOwnedFarm) {
    const starterId = `farm-${adminUserId.slice(0, 8)}-starter`;
    db.farms[starterId] = buildStarterFarmRecord(adminUserId, starterId);
    claimedAny = true;
  }
  return claimedAny;
}

export function getDbFilePath(): string {
  return DB_FILE;
}

export async function checkDbHealth(): Promise<{ok: boolean; farmCount: number}> {
  const db = await ensureDbFile();
  return {
    ok: true,
    farmCount: Object.keys(db.farms).length,
  };
}

// ============================================================================
// User & Authentication Repository
// ============================================================================

export async function hasAnyAdmin(): Promise<boolean> {
  const db = await ensureDbFile();
  return Object.values(db.users).some((u) => u.role === 'admin');
}

export async function getUserById(userId: string): Promise<StoredUserRecord | null> {
  const db = await ensureDbFile();
  return db.users[userId] ?? null;
}

export async function getUserByUsername(
  username: string
): Promise<StoredUserRecord | null> {
  const normalized = username.trim().toLowerCase();
  if (!normalized) return null;
  const db = await ensureDbFile();
  return (
    Object.values(db.users).find(
      (u) => u.username.toLowerCase() === normalized
    ) ?? null
  );
}

export async function listUsersWithFarmCounts(): Promise<AuthUser[]> {
  const db = await ensureDbFile();
  const counts = new Map<string, number>();
  for (const farm of Object.values(db.farms)) {
    if (farm.ownerUserId) {
      counts.set(farm.ownerUserId, (counts.get(farm.ownerUserId) ?? 0) + 1);
    }
  }
  return Object.values(db.users)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map((u) => toPublicUser(u, counts.get(u.id) ?? 0));
}

export async function ensureEnvAdminUser(): Promise<StoredUserRecord | null> {
  if (!isEnvAdminConfigured()) return null;
  const envUsername = getEnvAdminUsername();
  const envPassword = process.env.ADMIN_INITIAL_PASSWORD!.trim();

  return runSerialized(async (db) => {
    const existing = Object.values(db.users).find(
      (u) => u.username.toLowerCase() === envUsername.toLowerCase()
    );
    const now = new Date().toISOString();

    if (existing) {
      let dirty = false;
      if (existing.role !== 'admin') {
        existing.role = 'admin';
        existing.updatedAt = now;
        dirty = true;
      }
      if (claimUnownedFarmsForAdmin(db, existing.id)) {
        dirty = true;
      }
      if (dirty) {
        await atomicWriteDb(db);
      }
      return existing;
    }

    const {salt, hash} = await hashPassword(envPassword);
    const id = `usr-${crypto.randomBytes(6).toString('hex')}`;
    const record: StoredUserRecord = {
      id,
      username: envUsername,
      displayName: 'Administrator',
      role: 'admin',
      passwordSalt: salt,
      passwordHash: hash,
      tokenVersion: 1,
      createdAt: now,
      updatedAt: now,
    };
    db.users[id] = record;
    claimUnownedFarmsForAdmin(db, id);
    await atomicWriteDb(db);
    return record;
  });
}

export async function setupInitialAdmin(input: {
  username: string;
  displayName: string;
  password: string;
}): Promise<
  | {ok: true; user: StoredUserRecord}
  | {ok: false; status: number; error: string}
> {
  return runSerialized(async (db) => {
    if (isEnvAdminConfigured()) {
      return {
        ok: false,
        status: 409,
        error: 'Initial admin is managed via environment configuration.',
      };
    }
    const adminExists = Object.values(db.users).some((u) => u.role === 'admin');
    if (adminExists) {
      return {
        ok: false,
        status: 409,
        error: 'Admin account has already been initialized.',
      };
    }
    const normalized = input.username.trim().toLowerCase();
    const conflict = Object.values(db.users).some(
      (u) => u.username.toLowerCase() === normalized
    );
    if (conflict) {
      return {
        ok: false,
        status: 409,
        error: 'Username is already in use.',
      };
    }

    const {salt, hash} = await hashPassword(input.password);
    const now = new Date().toISOString();
    const id = `usr-${crypto.randomBytes(6).toString('hex')}`;
    const user: StoredUserRecord = {
      id,
      username: input.username.trim(),
      displayName: input.displayName.trim(),
      role: 'admin',
      passwordSalt: salt,
      passwordHash: hash,
      tokenVersion: 1,
      createdAt: now,
      updatedAt: now,
    };
    db.users[id] = user;
    claimUnownedFarmsForAdmin(db, id);
    await atomicWriteDb(db);
    return {ok: true, user};
  });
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
  return runSerialized(async (db) => {
    const normalized = input.username.trim().toLowerCase();
    const conflict = Object.values(db.users).some(
      (u) => u.username.toLowerCase() === normalized
    );
    if (conflict) {
      return {
        ok: false,
        status: 409,
        error: `Username "${input.username.trim()}" already exists.`,
      };
    }

    const {salt, hash} = await hashPassword(input.password);
    const now = new Date().toISOString();
    const id = `usr-${crypto.randomBytes(6).toString('hex')}`;
    const user: StoredUserRecord = {
      id,
      username: input.username.trim(),
      displayName: input.displayName.trim(),
      role: input.role,
      passwordSalt: salt,
      passwordHash: hash,
      tokenVersion: 1,
      createdAt: now,
      updatedAt: now,
    };
    db.users[id] = user;

    // Provision a private starter farm for the new user
    const starterFarmId = `farm-${id.slice(4, 12)}-starter`;
    db.farms[starterFarmId] = buildStarterFarmRecord(
      id,
      starterFarmId,
      `${user.displayName}'s Farm · Story County, IA`
    );

    await atomicWriteDb(db);
    return {ok: true, user};
  });
}

export async function updateUserRole(
  userId: string,
  nextRole: UserRole
): Promise<
  | {ok: true; user: StoredUserRecord}
  | {ok: false; status: number; error: string}
> {
  return runSerialized(async (db) => {
    const target = db.users[userId];
    if (!target) {
      return {ok: false, status: 404, error: 'User not found.'};
    }
    if (target.role === 'admin' && nextRole !== 'admin') {
      const otherAdmins = Object.values(db.users).filter(
        (u) => u.role === 'admin' && u.id !== userId
      );
      if (otherAdmins.length === 0) {
        return {
          ok: false,
          status: 400,
          error: 'Cannot demote the last remaining administrator.',
        };
      }
    }
    if (target.role !== nextRole) {
      target.role = nextRole;
      target.tokenVersion += 1;
      target.updatedAt = new Date().toISOString();
      await atomicWriteDb(db);
    }
    return {ok: true, user: target};
  });
}

export async function resetUserPassword(
  userId: string,
  newPassword: string
): Promise<
  | {ok: true; user: StoredUserRecord}
  | {ok: false; status: number; error: string}
> {
  return runSerialized(async (db) => {
    const target = db.users[userId];
    if (!target) {
      return {ok: false, status: 404, error: 'User not found.'};
    }
    const {salt, hash} = await hashPassword(newPassword);
    target.passwordSalt = salt;
    target.passwordHash = hash;
    target.tokenVersion += 1;
    target.updatedAt = new Date().toISOString();
    await atomicWriteDb(db);
    return {ok: true, user: target};
  });
}

export async function deleteUser(
  userId: string,
  actingAdminId: string
): Promise<{ok: true} | {ok: false; status: number; error: string}> {
  return runSerialized(async (db) => {
    if (userId === actingAdminId) {
      return {
        ok: false,
        status: 400,
        error: 'You cannot delete your own active account.',
      };
    }
    const target = db.users[userId];
    if (!target) {
      return {ok: false, status: 404, error: 'User not found.'};
    }
    if (target.role === 'admin') {
      const otherAdmins = Object.values(db.users).filter(
        (u) => u.role === 'admin' && u.id !== userId
      );
      if (otherAdmins.length === 0) {
        return {
          ok: false,
          status: 400,
          error: 'Cannot delete the last remaining administrator.',
        };
      }
    }

    delete db.users[userId];
    for (const [farmId, farm] of Object.entries(db.farms)) {
      if (farm.ownerUserId === userId) {
        delete db.farms[farmId];
      }
    }
    await atomicWriteDb(db);
    return {ok: true};
  });
}

export async function bumpUserTokenVersion(userId: string): Promise<void> {
  await runSerialized(async (db) => {
    const user = db.users[userId];
    if (!user) return;
    user.tokenVersion += 1;
    user.updatedAt = new Date().toISOString();
    await atomicWriteDb(db);
  });
}

// ============================================================================
// Ownership-Scoped Farm Profile Repository
// ============================================================================

export async function listFarmSummaries(
  ownerUserId: string
): Promise<FarmProfileSummary[]> {
  return runSerialized(async (db) => {
    let owned = Object.values(db.farms).filter(
      (f) => f.ownerUserId === ownerUserId
    );
    if (owned.length === 0) {
      const owner = db.users[ownerUserId];
      const starterId = `farm-${ownerUserId.slice(4, 12) || 'usr'}-${crypto
        .randomBytes(3)
        .toString('hex')}`;
      const starter = buildStarterFarmRecord(
        ownerUserId,
        starterId,
        owner
          ? `${owner.displayName}'s Farm · Story County, IA`
          : 'My Farm · Story County, IA'
      );
      db.farms[starterId] = starter;
      await atomicWriteDb(db);
      owned = [starter];
    }

    return owned
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((f) => ({
        id: f.id,
        name: f.name,
        locationName: f.location.name,
        updatedAt: f.updatedAt,
      }));
  });
}

export async function getFarmById(
  farmId: string,
  ownerUserId: string
): Promise<FarmProfileRecord | null> {
  const db = await ensureDbFile();
  const farm = db.farms[farmId];
  if (!farm || farm.ownerUserId !== ownerUserId) {
    return null;
  }
  return farm;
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
  return runSerialized(async (db) => {
    const slugBase = input.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 36);
    let id =
      input.id ??
      `${slugBase || 'farm'}-${crypto.randomBytes(3).toString('hex')}`;

    const existing = db.farms[id];
    if (existing) {
      if (existing.ownerUserId === ownerUserId) {
        return existing;
      }
      // Avoid cross-user ID collisions by generating a unique farm ID
      id = `${slugBase || 'farm'}-${crypto.randomBytes(4).toString('hex')}`;
    }

    const now = new Date().toISOString();
    const loc = input.location ?? GLOBAL_FARM_HUBS[0];

    const record: FarmProfileRecord = {
      id,
      ownerUserId,
      name: input.name,
      createdAt: now,
      updatedAt: now,
      location: loc,
      settings: {
        currentCropId: 'corn',
        harvestMonth: new Date().getMonth(),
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
          selectedMethod: 'rain_pipes',
          completedContingencyIds: [],
        },
        pestPlan: {
          posture: 'ipm',
          scenarioOverride: 'live',
          completedPrepIds: [],
        },
        ...(input.settings ?? {}),
      },
      alertThresholds: {...DEFAULT_THRESHOLDS},
      harvestLogs: [],
      alertHistory: [],
    };
    db.farms[id] = record;
    await atomicWriteDb(db);
    return record;
  });
}

export async function patchFarmSettings(
  farmId: string,
  patch: Partial<FarmSettings> & {location?: LocationOption},
  ownerUserId: string
): Promise<FarmProfileRecord | null> {
  return runSerialized(async (db) => {
    const farm = db.farms[farmId];
    if (!farm || farm.ownerUserId !== ownerUserId) return null;
    const {location, ...settingsPatch} = patch;
    if (location && farmId !== 'north-40-iowa' && farmId !== 'block-a-punjab') {
      farm.location = location;
    }
    farm.settings = {
      ...farm.settings,
      ...settingsPatch,
    };
    farm.updatedAt = new Date().toISOString();
    await atomicWriteDb(db);
    return farm;
  });
}

export async function addHarvestLog(
  farmId: string,
  entry: HarvestLogEntry,
  ownerUserId: string
): Promise<FarmProfileRecord | null> {
  return runSerialized(async (db) => {
    const farm = db.farms[farmId];
    if (!farm || farm.ownerUserId !== ownerUserId) return null;
    const existingIdx = farm.harvestLogs.findIndex((l) => l.id === entry.id);
    if (existingIdx >= 0) {
      farm.harvestLogs[existingIdx] = entry;
    } else {
      farm.harvestLogs.unshift(entry);
    }
    farm.harvestLogs.sort((a, b) => b.harvestDate.localeCompare(a.harvestDate));
    farm.updatedAt = new Date().toISOString();
    await atomicWriteDb(db);
    return farm;
  });
}

export async function removeHarvestLog(
  farmId: string,
  logId: string,
  ownerUserId: string
): Promise<{farm: FarmProfileRecord; removed: boolean} | null> {
  return runSerialized(async (db) => {
    const farm = db.farms[farmId];
    if (!farm || farm.ownerUserId !== ownerUserId) return null;
    const before = farm.harvestLogs.length;
    farm.harvestLogs = farm.harvestLogs.filter((l) => l.id !== logId);
    const removed = farm.harvestLogs.length !== before;
    if (removed) {
      farm.updatedAt = new Date().toISOString();
      await atomicWriteDb(db);
    }
    return {farm, removed};
  });
}

export async function updateAlertThresholds(
  farmId: string,
  thresholds: AlertThresholds,
  ownerUserId: string
): Promise<FarmProfileRecord | null> {
  return runSerialized(async (db) => {
    const farm = db.farms[farmId];
    if (!farm || farm.ownerUserId !== ownerUserId) return null;
    farm.alertThresholds = thresholds;
    farm.updatedAt = new Date().toISOString();
    await atomicWriteDb(db);
    return farm;
  });
}

export async function appendAlertHistory(
  farmId: string,
  entry: DispatchedAlertLog,
  ownerUserId: string
): Promise<FarmProfileRecord | null> {
  return runSerialized(async (db) => {
    const farm = db.farms[farmId];
    if (!farm || farm.ownerUserId !== ownerUserId) return null;
    const withoutDup = farm.alertHistory.filter((a) => a.id !== entry.id);
    farm.alertHistory = [entry, ...withoutDup].slice(0, 30);
    farm.updatedAt = new Date().toISOString();
    await atomicWriteDb(db);
    return farm;
  });
}

export async function applySyncMutations(
  farmId: string,
  mutations: SyncQueueMutation[],
  ownerUserId: string
): Promise<FarmProfileRecord | null> {
  return runSerialized(async (db) => {
    const farm = db.farms[farmId];
    if (!farm || farm.ownerUserId !== ownerUserId) return null;

    for (const m of mutations) {
      if (m.type === 'settings') {
        const {location, ...settingsPatch} = m.payload;
        if (location && farmId !== 'north-40-iowa' && farmId !== 'block-a-punjab') {
          farm.location = location;
        }
        farm.settings = {...farm.settings, ...settingsPatch};
      } else if (m.type === 'thresholds') {
        farm.alertThresholds = m.payload;
      } else if (m.type === 'log_add') {
        const idx = farm.harvestLogs.findIndex((l) => l.id === m.payload.id);
        if (idx >= 0) farm.harvestLogs[idx] = m.payload;
        else farm.harvestLogs.unshift(m.payload);
      } else if (m.type === 'log_delete') {
        farm.harvestLogs = farm.harvestLogs.filter((l) => l.id !== m.payload.logId);
      } else if (m.type === 'alert_history') {
        const withoutDup = farm.alertHistory.filter((a) => a.id !== m.payload.id);
        farm.alertHistory = [m.payload, ...withoutDup].slice(0, 30);
      }
    }

    farm.harvestLogs.sort((a, b) => b.harvestDate.localeCompare(a.harvestDate));
    farm.updatedAt = new Date().toISOString();
    await atomicWriteDb(db);
    return farm;
  });
}
