/**
 * Terminal Global Preferences and View State
 * JARVIS HEATMAP TERMINAL
 */

import { CandleTimeframe, ExchangeId } from './market';
import { DepthProfileSettings, HeatmapSettings } from './heatmap';
import { ChartMode, FootprintSettings } from './footprint';
import { AbsorptionSettings, DEFAULT_ABSORPTION_SETTINGS } from './absorption';
import { GexSettings, DEFAULT_GEX_SETTINGS } from './gex';
import { DeltaProfileSettings, DEFAULT_DELTA_PROFILE_SETTINGS } from './deltaProfile';
import { BigTradesSettings, DEFAULT_BIG_TRADES_SETTINGS } from './bigTrades';
import { CvdSettings, DEFAULT_CVD_SETTINGS } from './cvd';
export { DEFAULT_ABSORPTION_SETTINGS, DEFAULT_GEX_SETTINGS, DEFAULT_DELTA_PROFILE_SETTINGS, DEFAULT_BIG_TRADES_SETTINGS, DEFAULT_CVD_SETTINGS };
export type { AbsorptionSettings, GexSettings, DeltaProfileSettings, BigTradesSettings, CvdSettings };

export interface VwapSettings {
  enabled: boolean;
  anchor: 'session' | 'week' | 'month' | 'continuous';
  source: 'hlc3' | 'close' | 'hl2';
  showBands1: boolean;
  multiplier1: number;
  showBands2: boolean;
  multiplier2: number;
  vwapColor: string;
  band1Color: string;
  band2Color: string;
  lineWidth: number;
  bandsStyle: 'dashed' | 'dotted' | 'solid';
}

export const DEFAULT_VWAP_SETTINGS: VwapSettings = {
  enabled: true,
  anchor: 'session',
  source: 'hlc3',
  showBands1: true,
  multiplier1: 1.0,
  showBands2: true,
  multiplier2: 2.0,
  vwapColor: '#ff9f1c', // Radiant golden-orange
  band1Color: '#38bdf8', // Sky blue for SD 1
  band2Color: '#a855f7', // Purple/violet for SD 2
  lineWidth: 2,
  bandsStyle: 'dashed',
};

export interface TerminalPreferences {
  exchange: ExchangeId;
  symbol: string;
  timeframe: CandleTimeframe;
  chartMode: ChartMode;
  showHeatmap: boolean;
  showCandles: boolean;
  showBigTrades: boolean;
  showDepthProfile: boolean;
  showFootprint: boolean;
  showBestBidAskLines: boolean;
  showCurrentPriceLine: boolean;
  showLiquidityShifts: boolean;
  showVwap: boolean;
  showAbsorption: boolean;
  showGex: boolean;
  showGexProfile: boolean;
  showDeltaProfile: boolean;
  showCvd: boolean;
  autoScrollToLatest: boolean;
  heatmap: HeatmapSettings;
  bigTrades: BigTradesSettings;
  cvd: CvdSettings;
  depthProfile: DepthProfileSettings;
  footprint: FootprintSettings;
  vwap: VwapSettings;
  absorption: AbsorptionSettings;
  gex: GexSettings;
  deltaProfile: DeltaProfileSettings;
}

export const DEFAULT_HEATMAP_SETTINGS: HeatmapSettings = {
  colorScale: 'bookmap',
  saturation: 0, // Deprecated alias / default 0% filter
  liquidityFilterPercentile: 0, // 0% = show all valid observed liquidity
  liquidityFilterMode: 'percentile',
  colorSaturation: 1.15, // Rich Bookmap color saturation
  brightness: 1.05,
  opacity: 0.95,
  contrast: 1.10,
  autoContrast: true,
  normalizationMode: 'visible_window',
  normalizationWindowMs: 3600000,
  lowerCutoffPercentile: 0, // Keep full depth visible
  upperCutoffPercentile: 98,
  lowerCutoffAbsolute: 0,
  upperCutoffAbsolute: 0,
  useLogScale: true,
  verticalSmoothing: 'auto',
  smoothingStrength: 0.35,
  visibleDepthLevels: 400,
  staleLevelTimeoutSec: 180,
  priceAggregationTicks: 5,
  minLiquidityQty: 0, // Show all visible order book liquidity including ambient blue field
  minLiquidityNotional: 0,
  zoneThickness: 'medium',
  removeTradedLiquidity: false, // Major liquidity remains prominently visible as Red & Orange bands across time!
  zoneMinDurationMs: 1500,
  zoneMergeDistanceTicks: 2,
  zoneActivationThreshold: 75,
  zoneDeactivationThreshold: 50,
  maxOutlinedZones: 15,
  showZoneOutlines: false,
  showContinuousHeatmap: true,
};

export const DEFAULT_DEPTH_PROFILE_SETTINGS: DepthProfileSettings = {
  enabled: true,
  widthPx: 220,
  opacity: 0.90,
  bidColor: '#00d26a',
  askColor: '#eb2d4b',
  showValues: true,
  normalized: true,
  maxLevels: 150,
  showDelta: true,
  showVolumeProfile: true,
  showPoc: true,
};

export const DEFAULT_FOOTPRINT_SETTINGS: FootprintSettings = {
  enabled: true,
  chartMode: 'footprint',
  showBidAskText: true,
  showVolumeColors: true,
  showDeltaColors: true,
  showImbalances: true,
  showStackedImbalances: true,
  showPocHighlight: true,
  showCandleDelta: true, // Display overall delta below each candle by default
  showBottomPanel: false,
  showSideProfile: false, // Start disabled, manually toggleable
  showWickAndBody: true,
  showDebugInspection: false,
  imbalanceRatio: 3.0,
  minImbalanceVolume: 0.5,
  stackedImbalanceMinLevels: 3,
  tickMultiplier: 1,
  fontSize: 10,
  volumeIntensity: 1.0,
  bidColor: '#f6465d',
  askColor: '#38bdf8',
  imbalanceAskColor: '#38bdf8',
  imbalanceBidColor: '#f6465d',
  pocColor: '#ef4444',
  deltaPositiveColor: '#0ecb81',
  deltaNegativeColor: '#f6465d',
  sideProfileWidth: 125,
  valueAreaPercent: 70,
  bottomPanelHeight: 120,
  bottomPanelMinimized: false,
};

export const DEFAULT_TERMINAL_PREFERENCES: TerminalPreferences = {
  exchange: 'binance',
  symbol: 'XAUUSD',
  timeframe: '1m',
  chartMode: 'candles',
  showHeatmap: false,
  showCandles: true,
  showBigTrades: false,
  showDepthProfile: false,
  showFootprint: false,
  showBestBidAskLines: false,
  showCurrentPriceLine: true,
  showLiquidityShifts: false,
  showVwap: false,
  showAbsorption: false,
  showGex: false,
  showGexProfile: false,
  showDeltaProfile: false,
  showCvd: false,
  autoScrollToLatest: true,
  heatmap: DEFAULT_HEATMAP_SETTINGS,
  bigTrades: { ...DEFAULT_BIG_TRADES_SETTINGS, enabled: false },
  cvd: { ...DEFAULT_CVD_SETTINGS, enabled: false },
  depthProfile: { ...DEFAULT_DEPTH_PROFILE_SETTINGS, enabled: false },
  footprint: { ...DEFAULT_FOOTPRINT_SETTINGS, enabled: false, showSideProfile: false },
  vwap: { ...DEFAULT_VWAP_SETTINGS, enabled: false },
  absorption: { ...DEFAULT_ABSORPTION_SETTINGS, enabled: false },
  gex: { ...DEFAULT_GEX_SETTINGS, enabled: false, showChartOverlay: false, showProfileLadder: false },
  deltaProfile: { ...DEFAULT_DELTA_PROFILE_SETTINGS, enabled: false },
};

/**
 * Safely migrates persisted preferences from legacy `showBubbles` / `bubbles` schema
 * into the new `showBigTrades` / `bigTrades` schema and strips legacy bubble keys.
 */
export function migrateLegacyTerminalPreferences(stored: Record<string, any> | null | undefined): TerminalPreferences {
  if (!stored || typeof stored !== 'object') {
    return { ...DEFAULT_TERMINAL_PREFERENCES };
  }

  const legacyBubbles = stored.bubbles && typeof stored.bubbles === 'object' ? stored.bubbles : null;
  const existingBigTrades = stored.bigTrades && typeof stored.bigTrades === 'object' ? stored.bigTrades : null;

  const migratedBigTrades: BigTradesSettings = {
    ...DEFAULT_BIG_TRADES_SETTINGS,
    ...(legacyBubbles
      ? {
          bubbleScale: typeof legacyBubbles.bubbleScale === 'number' ? legacyBubbles.bubbleScale : DEFAULT_BIG_TRADES_SETTINGS.bubbleScale,
          opacity: typeof legacyBubbles.opacity === 'number' ? legacyBubbles.opacity : DEFAULT_BIG_TRADES_SETTINGS.opacity,
          minBubbleSizePx: typeof legacyBubbles.minRadiusPx === 'number' ? Math.max(4, legacyBubbles.minRadiusPx * 2) : DEFAULT_BIG_TRADES_SETTINGS.minBubbleSizePx,
          maxBubbleSizePx: typeof legacyBubbles.maxRadiusPx === 'number' ? Math.min(60, legacyBubbles.maxRadiusPx * 1.4) : DEFAULT_BIG_TRADES_SETTINGS.maxBubbleSizePx,
          showBuyTrades: legacyBubbles.showBuyBubbles !== undefined ? Boolean(legacyBubbles.showBuyBubbles) : DEFAULT_BIG_TRADES_SETTINGS.showBuyTrades,
          showSellTrades: legacyBubbles.showSellBubbles !== undefined ? Boolean(legacyBubbles.showSellBubbles) : DEFAULT_BIG_TRADES_SETTINGS.showSellTrades,
          cumulativeWindowMs: typeof legacyBubbles.aggregationIntervalMs === 'number' ? Math.max(100, legacyBubbles.aggregationIntervalMs) : DEFAULT_BIG_TRADES_SETTINGS.cumulativeWindowMs,
        }
      : {}),
    ...(existingBigTrades || {}),
    perInstrument: {
      ...(existingBigTrades?.perInstrument || {}),
    },
    enabled: false,
  };

  const cleaned: Record<string, any> = { ...stored };
  delete cleaned.bubbles;
  delete cleaned.showBubbles;

  return {
    ...DEFAULT_TERMINAL_PREFERENCES,
    ...cleaned,
    showBigTrades: false,
    showCvd: false,
    bigTrades: migratedBigTrades,
    cvd: {
      ...DEFAULT_CVD_SETTINGS,
      ...(stored.cvd && typeof stored.cvd === 'object' ? stored.cvd : {}),
      enabled: false,
    },
  };
}
