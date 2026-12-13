/**
 * JARVIS Institutional Cumulative Volume Delta (CVD) Type Definitions
 * Supports Verified Exchange Aggressor, Bid/Ask Quote Classification,
 * Tick-Rule Estimation, Lower-TF Intrabar Approximation,
 * CVD Line / Bars / Candles (OHLC), 9 Reset Modes, Split Buy/Sell,
 * Non-Repainting Divergence Detection, Alerts, and Redis Checkpointing.
 */

import type { MarketTradeDataQuality } from './market.js';

export type CvdVisualizationMode = 'line' | 'bars' | 'candles';

export type CvdSplitDisplayMode = 'combined' | 'split_lines' | 'split_histogram';

export type CvdClassificationMethod =
  | 'exchange_flag'
  | 'bid_ask_quote'
  | 'tick_rule'
  | 'intrabar_approximation'
  | 'unavailable';

export type CvdDataQualityLabel =
  | 'ACTUAL AGGRESSOR DATA'
  | 'BID/ASK CLASSIFIED'
  | 'ESTIMATED TICK RULE'
  | 'APPROXIMATED INTRABAR DELTA'
  | 'UNAVAILABLE';

export type CvdResetMode =
  | 'continuous'
  | 'session'
  | 'daily'
  | 'weekly'
  | 'monthly'
  | 'custom_session'
  | 'custom_anchor'
  | 'visible_range'
  | 'manual';

export type CvdLowerTimeframeResolution = 'tick' | '1s' | '15s' | '1m' | '5m';

export type CvdUnknownHandling = 'exclude' | 'tick_rule_fallback' | 'split_neutral';

export interface CvdCapabilityInfo {
  instrument: string;
  canonicalSymbol: string;
  providerId: string;
  providerLabel: string;
  unitLabel: string;
  contractMultiplier: number;
  supportsGenuineCvd: boolean;
  supportsIntrabarApprox: boolean;
  isMultiVenue: boolean;
  classificationMethod: CvdClassificationMethod;
  dataQualityLabel: CvdDataQualityLabel;
  reason: string;
}

export interface CvdIntervalBar {
  timeSec: number;
  buyVolume: number;
  sellVolume: number;
  unknownVolume: number;
  totalVolume: number;
  delta: number;        // buyVolume - sellVolume
  deltaPercent: number; // (buy - sell) / (buy + sell) * 100
  eventCount: number;
  cvdOpen: number;
  cvdHigh: number;
  cvdLow: number;
  cvdClose: number;
  cumBuyVolume: number;
  cumSellVolume: number;
  priceOpen: number;
  priceHigh: number;
  priceLow: number;
  priceClose: number;
  resetOccurred: boolean;
  anchorKey: string;
  classificationMethod: CvdClassificationMethod;
  dataQualityLabel: CvdDataQualityLabel;
}

export type CvdDivergenceType =
  | 'regular_bullish'
  | 'regular_bearish'
  | 'hidden_bullish'
  | 'hidden_bearish';

export type CvdDivergenceBanner =
  | 'POTENTIAL BULLISH CVD DIVERGENCE'
  | 'POTENTIAL BEARISH CVD DIVERGENCE'
  | 'POTENTIAL HIDDEN BULLISH CVD DIVERGENCE'
  | 'POTENTIAL HIDDEN BEARISH CVD DIVERGENCE';

export interface CvdDivergenceSignal {
  id: string;
  type: CvdDivergenceType;
  label: CvdDivergenceBanner;
  status: 'CONFIRMED' | 'DEVELOPING';
  swing1TimeSec: number;
  swing2TimeSec: number;
  swing1Index: number;
  swing2Index: number;
  price1: number;
  price2: number;
  cvd1: number;
  cvd2: number;
  priceDiff: number;
  cvdDiff: number;
  durationBars: number;
  expiresAtIndex: number;
  bigTradeContext?: string;
}

export type CvdPriceRelationshipState =
  | 'PRICE_RISING_CVD_RISING'
  | 'PRICE_RISING_CVD_FALLING'
  | 'PRICE_FALLING_CVD_FALLING'
  | 'PRICE_FALLING_CVD_RISING'
  | 'NEUTRAL';

export interface CvdPriceRelationship {
  state: CvdPriceRelationshipState;
  summary: string;
  orderFlowImplication: string;
  isDivergentFlow: boolean;
}

export interface CvdAnalyticsSummary {
  instrument: string;
  providerLabel: string;
  unitLabel: string;
  currentCvd: number;
  sessionCvd: number;
  currentIntervalDelta: number;
  totalBuyVolume: number;
  totalSellVolume: number;
  netDelta: number;
  deltaPercent: number;
  highestCvd: number;
  lowestCvd: number;
  sessionCvdHigh: number;
  sessionCvdLow: number;
  previousSessionCvdClose: number | null;
  cvdChangeOverPeriod: number;
  recentSlope: number;
  eventCount: number;
  classificationMethod: CvdClassificationMethod;
  dataQualityLabel: CvdDataQualityLabel;
  effectiveResolution: CvdLowerTimeframeResolution;
  dataFreshnessMs: number | null;
  relationship: CvdPriceRelationship;
  swingHighCvd: number | null;
  swingLowCvd: number | null;
}

export type CvdAlertKind =
  | 'cross_above_zero'
  | 'cross_below_zero'
  | 'session_threshold'
  | 'new_bullish_divergence'
  | 'new_bearish_divergence'
  | 'new_session_high'
  | 'new_session_low'
  | 'price_cvd_disagreement'
  | 'sudden_delta_acceleration';

export interface CvdAlertEvent {
  id: string;
  kind: CvdAlertKind;
  instrument: string;
  timestamp: number;
  cvdValue: number;
  intervalDelta: number;
  message: string;
}

export interface CvdStateSnapshot {
  version: number;
  instrument: string;
  exchange: string;
  resetMode: CvdResetMode;
  timezone: string;
  sequenceWatermark: number;
  latestEventTimestampMs: number;
  currentAnchorKey: string;
  runningCvd: number;
  runningBuy: number;
  runningSell: number;
  previousSessionCvdClose: number | null;
  sessionHigh: number;
  sessionLow: number;
  processedEventIdsTail: string[];
  updatedAt: number;
}

export interface CvdSettings {
  enabled: boolean;
  panelHeightPx: number;
  panelMinimized: boolean;

  // Visualization
  visualizationMode: CvdVisualizationMode;
  splitMode: CvdSplitDisplayMode;
  positiveColor: string;
  negativeColor: string;
  neutralColor: string;
  lineWidth: number;
  barWidthPx: number;
  smoothingEnabled: boolean;
  smoothingPeriod: number;
  showZeroLine: boolean;
  showReferenceLevels: boolean;
  customReferenceLevel: number | null;
  autoScale: boolean;
  symmetricalScale: boolean;
  includeZero: boolean;
  compactScale: boolean;

  // Session & Reset
  resetMode: CvdResetMode;
  sessionStartTime: string; // "HH:MM"
  sessionEndTime: string;   // "HH:MM"
  timezone: string;         // IANA timezone e.g. 'UTC', 'America/New_York'
  customAnchorTimestampMs: number | null;
  manualResetTimestampMs: number | null;

  // Volume & Calculation Filters
  minExecutionSize: number;
  maxExecutionSize: number; // 0 = unlimited
  minAggregateVolume: number;
  minBuyExecutionSize: number;
  minSellExecutionSize: number;
  preferredMethod: 'auto' | CvdClassificationMethod;
  unknownHandling: CvdUnknownHandling;
  lowerTimeframeResolution: CvdLowerTimeframeResolution;
  historicalLookbackBars: number;

  // Divergence
  divergenceEnabled: boolean;
  detectHiddenDivergence: boolean;
  swingLookback: number;
  minPriceDiffPct: number;
  minCvdDiff: number;
  minDivergenceDurationBars: number;
  maxDivergenceDurationBars: number;
  requireConfirmation: boolean;
  signalExpiryBars: number;

  // Alerts
  alertsEnabled: boolean;
  alertCrossAboveZero: boolean;
  alertCrossBelowZero: boolean;
  alertSessionThreshold: number; // 0 = disabled
  alertNewBullishDiv: boolean;
  alertNewBearishDiv: boolean;
  alertNewSessionHigh: boolean;
  alertNewSessionLow: boolean;
  alertPriceCvdDisagreement: boolean;
  alertSuddenDeltaAcceleration: boolean;
  alertCooldownMs: number;
}

export interface AICvdAnalytics {
  instrument: string;
  providerLabel: string;
  classificationMethod: CvdClassificationMethod;
  dataQualityLabel: CvdDataQualityLabel;
  isEstimated: boolean;
  isUnavailable: boolean;
  unavailableReason?: string;
  currentCvd: number;
  sessionCvd: number;
  currentIntervalDelta: number;
  totalBuyVolume: number;
  totalSellVolume: number;
  deltaPercent: number;
  recentSlope: number;
  swingHighCvd: number | null;
  swingLowCvd: number | null;
  dataFreshnessMs: number | null;
  relationship: CvdPriceRelationship;
  activeDivergences: Array<{
    type: CvdDivergenceType;
    label: CvdDivergenceBanner;
    status: 'CONFIRMED' | 'DEVELOPING';
    price1: number;
    price2: number;
    cvd1: number;
    cvd2: number;
    bigTradeContext?: string;
  }>;
  crossToolNotes: string[];
}

export const DEFAULT_CVD_SETTINGS: CvdSettings = {
  enabled: false,
  panelHeightPx: 165,
  panelMinimized: false,

  visualizationMode: 'line',
  splitMode: 'combined',
  positiveColor: '#10b981',
  negativeColor: '#f43f5e',
  neutralColor: '#94a3b8',
  lineWidth: 2,
  barWidthPx: 0, // 0 = auto from chart bar spacing
  smoothingEnabled: false,
  smoothingPeriod: 5,
  showZeroLine: true,
  showReferenceLevels: true,
  customReferenceLevel: null,
  autoScale: true,
  symmetricalScale: false,
  includeZero: true,
  compactScale: false,

  resetMode: 'session',
  sessionStartTime: '00:00',
  sessionEndTime: '23:59',
  timezone: 'UTC',
  customAnchorTimestampMs: null,
  manualResetTimestampMs: null,

  minExecutionSize: 0,
  maxExecutionSize: 0,
  minAggregateVolume: 0,
  minBuyExecutionSize: 0,
  minSellExecutionSize: 0,
  preferredMethod: 'auto',
  unknownHandling: 'exclude',
  lowerTimeframeResolution: '1m',
  historicalLookbackBars: 500,

  divergenceEnabled: true,
  detectHiddenDivergence: false,
  swingLookback: 3,
  minPriceDiffPct: 0.02,
  minCvdDiff: 0.01,
  minDivergenceDurationBars: 3,
  maxDivergenceDurationBars: 45,
  requireConfirmation: true,
  signalExpiryBars: 25,

  alertsEnabled: false,
  alertCrossAboveZero: true,
  alertCrossBelowZero: true,
  alertSessionThreshold: 0,
  alertNewBullishDiv: true,
  alertNewBearishDiv: true,
  alertNewSessionHigh: false,
  alertNewSessionLow: false,
  alertPriceCvdDisagreement: true,
  alertSuddenDeltaAcceleration: true,
  alertCooldownMs: 5000,
};

export type CvdRawTradeQuality = MarketTradeDataQuality;
