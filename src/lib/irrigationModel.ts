import {ECOCROP_BY_ID} from '../data/ecoCrop.ts';
import type {
  ContingencyActionItem,
  EnsoPhase,
  EnsoScenarioMode,
  FarmInsightBundle,
  IrrigationDecisionResult,
  IrrigationMethodId,
  IrrigationMethodRecommendation,
  MonthlyIrrigationBalance,
  SeasonalEnsoOutlook,
  SeasonalOutlookMonth,
  SlopeClass,
  WaterAdversityRegime,
  WaterScarcityLevel,
  WaterSourceType,
} from '../types/agronomy.ts';

const SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * Estimates monthly potential reference evapotranspiration (mm/month)
 * via Hargreaves-calibrated solar & temperature curve when upstream ET0 isn't provided.
 */
export function estimateMonthlyEt0Mm(
  tempC: number,
  solarKwhM2: number,
  humidityPct: number,
  daysInMonth = 30
): number {
  const safeTemp = Number.isFinite(tempC) ? tempC : 18;
  const safeSolarKwh = Number.isFinite(solarKwhM2) ? solarKwhM2 : 4.2;
  // Convert NASA POWER kWh/m²/day to MJ/m²/day (1 kWh/m² = 3.6 MJ/m²) for FAO-56 Hargreaves/Jensen-Haise ET0
  const solarMjM2 = Math.max(2.5, safeSolarKwh * 3.6);
  const rhFactor = 1 - clamp((humidityPct - 55) * 0.004, -0.18, 0.22);
  const dailyMm = Math.max(
    0.45,
    0.0135 * Math.max(4, safeTemp + 17.8) * (solarMjM2 / 2.45) * rhFactor
  );
  return Math.round(dailyMm * daysInMonth);
}

/**
 * Builds an offline/benchmark 6-month seasonal outlook from NASA POWER monthly normals
 * when live NOAA/Open-Meteo calls are unavailable.
 */
export function buildFallbackSeasonalOutlook(
  bundle: FarmInsightBundle
): SeasonalEnsoOutlook {
  const now = new Date();
  const startMonth = now.getMonth();
  const startYear = now.getFullYear();
  const months: SeasonalOutlookMonth[] = [];

  for (let offset = 0; offset < 6; offset++) {
    const absMonth = startMonth + offset;
    const year = startYear + Math.floor(absMonth / 12);
    const monthIndex = absMonth % 12;
    const monthKey = `${year}-${String(monthIndex + 1).padStart(2, '0')}`;
    const mc =
      bundle.monthlyClimate.find((m) => m.monthIndex === monthIndex) ??
      bundle.monthlyClimate[0];

    const normalPrecip = mc?.precipMm ?? 65;
    const normalTemp = mc?.tempC ?? 18;
    const solar = mc?.solarKwhM2 ?? 4.2;
    const rh = mc?.relativeHumidityPct ?? 62;
    const days = new Date(year, monthIndex + 1, 0).getDate();
    const et0 = estimateMonthlyEt0Mm(normalTemp, solar, rh, days);

    months.push({
      monthKey,
      monthIndex,
      monthLabel: `${SHORT_MONTHS[monthIndex]} ${String(year).slice(-2)}`,
      precipMeanMm: Math.round(normalPrecip),
      precipP10Mm: Math.round(normalPrecip * 0.52),
      precipP90Mm: Math.round(normalPrecip * 1.65),
      normalPrecipMm: Math.round(normalPrecip),
      tempMeanC: Number(normalTemp.toFixed(1)),
      normalTempC: Number(normalTemp.toFixed(1)),
      et0Mm: et0,
      heavyRainDaysAvg: normalPrecip >= 130 ? 2.4 : normalPrecip >= 80 ? 1.1 : 0.3,
    });
  }

  return {
    fetchedAt: new Date().toISOString(),
    source: 'regional_benchmark',
    currentSeasonLabel: 'Historical Climatology Baseline',
    oniValueC: 0.0,
    oniTrendDeltaC: 0.0,
    phase: 'neutral',
    probabilities: {
      elNinoPct: 33,
      neutralPct: 44,
      laNinaPct: 23,
    },
    ensoSummaryNote:
      'Using NASA POWER 5-year monthly normals offline; toggle El Niño or La Niña scenarios below to stress-test water supply and flood drainage.',
    months,
  };
}

export interface TeleconnectionEffect {
  label: string;
  rainShiftPct: number;
  tempShiftC: number;
  stormBoost: number;
}

/**
 * Computes regional ENSO rainfall/temperature teleconnections from parcel coordinates
 * so El Niño / La Niña scenarios behave realistically across hemispheres & monsoon belts.
 */
export function resolveTeleconnection(
  lat: number,
  lon: number,
  scenario: EnsoPhase
): TeleconnectionEffect {
  if (scenario === 'neutral') {
    return {
      label: 'ENSO-Neutral baseline',
      rainShiftPct: 0,
      tempShiftC: 0,
      stormBoost: 1,
    };
  }

  const isMonsoonIndoPac = lon >= 65 && lon <= 155 && lat >= -40 && lat <= 38;
  const isSouthernUsWest = lon >= -126 && lon <= -75 && lat >= 24 && lat <= 38;
  const isNorthernMidwest = lon >= -115 && lon <= -70 && lat > 38 && lat <= 55;
  const isSouthAmericaSouth = lon >= -72 && lon <= -45 && lat <= -18;

  if (scenario === 'el_nino') {
    if (isMonsoonIndoPac) {
      return {
        label: 'El Niño weakens monsoon rainfall & raises peak ET0 demand',
        rainShiftPct: -24,
        tempShiftC: 1.4,
        stormBoost: 0.85,
      };
    }
    if (isSouthernUsWest || isSouthAmericaSouth) {
      return {
        label: 'El Niño amplifies storm tracks & heavy winter/spring rain risk',
        rainShiftPct: 32,
        tempShiftC: -0.3,
        stormBoost: 1.45,
      };
    }
    if (isNorthernMidwest) {
      return {
        label: 'El Niño warms northern soils early with episodic spring storms',
        rainShiftPct: 12,
        tempShiftC: 1.1,
        stormBoost: 1.2,
      };
    }
    return {
      label: 'El Niño shifts subtropical jet & elevates rainfall variability',
      rainShiftPct: 10,
      tempShiftC: 0.8,
      stormBoost: 1.18,
    };
  }

  // La Niña
  if (isMonsoonIndoPac) {
    return {
      label: 'La Niña intensifies monsoon deluges & floodwater drainage load',
      rainShiftPct: 28,
      tempShiftC: -0.5,
      stormBoost: 1.4,
    };
  }
  if (isSouthernUsWest || isSouthAmericaSouth) {
    return {
      label: 'La Niña dries southern storm tracks, raising irrigation scarcity',
      rainShiftPct: -28,
      tempShiftC: 1.3,
      stormBoost: 0.78,
    };
  }
  if (isNorthernMidwest) {
    return {
      label: 'La Niña sharpens continental drought risk & mid-season heat',
      rainShiftPct: -18,
      tempShiftC: 1.0,
      stormBoost: 0.88,
    };
  }
  return {
    label: 'La Niña favors drier spells with higher evaporative water demand',
    rainShiftPct: -16,
    tempShiftC: 0.9,
    stormBoost: 0.9,
  };
}

/**
 * Estimates crop coefficient (Kc) by month relative to growing season, harvest month,
 * and species water-demand profile from FAO EcoCrop.
 */
function estimateCropKcForMonth(
  cropId: string,
  monthIndex: number,
  harvestMonth: number
): number {
  const eco = ECOCROP_BY_ID[cropId];
  const cat = eco?.CAT ?? 'Cereals';
  const cycleMonths = clamp(Math.round((eco?.growingDays ?? 120) / 30), 2, 11);
  const waterNeedMm = eco?.waterNeedMm ?? 550;
  const demandScale = clamp(0.88 + (waterNeedMm - 500) / 2200, 0.82, 1.14);

  if (cat === 'Fruits & Orchards' || eco?.LIFE_FORM === 'Perennial') {
    const distFromHarvest = (harvestMonth - monthIndex + 12) % 12;
    const baseKc =
      distFromHarvest >= 1 && distFromHarvest <= 4
        ? 1.0
        : distFromHarvest === 0
        ? 0.82
        : 0.6;
    return clamp(baseKc * demandScale, 0.45, 1.2);
  }

  const monthsBeforeHarvest = (harvestMonth - monthIndex + 12) % 12;
  if (monthsBeforeHarvest > cycleMonths) {
    return 0.4;
  }
  const progress = 1 - monthsBeforeHarvest / Math.max(1, cycleMonths);
  let baseKc: number;
  if (progress < 0.22) {
    baseKc = 0.54;
  } else if (progress < 0.45) {
    baseKc = 0.82;
  } else if (progress < 0.82) {
    baseKc = cropId === 'rice' ? 1.18 : 1.06;
  } else {
    baseKc = 0.72;
  }
  return clamp(baseKc * demandScale, 0.42, 1.24);
}

/**
 * Derives soil available water capacity (mm/m), effective infiltration fraction,
 * and surface runoff / drainage bottleneck from SoilGrids + slope.
 */
function computeSoilHydrology(bundle: FarmInsightBundle, slopeClass: SlopeClass): {
  awcMmPerM: number;
  effectiveRainRatio: number;
  drainageBottleneck: number;
  runoffCaptureEff: number;
} {
  const clay = bundle.soil.clayPct ?? 25;
  const sand = bundle.soil.sandPct ?? 35;
  const soc = bundle.soil.socGKg ?? 16;

  const rawAwc = 135 + clay * 0.45 - sand * 0.72 + Math.min(28, soc * 0.8);
  const awcMmPerM = Math.round(clamp(rawAwc, 65, 225));

  const slopePenalty =
    slopeClass === 'steep' ? 0.2 : slopeClass === 'gentle' ? 0.08 : 0.0;
  const clayRunoffPenalty = clay >= 36 ? 0.09 : 0;
  const effectiveRainRatio = clamp(0.86 - slopePenalty - clayRunoffPenalty, 0.54, 0.9);

  const drainageBottleneck = clamp(
    (clay >= 35 ? 0.55 : clay >= 27 ? 0.3 : 0.12) +
      (slopeClass === 'flat' ? 0.25 : 0.05),
    0.1,
    0.92
  );

  // Practical percentage of excess storm surplus capturable into lined ponds/basins
  const runoffCaptureEff = clamp(
    0.58 +
      (slopeClass === 'steep' ? 0.12 : slopeClass === 'gentle' ? 0.08 : 0) +
      (clay >= 30 ? 0.08 : 0) -
      (sand >= 55 ? 0.12 : 0),
    0.42,
    0.78
  );

  return {awcMmPerM, effectiveRainRatio, drainageBottleneck, runoffCaptureEff};
}

function methodShortName(id: IrrigationMethodId): string {
  switch (id) {
    case 'drainage':
      return 'Flood Drainage & Rainwater Harvesting';
    case 'drip':
      return 'Drip / Subsurface Drip (SDI)';
    case 'sprinkler':
      return 'Center Pivot / Sprinkler';
    case 'rain_pipes':
      return 'Rain Pipes (Micro-Spray)';
    case 'furrow':
      return 'Furrow / Surface Basin';
  }
}

function methodDryActionSummary(id: IrrigationMethodId, peakCanopy: boolean): string {
  const stage = peakCanopy ? 'peak-Kc canopy' : 'vegetative stage';
  switch (id) {
    case 'drip':
      return `Run pulsed root-zone drip cycles (${stage}) with soil-moisture verification`;
    case 'sprinkler':
      return `Schedule low-evaporation dawn sprinkler passes (${stage})`;
    case 'rain_pipes':
      return `Deploy Rain Pipes at dawn/dusk for low-head deficit passes (${stage})`;
    case 'furrow':
      return `Run controlled furrow/basin sets (${stage}) with tailwater recovery`;
    case 'drainage':
      return `Release stored rainwater-pond reserve via backup lines (${stage})`;
  }
}

export function evaluateIrrigationPlan(params: {
  bundle: FarmInsightBundle;
  outlook: SeasonalEnsoOutlook | null;
  cropId: string;
  harvestMonth: number;
  areaAcres: number;
  slopeClass: SlopeClass;
  scenarioMode: EnsoScenarioMode;
  scarcityLevel: WaterScarcityLevel;
  waterSource: WaterSourceType;
}): IrrigationDecisionResult {
  const {
    bundle,
    cropId,
    harvestMonth,
    areaAcres,
    slopeClass,
    scenarioMode,
    scarcityLevel,
    waterSource,
  } = params;

  const baseOutlook = params.outlook ?? buildFallbackSeasonalOutlook(bundle);
  const activeScenario: EnsoPhase =
    scenarioMode === 'live' ? baseOutlook.phase : scenarioMode;

  const tele = resolveTeleconnection(
    bundle.location.lat,
    bundle.location.lon,
    activeScenario
  );
  const stressFactor = scenarioMode === 'live' ? 0.35 : 1.0;
  const hydro = computeSoilHydrology(bundle, slopeClass);
  const eco = ECOCROP_BY_ID[cropId];
  const cropName = eco?.CommonName ?? cropId;

  const isOrchardOrVeg =
    eco?.CAT === 'Fruits & Orchards' || eco?.CAT === 'Vegetables & Specialty';
  const isBroadacreRow =
    eco?.CAT === 'Cereals' ||
    eco?.CAT === 'Oilseeds & Fiber' ||
    eco?.CAT === 'Forage & Cover Crops';
  const isRowSmallholderCrop =
    eco?.CAT === 'Legumes' ||
    eco?.CAT === 'Tubers & Roots' ||
    eco?.CAT === 'Vegetables & Specialty';
  const isPaddyRice = cropId === 'rice';
  const isSteep = slopeClass === 'steep';
  const isSandy = (bundle.soil.sandPct ?? 35) >= 55;
  const isClay = (bundle.soil.clayPct ?? 25) >= 34;

  // Step 1: Compute monthly precipitation, crop ETc, effective rain, deficit & drainage surplus
  let total6MoPrecipMm = 0;
  let total6MoEffectiveRainMm = 0;
  let total6MoCropEtcMm = 0;
  let total6MoIrrigationNeedMm = 0;
  let total6MoDrainageSurplusMm = 0;
  let floodAlertMonths = 0;
  let droughtAlertMonths = 0;

  const prelimMonths = baseOutlook.months.slice(0, 6).map((m) => {
    const rainScale = 1 + (tele.rainShiftPct / 100) * stressFactor;
    const tempShift = tele.tempShiftC * stressFactor;

    const forecastPrecipMm = Math.max(2, Math.round(m.precipMeanMm * rainScale));
    const p10PrecipMm = Math.max(1, Math.round(m.precipP10Mm * rainScale));
    const p90PrecipMm = Math.max(
      forecastPrecipMm + 12,
      Math.round(
        m.precipP90Mm * rainScale * (scenarioMode === 'live' ? 1 : tele.stormBoost)
      )
    );

    const tempC = Number((m.tempMeanC + tempShift).toFixed(1));
    const et0Adjusted = Math.max(
      18,
      Math.round(m.et0Mm * (1 + tempShift * 0.032))
    );

    const cropKc = Number(
      estimateCropKcForMonth(cropId, m.monthIndex, harvestMonth).toFixed(2)
    );
    const cropEtcMm = Math.round(et0Adjusted * cropKc);
    const effectiveRainMm = Math.round(
      forecastPrecipMm * hydro.effectiveRainRatio
    );
    const netBalanceMm = effectiveRainMm - cropEtcMm;

    const irrigationNeedMm = netBalanceMm < 0 ? Math.abs(netBalanceMm) : 0;

    // Count both root-zone saturation excess and heavy storm surface runoff when rain > crop ETc
    const rootExcess = Math.max(0, netBalanceMm - 15);
    const stormSurfaceRunoff =
      forecastPrecipMm > cropEtcMm + 20
        ? Math.round((forecastPrecipMm - effectiveRainMm) * 0.45)
        : 0;
    const drainageSurplusMm =
      forecastPrecipMm > cropEtcMm + 20
        ? Math.round(rootExcess + stormSurfaceRunoff)
        : 0;

    const heavyStormRisk =
      (p90PrecipMm >= 205 && forecastPrecipMm >= 125) ||
      drainageSurplusMm >= 48 ||
      (m.heavyRainDaysAvg * tele.stormBoost >= 2.4 &&
        drainageSurplusMm >= 22 &&
        hydro.drainageBottleneck >= 0.45);

    const floodRisk: 'low' | 'moderate' | 'high' =
      drainageSurplusMm >= 65 ||
      (p90PrecipMm >= 230 && forecastPrecipMm >= 140) ||
      (forecastPrecipMm >= cropEtcMm * 1.65 && forecastPrecipMm >= 125)
        ? 'high'
        : heavyStormRisk || drainageSurplusMm >= 32
        ? 'moderate'
        : 'low';

    const droughtToleranceOffset = Math.round(((eco?.droughtTolerance ?? 0.5) - 0.5) * 18);
    const highDeficitThreshold = 80 + droughtToleranceOffset;
    const modDeficitThreshold = 38 + Math.round(droughtToleranceOffset * 0.5);

    const droughtRisk: 'low' | 'moderate' | 'high' =
      irrigationNeedMm >= highDeficitThreshold ||
      (irrigationNeedMm >= 52 && scarcityLevel === 'severe')
        ? 'high'
        : irrigationNeedMm >= modDeficitThreshold ||
          (irrigationNeedMm >= 25 && p10PrecipMm < 16)
        ? 'moderate'
        : 'low';

    if (floodRisk !== 'low') floodAlertMonths++;
    if (droughtRisk !== 'low') droughtAlertMonths++;

    total6MoPrecipMm += forecastPrecipMm;
    total6MoEffectiveRainMm += effectiveRainMm;
    total6MoCropEtcMm += cropEtcMm;
    total6MoIrrigationNeedMm += irrigationNeedMm;
    total6MoDrainageSurplusMm += drainageSurplusMm;

    const normal = Math.max(10, m.normalPrecipMm);
    const precipAnomalyPct = Math.round(
      ((forecastPrecipMm - normal) / normal) * 100
    );

    return {
      monthKey: m.monthKey,
      monthIndex: m.monthIndex,
      monthLabel: m.monthLabel,
      forecastPrecipMm,
      p10PrecipMm,
      p90PrecipMm,
      normalPrecipMm: m.normalPrecipMm,
      precipAnomalyPct,
      tempC,
      et0Mm: et0Adjusted,
      cropKc,
      cropEtcMm,
      effectiveRainMm,
      netBalanceMm,
      irrigationNeedMm,
      drainageSurplusMm,
      floodRisk,
      droughtRisk,
    };
  });

  // Step 2: Classify Water Adversity Scale (-100 Drought .. 0 Balanced .. +100 Flood) & 5 Regimes
  const waterCoverageRatio = Number(
    (total6MoEffectiveRainMm / Math.max(1, total6MoCropEtcMm)).toFixed(2)
  );
  const harvestableRunoffMm = Math.round(
    total6MoDrainageSurplusMm * hydro.runoffCaptureEff
  );

  const deficitRatio = total6MoIrrigationNeedMm / Math.max(1, total6MoCropEtcMm);
  const surplusRatio = total6MoDrainageSurplusMm / Math.max(1, total6MoCropEtcMm);

  const dryPressure = clamp(
    deficitRatio * 96 +
      droughtAlertMonths * 8 +
      (scarcityLevel === 'severe' && total6MoIrrigationNeedMm >= 60 ? 10 : 0),
    0,
    100
  );
  const wetPressure = clamp(
    surplusRatio * 94 +
      floodAlertMonths * 11 +
      (waterCoverageRatio > 1.2 ? (waterCoverageRatio - 1.2) * 48 : 0),
    0,
    100
  );
  const adversityIndex = Math.round(clamp(wetPressure - dryPressure, -100, 100));

  const hasSignificantFlood =
    floodAlertMonths >= 2 ||
    total6MoDrainageSurplusMm >= 90 ||
    waterCoverageRatio >= 1.25;
  const hasSignificantDrought =
    droughtAlertMonths >= 2 && total6MoIrrigationNeedMm >= 85;

  let regime: WaterAdversityRegime;
  if (
    floodAlertMonths >= 2 &&
    droughtAlertMonths >= 2 &&
    total6MoDrainageSurplusMm >= 60 &&
    total6MoIrrigationNeedMm >= 95
  ) {
    regime = 'volatile_swing';
  } else if (
    hasSignificantFlood &&
    total6MoDrainageSurplusMm >= total6MoIrrigationNeedMm * 0.8
  ) {
    regime = 'excess_rain_flood';
  } else if (
    waterCoverageRatio < 0.58 ||
    total6MoIrrigationNeedMm >= 225 ||
    (droughtAlertMonths >= 4 && total6MoIrrigationNeedMm >= 155)
  ) {
    regime = 'severe_drought';
  } else if (
    waterCoverageRatio < 0.85 ||
    total6MoIrrigationNeedMm >= 95 ||
    (hasSignificantDrought && total6MoDrainageSurplusMm < 60 && waterCoverageRatio < 0.92)
  ) {
    regime = 'moderate_deficit';
  } else if (total6MoDrainageSurplusMm >= 75 || waterCoverageRatio >= 1.22) {
    regime = 'excess_rain_flood';
  } else {
    regime = 'balanced';
  }

  // Step 3: Score all 5 methods dynamically by regime, crop, farm scale, slope, soil & supply
  const baselineFurrowGross = Math.round(total6MoIrrigationNeedMm / 0.54);
  const lowIrrigationNeed = total6MoIrrigationNeedMm < 35;

  // Compute raw suitability scores for the 4 active irrigation delivery systems first
  const dripScoreRaw =
    (regime === 'severe_drought'
      ? 76
      : regime === 'moderate_deficit'
      ? 70
      : regime === 'balanced'
      ? 66
      : regime === 'volatile_swing'
      ? 64
      : 44) +
    (isOrchardOrVeg ? 16 : isRowSmallholderCrop ? 6 : -3) +
    (scarcityLevel === 'severe' ? 12 : scarcityLevel === 'moderate' ? 4 : -6) +
    (isSteep ? 12 : slopeClass === 'gentle' ? 4 : 0) +
    (isSandy ? 6 : 0) +
    (waterSource === 'canal' ? -6 : waterSource === 'well' ? 4 : 2) +
    (isPaddyRice ? -28 : 0) +
    (regime === 'excess_rain_flood' && lowIrrigationNeed ? -10 : 0);

  const sprinklerScoreRaw =
    (regime === 'balanced'
      ? 72
      : regime === 'moderate_deficit'
      ? 70
      : regime === 'severe_drought'
      ? 54
      : regime === 'volatile_swing'
      ? 58
      : 40) +
    (isBroadacreRow && !isPaddyRice ? 13 : isOrchardOrVeg ? -12 : -2) +
    (areaAcres >= 60 ? 6 : areaAcres < 20 ? -8 : 0) +
    (scarcityLevel === 'abundant' ? 12 : scarcityLevel === 'moderate' ? 3 : -14) +
    (slopeClass === 'flat' ? 6 : slopeClass === 'gentle' ? 2 : -16) +
    (isPaddyRice ? -18 : 0) +
    (regime === 'excess_rain_flood' && lowIrrigationNeed ? -8 : 0);

  const rainPipesScoreRaw =
    (regime === 'severe_drought'
      ? 70
      : regime === 'moderate_deficit'
      ? 65
      : regime === 'volatile_swing'
      ? 66
      : regime === 'balanced'
      ? 60
      : 44) +
    (isRowSmallholderCrop ? 12 : isOrchardOrVeg ? -4 : isBroadacreRow ? -5 : 2) +
    (areaAcres <= 50 ? 9 : areaAcres >= 120 ? -8 : 0) +
    (scarcityLevel === 'severe' ? 11 : scarcityLevel === 'moderate' ? 5 : -8) +
    (waterSource === 'rain_harvest' ? 10 : waterSource === 'well' ? 2 : 0) +
    (isSandy ? 4 : 0) +
    (isSteep ? -6 : 0) +
    (isPaddyRice ? -20 : 0) +
    (regime === 'excess_rain_flood' && lowIrrigationNeed ? -10 : 0);

  const furrowScoreRaw =
    (regime === 'balanced'
      ? 50
      : regime === 'moderate_deficit'
      ? 48
      : regime === 'severe_drought'
      ? 30
      : regime === 'volatile_swing'
      ? 44
      : 36) +
    (isPaddyRice ? 36 : 0) +
    (scarcityLevel === 'abundant' ? 16 : scarcityLevel === 'moderate' ? -8 : -24) +
    (slopeClass === 'flat' ? 8 : -22) +
    (waterSource === 'canal' ? 8 : -2) +
    (isSandy ? -16 : 4) +
    (regime === 'excess_rain_flood' ? -12 : 0);

  let drainageScoreRaw =
    (regime === 'excess_rain_flood'
      ? 86
      : regime === 'volatile_swing'
      ? 84
      : regime === 'balanced'
      ? 52
      : regime === 'moderate_deficit'
      ? 36
      : 26) +
    (regime === 'excess_rain_flood' || regime === 'volatile_swing'
      ? Math.min(10, Math.round(total6MoDrainageSurplusMm / 24))
      : 0) +
    (hydro.drainageBottleneck >= 0.45 ? 6 : 0) +
    (isClay ? 3 : 0) +
    (waterSource === 'rain_harvest' ? 12 : 0) +
    (floodAlertMonths === 1 && regime === 'balanced' ? 10 : 0) +
    (regime === 'severe_drought' && total6MoDrainageSurplusMm === 0 ? -8 : 0);

  // Identify the best-fit delivery method (used as Standby Backup in balanced & dry-window partner in wet swings)
  const deliveryCandidates: Array<{id: IrrigationMethodId; score: number}> = [
    {id: 'drip' as IrrigationMethodId, score: clamp(dripScoreRaw, 18, 96)},
    {id: 'sprinkler' as IrrigationMethodId, score: clamp(sprinklerScoreRaw, 18, 96)},
    {id: 'rain_pipes' as IrrigationMethodId, score: clamp(rainPipesScoreRaw, 18, 96)},
    {id: 'furrow' as IrrigationMethodId, score: clamp(furrowScoreRaw, 18, 96)},
  ].sort((a, b) => b.score - a.score);

  const standbyBackupMethodId = deliveryCandidates[0].id;
  const topDeliveryScore = deliveryCandidates[0].score;

  // Enforce clean regime consistency invariants:
  // - In excess_rain_flood or volatile_swing, Drainage + Rainwater Harvesting leads decisively.
  // - In balanced, standby irrigation backup stays primary while drainage remains a secondary watch item.
  const finalDrainageScore =
    regime === 'excess_rain_flood' || regime === 'volatile_swing'
      ? Math.round(clamp(Math.max(drainageScoreRaw, 88), 88, 98))
      : regime === 'balanced'
      ? Math.round(clamp(Math.min(drainageScoreRaw, topDeliveryScore - 8), 28, 76))
      : Math.round(clamp(drainageScoreRaw, 20, 74));

  const capDeliveryScore = (raw: number): number => {
    const clamped = clamp(raw, 18, 96);
    if (regime === 'excess_rain_flood') {
      return Math.round(Math.min(clamped, finalDrainageScore - 14));
    }
    if (regime === 'volatile_swing') {
      return Math.round(Math.min(clamped, finalDrainageScore - 8));
    }
    return Math.round(clamped);
  };

  const standbyShort = methodShortName(standbyBackupMethodId);

  const rawMethods: Array<{
    methodId: IrrigationMethodId;
    name: string;
    shortLabel: string;
    effPct: number;
    capexHa: number;
    opexHa: number;
    scarcityFit: 'optimal' | 'good' | 'poor';
    floodResilience: 'high' | 'moderate' | 'low';
    score: number;
    rationale: string;
    bestUseCase: string;
    contingencyNote: string;
  }> = [
    {
      methodId: 'drainage',
      name: 'Flood Drainage & Rainwater Harvesting Storage',
      shortLabel: 'Drainage + Harvest',
      effPct: 86,
      capexHa: 920,
      opexHa: 65,
      scarcityFit: waterSource === 'rain_harvest' ? 'optimal' : 'good',
      floodResilience: 'high',
      score: finalDrainageScore,
      rationale:
        regime === 'excess_rain_flood'
          ? `Forecasted effective rain covers ${Math.round(waterCoverageRatio * 100)}% of ${cropName} demand with heavy runoff surplus—prioritize surface/subsurface drainage to protect roots from waterlogging while routing ~${harvestableRunoffMm} mm of capturable runoff into lined storage ponds.`
          : regime === 'volatile_swing'
          ? `Captures ~${harvestableRunoffMm} mm of surplus rainfall during wet flood-risk months into lined farm ponds so stored water directly feeds ${standbyShort} during dry-deficit months.`
          : 'Prevents root-zone hypoxia and nitrate leaching during heavy storms while storing runoff in lined ponds for dry-period reuse.',
      bestUseCase:
        'Excess-rainfall regions, wet-phase ENSO flood seasons, heavy clay flats, and rainwater-harvesting parcels.',
      contingencyNote: `Route storm drainage through silt-trap weirs into farm storage ponds, paired with ${standbyShort} if a mid-season dry window opens.`,
    },
    {
      methodId: 'drip',
      name: 'Drip / Subsurface Drip (SDI)',
      shortLabel: 'Drip / SDI',
      effPct: 92,
      capexHa: 1850,
      opexHa: 135,
      scarcityFit: 'optimal',
      floodResilience: 'moderate',
      score: capDeliveryScore(dripScoreRaw),
      rationale:
        regime === 'balanced' && standbyBackupMethodId === 'drip'
          ? `Rainfall already covers ~${Math.round(waterCoverageRatio * 100)}% of ${cropName} demand; keep Drip/SDI on low-intervention standby for precision root-zone top-ups during unexpected warm dry spells.`
          : 'Delivers pressurized water directly to the root zone at ~92% efficiency with minimal wind drift, evaporation, or canopy wetting.',
      bestUseCase:
        'Orchards, specialty vegetables, steep slopes, sandy soils, and severe multi-month water deficits.',
      contingencyNote:
        waterSource === 'canal'
          ? 'Install sand media + disc filtration to handle muddy storm canal water and prevent emitter clogging.'
          : 'Flush lateral end-caps after heavy rain events to expel silt and verify pressure regulators.',
    },
    {
      methodId: 'sprinkler',
      name: 'Center Pivot / Overhead Sprinkler',
      shortLabel: 'Sprinkler',
      effPct: 76,
      capexHa: 1450,
      opexHa: 165,
      scarcityFit: 'good',
      floodResilience: 'moderate',
      score: capDeliveryScore(sprinklerScoreRaw),
      rationale:
        regime === 'balanced' && standbyBackupMethodId === 'sprinkler'
          ? `Forecasted rain meets ~${Math.round(waterCoverageRatio * 100)}% of ${cropName} demand—no active irrigation push needed. Keep Center Pivot/Sprinkler on standby for rapid uniform coverage if a dry spell hits flowering.`
          : 'Uniform low-labor broadacre coverage (~76% efficiency) suited for flat to gently rolling cereals, oilseeds, and forage.',
      bestUseCase:
        'Broadacre corn, wheat, soybeans, and forage on flat-to-gentle parcels with reliable well or canal flow.',
      contingencyNote:
        'Use low-elevation spray nozzles (LEPA) during windy hot spells; shut down before P90 storm fronts to prevent lodging and foliar fungus.',
    },
    {
      methodId: 'rain_pipes',
      name: 'Rain Pipes (Perforated Micro-Spray)',
      shortLabel: 'Rain Pipes',
      effPct: 82,
      capexHa: 540,
      opexHa: 95,
      scarcityFit: 'optimal',
      floodResilience: 'high',
      score: capDeliveryScore(rainPipesScoreRaw),
      rationale:
        regime === 'balanced' && standbyBackupMethodId === 'rain_pipes'
          ? `Rainfall covers ~${Math.round(waterCoverageRatio * 100)}% of ${cropName} demand—keep portable low-head Rain Pipe coils stored as a quick-deploy backup only if dry streaks exceed 10–14 days.`
          : 'Portable low-pressure perforated laterals deliver fine micro-droplets (~82% efficiency) at low capital cost and coil up swiftly ahead of storms.',
      bestUseCase:
        'Small-to-medium plots (≤50 ac), water-scarce legumes/vegetables, rainwater-pond gravity feeds, and limited pump budgets.',
      contingencyNote:
        'Uncouple and store portable laterals off low headlands before heavy storm bands; flush inlet screens after pond recharge.',
    },
    {
      methodId: 'furrow',
      name: 'Furrow / Surface Basin Irrigation',
      shortLabel: 'Furrow / Basin',
      effPct: 54,
      capexHa: 280,
      opexHa: 115,
      scarcityFit: 'poor',
      floodResilience: 'moderate',
      score: capDeliveryScore(furrowScoreRaw),
      rationale:
        isPaddyRice
          ? 'Laser-leveled surface basins match flooded paddy rice hydrology on flat clay soils when canal water is abundant.'
          : 'Lowest upfront hardware cost, but ~46% water is lost to deep percolation and surface evaporation under dry conditions.',
      bestUseCase:
        'Flat clay-loam paddy rice basins and level fields with abundant surface canal allocations.',
      contingencyNote:
        'Grade tailwater ditches so surface furrows double as emergency stormwater relief channels during intense rain events.',
    },
  ];

  const methods: IrrigationMethodRecommendation[] = rawMethods
    .map((m) => {
      const seasonalAppliedWaterMm =
        m.methodId === 'drainage' && total6MoIrrigationNeedMm === 0
          ? 0
          : Math.round(total6MoIrrigationNeedMm / (m.effPct / 100));
      const waterSavedVsFurrowPct =
        total6MoIrrigationNeedMm < 25 || m.methodId === 'furrow'
          ? 0
          : Math.max(
              0,
              Math.round(
                ((baselineFurrowGross - seasonalAppliedWaterMm) /
                  Math.max(1, baselineFurrowGross)) *
                  100
              )
            );
      return {
        methodId: m.methodId,
        name: m.name,
        shortLabel: m.shortLabel,
        score: m.score,
        applicationEfficiencyPct: m.effPct,
        seasonalAppliedWaterMm,
        waterSavedVsFurrowPct,
        scarcityFit: m.scarcityFit,
        floodResilience: m.floodResilience,
        estCapexUsdPerHa: m.capexHa,
        estSeasonalOpexUsdPerHa: m.opexHa,
        rationale: m.rationale,
        bestUseCase: m.bestUseCase,
        contingencyNote: m.contingencyNote,
      };
    })
    .sort((a, b) => b.score - a.score);

  const topMethod = methods[0];

  // Step 4: Finalize monthly action summaries using the farm's actual top delivery / drainage strategy
  const activeDryMethodId =
    topMethod.methodId === 'drainage' ? standbyBackupMethodId : topMethod.methodId;

  const monthlyBalances: MonthlyIrrigationBalance[] = prelimMonths.map((m) => {
    let recommendedFocus: IrrigationMethodId = activeDryMethodId;
    let actionSummary =
      'Rainfall within crop demand — monitor soil moisture; no active irrigation required';

    if (m.floodRisk === 'high') {
      recommendedFocus = 'drainage';
      actionSummary =
        'Open field drainage & divert excess storm runoff into storage pond; halt irrigation';
    } else if (m.floodRisk === 'moderate' && m.drainageSurplusMm >= 20) {
      recommendedFocus = 'drainage';
      actionSummary =
        'Inspect outlet ditches & capture surplus runoff into retention storage before P90 storms';
    } else if (m.droughtRisk === 'high' || m.irrigationNeedMm >= 42) {
      recommendedFocus = activeDryMethodId;
      actionSummary = methodDryActionSummary(activeDryMethodId, m.cropKc >= 0.95);
    } else if (m.irrigationNeedMm >= 18) {
      recommendedFocus = activeDryMethodId;
      actionSummary =
        regime === 'balanced'
          ? `Light standby ${methodShortName(activeDryMethodId).split(' ')[0]} top-up only if 16-day rain falls short`
          : `Supplemental deficit pass (${m.cropKc >= 0.95 ? 'peak canopy Kc' : 'vegetative stage'})`;
    } else if (m.floodRisk === 'moderate') {
      recommendedFocus = 'drainage';
      actionSummary =
        'Watch P90 storm band; keep headland ditches clear and delay fertilizer passes';
    }

    return {
      ...m,
      actionSummary,
      recommendedFocus,
    };
  });

  // Step 5: Build regime-specific headlines, guidance & 2-column contingency playbook
  const coveragePct = Math.round(waterCoverageRatio * 100);
  let regimeLabel: string;
  let regimeHeadline: string;
  let regimeGuidance: string;
  let playbookLeftTitle: string;
  let playbookRightTitle: string;
  let contingencyActions: ContingencyActionItem[];

  if (regime === 'excess_rain_flood') {
    regimeLabel = 'Excess Rain & Flood Risk';
    regimeHeadline = 'Prioritize Flood Drainage & Rainwater Harvesting Storage';
    regimeGuidance = `Projected effective rainfall covers ${coveragePct}% of ${cropName} demand with ${floodAlertMonths} wet-risk month(s). Pause irrigation expansion, clear root-zone drainage to prevent hypoxia and nutrient leaching, and capture ~${harvestableRunoffMm} mm of surplus runoff into lined storage ponds for drier periods.`;
    playbookLeftTitle = 'Flood Drainage & Root-Zone Protection';
    playbookRightTitle = 'Rainwater Harvesting & Storage Reuse';
    contingencyActions = [
      {
        id: 'act-drainage-outlets',
        category: 'flood',
        column: 'left',
        priority: 'critical',
        title: 'Clear perimeter ditches, tile outlets, and emergency relief furrows',
        detail:
          'Remove silt and crop residue from field headlands and culverts before P90 storm bands arrive so standing water drains within 24 hours without drowning crop roots.',
        targetTiming: 'Immediate / before wettest month',
      },
      {
        id: 'act-root-aeration-beds',
        category: 'flood',
        column: 'left',
        priority: isClay || slopeClass === 'flat' ? 'critical' : 'high',
        title: `Protect ${cropName} root aeration with raised beds or contour relief channels`,
        detail:
          'Avoid deep wheel compaction on saturated soils and cut shallow surface-relief furrows across low depressions to prevent collar rot and oxygen deprivation.',
        targetTiming: 'Pre-planting & after heavy storm events',
      },
      {
        id: 'act-enso-fertilizer-split',
        category: 'enso',
        column: 'left',
        priority: 'high',
        title: 'Split nitrogen applications around heavy-rain P90 windows',
        detail:
          'Avoid single heavy pre-plant fertilizer passes ahead of surplus-rain months to stop nitrate leaching, groundwater runoff, and yield loss.',
        targetTiming: 'Monthly forecast check',
      },
      {
        id: 'act-retention-harvest',
        category: 'harvest',
        column: 'right',
        priority: 'critical',
        title: 'Divert excess storm runoff through silt traps into lined farm ponds',
        detail: `Route field drainage via a sediment-settling weir into storage ponds sized to capture ~${harvestableRunoffMm} mm of harvestable runoff, turning flood adversity into dry-season water security.`,
        targetTiming: 'Continuous across wet months',
      },
      {
        id: 'act-stow-standby-gear',
        category: 'harvest',
        column: 'right',
        priority: 'moderate',
        title: `Stow standby ${standbyShort} hardware out of flood pathways`,
        detail:
          'Keep portable pumps, risers, and filters elevated above high-water marks; reconnect to pond storage only if a post-monsoon dry window emerges.',
        targetTiming: 'Before peak storm surge',
      },
    ];
  } else if (regime === 'volatile_swing') {
    regimeLabel = 'Volatile Wet-to-Dry Swing';
    regimeHeadline = 'Combine Storm Harvesting With Dry-Window Irrigation Backup';
    regimeGuidance = `The 6-month outlook swings between ${floodAlertMonths} flood-risk month(s) and ${droughtAlertMonths} dry-deficit month(s) for ${cropName}. Capture ~${harvestableRunoffMm} mm of storm runoff into farm storage ponds during wet months and redeploy it via ${standbyShort} when rainfall drops below crop demand.`;
    playbookLeftTitle = 'Wet-Month Drainage & Rainwater Capture';
    playbookRightTitle = `Dry-Month Reuse (${standbyShort})`;
    contingencyActions = [
      {
        id: 'act-drainage-outlets',
        category: 'flood',
        column: 'left',
        priority: 'critical',
        title: 'Open field drainage & route storm surges into retention storage',
        detail:
          'Clear outlet ditches and silt-trap weirs ahead of P90 storm peaks so excess water leaves the root zone quickly and fills farm storage ponds.',
        targetTiming: 'Ahead of wet-risk months',
      },
      {
        id: 'act-retention-harvest',
        category: 'harvest',
        column: 'left',
        priority: 'critical',
        title: 'Maximize lined-pond storage & reduce surface evaporation',
        detail: `Target ~${harvestableRunoffMm} mm of captured runoff; shade or windbreak farm ponds and inspect spillway banks before intense rain events.`,
        targetTiming: 'Wet-to-dry transition window',
      },
      {
        id: 'act-enso-fertilizer-split',
        category: 'enso',
        column: 'left',
        priority: 'high',
        title: 'Split nutrient passes between wet-surplus and dry-deficit windows',
        detail:
          'Hold top-dress nitrogen until heavy runoff risk subsides, then fertigate or band-apply during the dry recovery window.',
        targetTiming: 'Seasonal ENSO pivot',
      },
      {
        id: 'act-swing-dry-deploy',
        category: 'scarcity',
        column: 'right',
        priority: 'high',
        title: `Stage ${standbyShort} to draw from harvested pond storage`,
        detail:
          'Pre-check intake screens, booster pressure, and line layout so stored rainwater can be delivered smoothly as soon as dry-deficit months begin.',
        targetTiming: '2 weeks before dry transition',
      },
      {
        id: 'act-deficit-scheduling',
        category: 'scarcity',
        column: 'right',
        priority: 'high',
        title: 'Prioritize stored water for flowering & yield-formation Kc peaks',
        detail:
          'Apply crop-residue mulch to cut bare-soil evaporation 15–20% and concentrate harvested water passes on reproductive stages.',
        targetTiming: 'Dry-window canopy peak',
      },
    ];
  } else if (regime === 'balanced') {
    regimeLabel = 'Within Crop Water Range';
    regimeHeadline = 'Rainfall Meets Crop Demand — No Drastic Measures Required';
    regimeGuidance = `Projected effective rainfall covers ${coveragePct}% of ${cropName} water demand without severe drought or flood extremes. No major irrigation expansion or flood engineering is needed—monitor soil moisture weekly and keep ${topMethod.shortLabel} on light standby for brief dry spells.`;
    playbookLeftTitle = 'Soil Moisture Monitoring & Low-Intervention Care';
    playbookRightTitle = `Standby Backup (${topMethod.shortLabel}) & Weather Watch`;
    contingencyActions = [
      {
        id: 'act-balanced-soil-check',
        category: 'balanced',
        column: 'left',
        priority: 'moderate',
        title: 'Verify root-zone moisture weekly before running any irrigation',
        detail:
          'Use a 12 in (30 cm) soil probe or feel test alongside the 16-day forecast—avoid automatic timer runs when rainfall already keeps moisture near field capacity.',
        targetTiming: 'Weekly during active growth',
      },
      {
        id: 'act-balanced-mulch',
        category: 'balanced',
        column: 'left',
        priority: 'moderate',
        title: 'Preserve crop residue or light mulch to buffer short dry spells',
        detail:
          'Retaining surface cover moderates soil temperature, slows evaporation during warm weeks, and improves infiltration during summer showers.',
        targetTiming: 'Early vegetative stage',
      },
      {
        id: 'act-standby-check',
        category: 'balanced',
        column: 'right',
        priority: 'moderate',
        title: `Keep ${topMethod.shortLabel} on light standby without heavy capital spend`,
        detail:
          'Run a single pre-season pressure/valve check so backup delivery is ready only if a 10–14 day dry streak coincides with flowering.',
        targetTiming: 'Pre-flowering readiness check',
      },
      {
        id: 'act-enso-fertilizer-split',
        category: 'enso',
        column: 'right',
        priority: 'moderate',
        title: 'Review monthly ENSO shift & keep headland drainage channels unobstructed',
        detail:
          'Routine ditch clearing protects against isolated convective storms while letting you hold off on drastic water interventions unless the forecast shifts.',
        targetTiming: 'Monthly outlook review',
      },
    ];
  } else if (regime === 'moderate_deficit') {
    regimeLabel = 'Moderate Water Deficit';
    regimeHeadline = `Targeted Supplemental Irrigation via ${topMethod.shortLabel}`;
    regimeGuidance = `Projected effective rainfall supplies ${coveragePct}% of ${cropName} demand, leaving a targeted net deficit across ${Math.max(1, droughtAlertMonths)} drier month(s). Use ${topMethod.shortLabel} to bridge critical flowering and grain-fill peaks without over-applying water.`;
    playbookLeftTitle = `Targeted Delivery (${topMethod.shortLabel})`;
    playbookRightTitle = 'Moisture Retention & Forecast Watch';
    contingencyActions = [
      {
        id: 'act-primary-delivery-mod',
        category: 'scarcity',
        column: 'left',
        priority: 'high',
        title:
          topMethod.methodId === 'drip'
            ? 'Schedule pulsed Drip/SDI cycles matched to weekly soil moisture'
            : topMethod.methodId === 'sprinkler'
            ? 'Run dawn/dusk LEPA Sprinkler sets to cut wind evaporation'
            : topMethod.methodId === 'rain_pipes'
            ? 'Deploy Rain Pipe micro-spray passes during cool morning windows'
            : 'Laser-level furrow/basin sets with tailwater recovery',
        detail:
          topMethod.methodId === 'drip'
            ? 'Pulse root-zone applications in 2–3 shorter cycles per week to keep moisture in the active root zone without deep percolation.'
            : topMethod.methodId === 'sprinkler'
            ? 'Irrigate between 4:00–9:00 AM with low-elevation nozzles to trim evaporative drift 18–25% and keep foliage dry by midday.'
            : topMethod.methodId === 'rain_pipes'
            ? 'Space portable perforated lines 16–20 ft (5–6 m) apart and run during low-wind morning hours to conserve limited well or pond water.'
            : 'Time controlled surface sets to crop demand and capture tailwater runoff at field foot drains.',
        targetTiming: 'Before peak ETc deficit month',
      },
      {
        id: 'act-deficit-scheduling',
        category: 'scarcity',
        column: 'left',
        priority: 'high',
        title: `Concentrate supplemental passes on ${cropName} reproductive Kc peaks`,
        detail:
          'Skip early vegetative passes when soil profile moisture is adequate, saving full irrigation capacity for flowering, fruit set, or grain fill.',
        targetTiming: 'Mid-season canopy & reproductive window',
      },
      {
        id: 'act-retention-harvest',
        category: 'harvest',
        column: 'right',
        priority: waterSource === 'rain_harvest' ? 'high' : 'moderate',
        title: 'Capture passing storm showers & reduce soil evaporation',
        detail:
          'Maintain mulch/residue cover to cut soil evaporation 15–20% and route any episodic heavy rain into farm holding ponds.',
        targetTiming: 'Season-long conservation',
      },
      {
        id: 'act-enso-fertilizer-split',
        category: 'enso',
        column: 'right',
        priority: 'moderate',
        title: 'Adjust weekly irrigation depth using live 16-day rainfall subtraction',
        detail:
          'Subtract forecasted effective rain every 7 days before triggering irrigation passes to avoid unnecessary pumping cost.',
        targetTiming: 'Weekly forecast check',
      },
    ];
  } else {
    // severe_drought
    regimeLabel = 'Severe Drought Deficit';
    regimeHeadline = `High-Efficiency Drought Conservation via ${topMethod.shortLabel}`;
    regimeGuidance = `Effective rainfall covers only ${coveragePct}% of ${cropName} demand across the next 6 months. Prioritize high-efficiency ${topMethod.shortLabel}, eliminate evaporative waste, and protect high-value reproductive growth stages against severe drought stress.`;
    playbookLeftTitle = `High-Efficiency Conservation (${topMethod.shortLabel})`;
    playbookRightTitle = 'Drought Survival & Supply Contingency';
    contingencyActions = [
      {
        id: 'act-primary-delivery-drought',
        category: 'scarcity',
        column: 'left',
        priority: 'critical',
        title:
          topMethod.methodId === 'drip'
            ? 'Run precision root-zone Drip/SDI deficit scheduling'
            : topMethod.methodId === 'rain_pipes'
            ? 'Stage Rain Pipe micro-spray laterals for low-pressure water conservation'
            : topMethod.methodId === 'sprinkler'
            ? 'Convert overhead nozzles to LEPA drop hoses & irrigate at night'
            : 'Switch to alternate-furrow irrigation with strict tailwater reuse',
        detail:
          topMethod.methodId === 'drip'
            ? 'Deliver short daily root-zone pulses at ~92% efficiency—saving over 40% water compared with surface flood while keeping canopy dry.'
            : topMethod.methodId === 'rain_pipes'
            ? 'Space portable perforated lines every 16–20 ft (5–6 m) and irrigate at dawn/dusk to cut wind-drift evaporation 30–38% vs. flood.'
            : topMethod.methodId === 'sprinkler'
            ? 'Lower spray heads close to canopy and restrict runs to nighttime hours when humidity is higher and wind speed drops.'
            : 'Water every second furrow to cut surface evaporation while maintaining root-zone hydraulic continuity.',
        targetTiming: 'Immediate / pre-peak ETc',
      },
      {
        id: 'act-deficit-scheduling',
        category: 'scarcity',
        column: 'left',
        priority: 'critical',
        title: `Triage water allocation to protect ${cropName} flowering & yield formation`,
        detail:
          'Apply regulated deficit irrigation during vegetative growth and preserve 100% of remaining water allocation for flowering and fruit/grain fill.',
        targetTiming: 'Peak-Kc reproductive stages',
      },
      {
        id: 'act-drought-reserve-check',
        category: 'scarcity',
        column: 'right',
        priority: 'critical',
        title: 'Audit pump drawdown, canal quota & maintain a 20% root-moisture buffer',
        detail:
          'Verify well static water levels, backup storage reserves, and filtration screens weekly so multi-week heatwaves do not cause mid-season supply failure.',
        targetTiming: 'Weekly drought monitoring',
      },
      {
        id: 'act-enso-fertilizer-split',
        category: 'enso',
        column: 'right',
        priority: 'high',
        title: 'Apply heavy organic mulch & avoid over-fertilizing water-stressed canopies',
        detail:
          'Thick residue cover curbs soil evaporation by up to 25%, while moderating excessive vegetative nitrogen keeps canopy water demand manageable.',
        targetTiming: 'Early season & ENSO review',
      },
    ];
  }

  return {
    activeScenario,
    teleconnectionLabel: tele.label,
    teleconnectionRainShiftPct: Math.round(tele.rainShiftPct * stressFactor),
    teleconnectionTempShiftC: Number((tele.tempShiftC * stressFactor).toFixed(1)),
    soilAwcMmPerM: hydro.awcMmPerM,
    total6MoPrecipMm,
    total6MoEffectiveRainMm,
    total6MoCropEtcMm,
    total6MoIrrigationNeedMm,
    total6MoDrainageSurplusMm,
    harvestableRunoffMm,
    waterCoverageRatio,
    adversityIndex,
    regime,
    regimeLabel,
    regimeHeadline,
    regimeGuidance,
    standbyBackupMethodId,
    playbookLeftTitle,
    playbookRightTitle,
    floodAlertMonths,
    droughtAlertMonths,
    monthlyBalances,
    methods,
    topMethod,
    contingencyActions,
  };
}
