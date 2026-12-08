import type {
  AiAnalyzeApiResponse,
  AlertThresholds,
  AuthKeepaliveResponse,
  AuthLoginResponse,
  AuthSessionResponse,
  AuthStatusResponse,
  AuthUser,
  DispatchedAlertLog,
  EquipmentId,
  FarmInsightBundle,
  FarmProfileRecord,
  FarmProfileSummary,
  FarmSettings,
  GeospatialIngestionPayload,
  HarvestLogEntry,
  LaborAvailability,
  LanguageCode,
  LocationOption,
  PredictApiResponse,
  SeasonalEnsoOutlook,
  SlopeClass,
  SyncQueueMutation,
  UserRole,
  WaterAvailability,
  YieldSensitivity,
} from '../types/agronomy';

// Optional in-memory bearer token mirrors the HttpOnly session cookie (never stored in localStorage/sessionStorage)
let inMemoryAuthToken: string | null = null;
let onUnauthorizedCallback: (() => void) | null = null;
let onSessionExtendedCallback: ((expiresAtIso: string) => void) | null = null;

export function setAuthToken(token: string | null): void {
  inMemoryAuthToken = token;
}

export function getAuthHeaders(): Record<string, string> {
  return {
    'X-Requested-With': 'CosmicCrisp',
    ...(inMemoryAuthToken ? {Authorization: `Bearer ${inMemoryAuthToken}`} : {}),
  };
}

export function setUnauthorizedHandler(cb: (() => void) | null): void {
  onUnauthorizedCallback = cb;
}

export function setSessionExtendedHandler(
  cb: ((expiresAtIso: string) => void) | null
): void {
  onSessionExtendedCallback = cb;
}

async function apiJson<T>(
  url: string,
  init?: RequestInit,
  options?: {skipAuthTrigger?: boolean}
): Promise<T> {
  const res = await fetch(url, {
    credentials: 'include',
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...getAuthHeaders(),
      ...(init?.headers ?? {}),
    },
  });

  const extendedIso = res.headers.get('X-Session-Expires-At');
  if (extendedIso && res.ok && onSessionExtendedCallback) {
    onSessionExtendedCallback(extendedIso);
  }

  let data: (T & {error?: string; details?: string[]}) | null = null;
  try {
    data = (await res.json()) as T & {error?: string; details?: string[]};
  } catch {
    data = null;
  }

  if (!res.ok) {
    if (res.status === 401 && !options?.skipAuthTrigger && onUnauthorizedCallback) {
      onUnauthorizedCallback();
    }
    const detailMsg = data?.details?.length ? `: ${data.details.join(', ')}` : '';
    throw new Error(`${data?.error || `HTTP ${res.status}`}${detailMsg}`);
  }
  return data as T;
}

// ============================================================================
// Authentication & Sliding Session API
// ============================================================================

export function fetchAuthStatusApi(): Promise<AuthStatusResponse> {
  return apiJson('/api/auth/status', undefined, {skipAuthTrigger: true});
}

export function fetchCurrentSessionApi(): Promise<AuthSessionResponse> {
  return apiJson('/api/auth/me', undefined, {skipAuthTrigger: true});
}

export function keepaliveSessionApi(): Promise<AuthKeepaliveResponse> {
  return apiJson('/api/auth/keepalive', {method: 'POST'});
}

export function setupAdminApi(input: {
  username: string;
  displayName: string;
  password: string;
}): Promise<AuthLoginResponse> {
  return apiJson(
    '/api/auth/setup-admin',
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
    {skipAuthTrigger: true}
  );
}

export function loginApi(input: {
  username: string;
  password: string;
}): Promise<AuthLoginResponse> {
  return apiJson(
    '/api/auth/login',
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
    {skipAuthTrigger: true}
  );
}

export function logoutApi(): Promise<{ok: boolean}> {
  return apiJson(
    '/api/auth/logout',
    {method: 'POST'},
    {skipAuthTrigger: true}
  );
}

export function listAdminUsersApi(): Promise<{users: AuthUser[]}> {
  return apiJson('/api/admin/users');
}

export function createAdminUserApi(input: {
  username: string;
  displayName: string;
  password: string;
  role: UserRole;
}): Promise<{user: AuthUser; users: AuthUser[]}> {
  return apiJson('/api/admin/users', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function updateAdminUserRoleApi(
  userId: string,
  role: UserRole
): Promise<{user: AuthUser; users: AuthUser[]}> {
  return apiJson(`/api/admin/users/${encodeURIComponent(userId)}`, {
    method: 'PATCH',
    body: JSON.stringify({role}),
  });
}

export function resetAdminUserPasswordApi(
  userId: string,
  newPassword: string
): Promise<{ok: boolean; user: AuthUser}> {
  return apiJson(
    `/api/admin/users/${encodeURIComponent(userId)}/reset-password`,
    {
      method: 'POST',
      body: JSON.stringify({newPassword}),
    }
  );
}

export function deleteAdminUserApi(
  userId: string
): Promise<{removed: boolean; users: AuthUser[]}> {
  return apiJson(`/api/admin/users/${encodeURIComponent(userId)}`, {
    method: 'DELETE',
  });
}

// ============================================================================
// Farm Profiles, Telemetry & Agronomy API
// ============================================================================

export function fetchFarmsBootstrap(farmId?: string): Promise<{
  farms: FarmProfileSummary[];
  activeFarm: FarmProfileRecord | null;
}> {
  const query = farmId ? `?farmId=${encodeURIComponent(farmId)}` : '';
  return apiJson(`/api/farms${query}`);
}

export function createFarmApi(input: {
  id?: string;
  name: string;
  location?: LocationOption;
  settings?: Partial<FarmSettings>;
}): Promise<{farm: FarmProfileRecord; farms: FarmProfileSummary[]}> {
  return apiJson('/api/farms', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function patchFarmSettingsApi(
  farmId: string,
  patch: Partial<FarmSettings> & {location?: LocationOption}
): Promise<{farm: FarmProfileRecord}> {
  return apiJson(`/api/farms/${encodeURIComponent(farmId)}/settings`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export function addHarvestLogApi(
  farmId: string,
  entry: HarvestLogEntry
): Promise<{log: HarvestLogEntry; logs: HarvestLogEntry[]}> {
  return apiJson(`/api/farms/${encodeURIComponent(farmId)}/logs`, {
    method: 'POST',
    body: JSON.stringify(entry),
  });
}

export function deleteHarvestLogApi(
  farmId: string,
  logId: string
): Promise<{removed: boolean; logs: HarvestLogEntry[]}> {
  return apiJson(
    `/api/farms/${encodeURIComponent(farmId)}/logs/${encodeURIComponent(logId)}`,
    {method: 'DELETE'}
  );
}

export function updateAlertThresholdsApi(
  farmId: string,
  thresholds: AlertThresholds
): Promise<{farm: FarmProfileRecord}> {
  return apiJson(`/api/farms/${encodeURIComponent(farmId)}/alerts/thresholds`, {
    method: 'PUT',
    body: JSON.stringify(thresholds),
  });
}

export function appendAlertHistoryApi(
  farmId: string,
  entry: DispatchedAlertLog
): Promise<{entry: DispatchedAlertLog; alertHistory: DispatchedAlertLog[]}> {
  return apiJson(`/api/farms/${encodeURIComponent(farmId)}/alerts/history`, {
    method: 'POST',
    body: JSON.stringify(entry),
  });
}

export function syncOfflineMutationsApi(
  farmId: string,
  mutations: SyncQueueMutation[]
): Promise<{farm: FarmProfileRecord; syncedCount: number}> {
  return apiJson(`/api/farms/${encodeURIComponent(farmId)}/sync`, {
    method: 'POST',
    body: JSON.stringify({mutations}),
  });
}

export function predictNextCropsApi(payload: {
  farmId?: string;
  bundle: FarmInsightBundle;
  currentCropId: string;
  harvestMonth: number;
  waterAvailability: WaterAvailability;
  laborAvailability: LaborAvailability;
  slopeClass: SlopeClass;
  ownedEquipment: EquipmentId[];
  prioritizeOwnedEquipment: boolean;
  recentHistoryCropIds: string[];
  sensitivity?: YieldSensitivity;
  thresholds?: AlertThresholds;
}): Promise<PredictApiResponse> {
  return apiJson('/api/predict', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function ingestGeospatialApi(payload: {
  lat: number;
  lon: number;
  bbox?: [number, number, number, number];
  sources?: string[];
  forceRefresh?: boolean;
}): Promise<GeospatialIngestionPayload> {
  return apiJson('/api/geospatial/ingest', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function analyzeWithAiApi(payload: {
  farmId?: string;
  lat: number;
  lon: number;
  bbox?: [number, number, number, number];
  locationName: string;
  lang: LanguageCode;
  bundle?: FarmInsightBundle;
  geospatial?: GeospatialIngestionPayload;
  forceRefresh?: boolean;
  farmerInputs: {
    currentCropId: string;
    harvestMonth: number;
    areaAcres: number;
    waterAvailability: WaterAvailability;
    laborAvailability: LaborAvailability;
    slopeClass: SlopeClass;
    ownedEquipment: EquipmentId[];
  };
}): Promise<AiAnalyzeApiResponse> {
  return apiJson('/api/ai/analyze', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function fetchSeasonalOutlookApi(loc: {
  lat: number;
  lon: number;
  name?: string;
  region?: string;
  country?: string;
}): Promise<SeasonalEnsoOutlook> {
  const qs = new URLSearchParams({
    lat: String(loc.lat),
    lon: String(loc.lon),
    name: loc.name ?? '',
    region: loc.region ?? '',
    country: loc.country ?? '',
  });
  return apiJson(`/api/seasonal-outlook?${qs.toString()}`);
}
