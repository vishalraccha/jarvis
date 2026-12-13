/**
 * JARVIS Institutional Big Trades & Large Executions Type Definitions
 * Supports Separate Executions, Cumulative Aggregation, MBO Order-Level Classification,
 * Adaptive Statistical Auto-Filtering, Horizontal Execution Zones, and Volume Dots.
 */

import type { MarketTradeDataQuality, TradeSide } from './market.js';

export type BigTradeCalculationMode = 'separate' | 'cumulative' | 'mbo';

export type BigTradeFilterMode = 'auto' | 'manual';

export type BigTradeIntensity = 'low' | 'medium' | 'strong';

export type BigTradeMarkerShape = 'filled_circle' | 'circle' | 'square' | 'diamond';

export type BigTradeScalingMode = 'sqrt' | 'log';

export type VolumeDotDrawingType = 'gradient' | 'split' | 'pie';

export type BigTradeSessionFilter = 'all' | 'ny' | 'london' | 'asia' | 'rth';

export type BigTradeAvailabilityStatus =
  | 'VERIFIED TRADE DATA'
  | 'ESTIMATED AGGRESSOR SIDE'
  | 'PARTIAL HISTORICAL TRADE DATA'
  | 'LIVE ONLY'
  | 'UNAVAILABLE';

export type AggressorClassificationMethod =
  | 'EXCHANGE_REPORTED'
  | 'ESTIMATED_QUOTE_RULE'
  | 'UNKNOWN';

export interface DataSourceCapabilityInfo {
  instrument: string;
  canonicalSymbol: string;
  providerId: string;
  providerLabel: string;
  unitLabel: string;
  contractMultiplier: number;
  status: BigTradeAvailabilityStatus;
  supportsBigTrades: boolean;
  supportsHistoricalTrades: boolean;
  supportsMbo: boolean;
  isMultiVenue: boolean;
  fallbackMinVolume: number;
  reason: string;
}

export interface BigTradeEvent {
  id: string;
  executionIds: string[];
  sequenceIds: Array<string | number>;
  instrument: string;
  rawSymbol: string;
  provider: string;
  exchange: string;
  timestamp: number;          // Original execution start timestamp (ms)
  endTimestamp: number;       // Last aggregated execution timestamp (ms)
  price: number;              // Exact price or VWAP of aggregated executions
  quantity: number;           // Underlying executed volume (timeframe-independent)
  buyQty: number;
  sellQty: number;
  unknownQty: number;
  notional: number;
  side: TradeSide;
  aggressorMethod: AggressorClassificationMethod;
  mode: 'Individual' | 'Cumulative' | 'MBO';
  executionCount: number;
  markerShape: BigTradeMarkerShape;
  mboOrderType?: 'large_aggressive' | 'large_passive' | 'aggregated_executions' | 'resting_order' | 'liquidity_consuming';
  mboOrderId?: string;
  tradeCondition?: string;
  thresholdUsed: number;
  relativeSizeVsAvg: number | null;
  sessionVolumePct: number | null;  // Strictly null when session volume unavailable
  nearbyBid: number | null;         // Strictly null when quote unavailable
  nearbyAsk: number | null;         // Strictly null when quote unavailable
  dataSource: string;
  dataQuality: MarketTradeDataQuality;
  isHistorical: boolean;
}

export interface BigTradeZone {
  id: string;
  eventId: string;
  instrument: string;
  price: number;
  highPrice: number;
  lowPrice: number;
  timestamp: number;
  side: TradeSide;
  quantity: number;
  notional: number;
  extensionBars: number;
  isBiggest: boolean;
}

export interface VolumeDotBucket {
  id: string;
  timestamp: number;
  endTimestamp: number;
  price: number;
  buyQty: number;
  sellQty: number;
  unknownQty: number;
  totalQty: number;
  notional: number;
  tradeCount: number;
  dominantSide: TradeSide;
  buyRatio: number;
  sellRatio: number;
}

export interface ThresholdDiagnostics {
  instrument: string;
  filterMode: BigTradeFilterMode;
  intensity: BigTradeIntensity;
  calculatedMinimum: number;
  sampleSize: number;
  requiredMinSampleSize: number;
  sampleInsufficient: boolean;
  fallbackUsed: boolean;
  providerSource: string;
  volatilityRegime: 'low' | 'normal' | 'high';
  activityRatePerMin: number;
  lastRecalculatedAt: number;
  unitLabel: string;
  note?: string;
}

export interface BigTradeAlertEvent {
  id: string;
  eventId: string;
  instrument: string;
  side: TradeSide;
  price: number;
  quantity: number;
  thresholdUsed: number;
  timestamp: number;
  message: string;
}

export interface BigTradeInstrumentSettings {
  enabled: boolean;
  // Data settings
  calculationMode: BigTradeCalculationMode;
  filterMode: BigTradeFilterMode;
  intensity: BigTradeIntensity;
  manualMinVolume: number;
  manualMaxVolume: number; // 0 = unlimited
  manualSeparateBuySell: boolean;
  manualMinBuyVolume: number;
  manualMinSellVolume: number;
  manualSeparateIndividualCumulative: boolean;
  manualMinIndividualVolume: number;
  manualMinCumulativeVolume: number;
  cumulativeWindowMs: number;
  cumulativePriceToleranceTicks: number;
  historicalDays: number;
  sessionFilter: BigTradeSessionFilter;
  showBuyTrades: boolean;
  showSellTrades: boolean;
  showUnknownTrades: boolean;
  aggregateOnZoomOut: boolean;

  // Display settings
  scalingMode: BigTradeScalingMode;
  bubbleScale: number;
  minBubbleSizePx: number;
  maxBubbleSizePx: number;
  opacity: number;
  askColor: string;
  bidColor: string;
  unknownColor: string;
  borderWidth: number;
  hollowMarkers: boolean;
  showNumericalValues: boolean;
  markerStyleMode: 'auto' | 'filled_circle' | 'circle';

  // Zone settings
  zonesEnabled: boolean;
  zonesBiggestOnly: boolean;
  zonesExtensionBars: number;
  zonesOpacity: number;
  zonesThicknessPx: number;
  zonesBuyColor: string;
  zonesSellColor: string;

  // Bookmap-style Volume Dots settings
  volumeDotsEnabled: boolean;
  volumeDotsMinIndividualTradeSize: number;
  volumeDotsMinAggregateVolume: number;
  volumeDotsDrawingType: VolumeDotDrawingType;
  volumeDotsSizeScale: number;
  volumeDotsOpacity: number;

  // Alert settings
  alertsEnabled: boolean;
  alertOnLargeBuy: boolean;
  alertOnLargeSell: boolean;
  alertThresholdMultiplier: number;
  alertSound: boolean;
  alertCooldownMs: number;
}

export interface BigTradesSettings extends BigTradeInstrumentSettings {
  perInstrument: Record<string, Partial<BigTradeInstrumentSettings>>;
}

export interface BigTradeReactionSummary {
  eventId: string;
  timestamp: number;
  price: number;
  quantity: number;
  notional: number;
  side: TradeSide;
  mode: 'Individual' | 'Cumulative' | 'MBO';
  aggressorMethod: AggressorClassificationMethod;
  priceReaction:
    | 'PRICE_ADVANCED'
    | 'PRICE_DECLINED'
    | 'POTENTIAL_ABSORPTION'
    | 'RETESTING_LEVEL'
    | 'PENDING_REACTION';
  priceMoveAfterEvent: number;
  notes: string;
}

export interface AIBigTradesAnalytics {
  instrument: string;
  dataSource: string;
  availabilityStatus: BigTradeAvailabilityStatus;
  dataQuality: MarketTradeDataQuality | 'unavailable';
  calculatedThreshold: number;
  unitLabel: string;
  recentSignificantBuys: BigTradeReactionSummary[];
  recentSignificantSells: BigTradeReactionSummary[];
  largestExecutions: BigTradeReactionSummary[];
  cumulativeClusters: Array<{
    timestamp: number;
    price: number;
    side: TradeSide;
    totalQty: number;
    executionCount: number;
  }>;
  majorPriceLevels: Array<{
    price: number;
    side: TradeSide;
    totalVolume: number;
    eventCount: number;
    lastTimestamp: number;
    retested: boolean;
    reaction: string;
  }>;
  potentialAbsorptions: Array<{
    price: number;
    aggressiveSide: TradeSide;
    volume: number;
    timestamp: number;
    reason: string;
  }>;
  summaryObservations: string[];
}

export const DEFAULT_BIG_TRADE_INSTRUMENT_SETTINGS: BigTradeInstrumentSettings = {
  enabled: false,
  calculationMode: 'cumulative',
  filterMode: 'auto', // Mandatory default: AUTO FILTER
  intensity: 'medium', // Mandatory default: MEDIUM INTENSITY
  manualMinVolume: 5,
  manualMaxVolume: 0, // 0 = unlimited
  manualSeparateBuySell: false,
  manualMinBuyVolume: 5,
  manualMinSellVolume: 5,
  manualSeparateIndividualCumulative: false,
  manualMinIndividualVolume: 2,
  manualMinCumulativeVolume: 5,
  cumulativeWindowMs: 400,
  cumulativePriceToleranceTicks: 0,
  historicalDays: 1,
  sessionFilter: 'all',
  showBuyTrades: true,
  showSellTrades: true,
  showUnknownTrades: true,
  aggregateOnZoomOut: true,

  scalingMode: 'sqrt',
  bubbleScale: 1.0,
  minBubbleSizePx: 8,
  maxBubbleSizePx: 36,
  opacity: 0.85,
  askColor: '#00e5c8',
  bidColor: '#ff4d6d',
  unknownColor: '#94a3b8',
  borderWidth: 2,
  hollowMarkers: false,
  showNumericalValues: true,
  markerStyleMode: 'auto',

  zonesEnabled: false,
  zonesBiggestOnly: false,
  zonesExtensionBars: 24,
  zonesOpacity: 0.2,
  zonesThicknessPx: 8,
  zonesBuyColor: '#00c896',
  zonesSellColor: '#f97316',

  volumeDotsEnabled: false,
  volumeDotsMinIndividualTradeSize: 0,
  volumeDotsMinAggregateVolume: 0,
  volumeDotsDrawingType: 'split',
  volumeDotsSizeScale: 1.0,
  volumeDotsOpacity: 0.85,

  alertsEnabled: false,
  alertOnLargeBuy: true,
  alertOnLargeSell: true,
  alertThresholdMultiplier: 1.0,
  alertSound: false,
  alertCooldownMs: 5000,
};

export const DEFAULT_BIG_TRADES_SETTINGS: BigTradesSettings = {
  ...DEFAULT_BIG_TRADE_INSTRUMENT_SETTINGS,
  perInstrument: {},
};

export function resolveInstrumentBigTradeSettings(
  settings: BigTradesSettings,
  instrumentKey: string
): BigTradeInstrumentSettings {
  const key = (instrumentKey || '').toUpperCase().replace(/[-_/]/g, '');
  const override = settings.perInstrument?.[key] || {};
  return {
    ...settings,
    ...override,
  };
}
