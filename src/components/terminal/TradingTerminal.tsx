/**
 * JARVIS HEATMAP TERMINAL - Core Trading Interface
 * High-performance, free-first, Bookmap-inspired liquidity terminal
 */

import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { TopToolbar } from '../toolbar/TopToolbar';
import { JarvisChart, JarvisChartHandles } from '../chart/JarvisChart';
import { HeatmapSettingsModal } from '../settings/HeatmapSettingsModal';
import { BigTradesSettingsModal } from '../settings/BigTradesSettingsModal';
import { CvdSettingsModal } from '../settings/CvdSettingsModal';
import { DepthProfileSettingsModal } from '../settings/DepthProfileSettingsModal';
import { DeltaProfileSettingsModal } from '../settings/DeltaProfileSettingsModal';
import { FootprintSettingsModal } from '../settings/FootprintSettingsModal';
import { VwapSettingsModal } from '../settings/VwapSettingsModal';
import { AbsorptionSettingsModal } from '../settings/AbsorptionSettingsModal';
import { OrderBookDiagnosticsModal } from '../diagnostics/OrderBookDiagnosticsModal';
import { MarketDataComparisonModal } from '../diagnostics/MarketDataComparisonModal';
import { NewsTerminal } from '../news/NewsTerminal';
import { newsClientService, ActiveNewsNotification } from '../../services/news/NewsClientService';
import { canonicalMarketDataEngine } from '../../services/market/CanonicalMarketDataEngine';
import { CacheSettingsModal } from '../settings/CacheSettingsModal';
import { AbsorptionEngine } from '../../services/absorption/AbsorptionEngine';
import { DEFAULT_ABSORPTION_SETTINGS } from '../../types/absorption';
import { AIProvider } from '../../types/ai';
import { JarvisAITerminal } from '../ai/JarvisAITerminal';
import { AIConfigModal } from '../ai/AIConfigModal';
import { aiToolRegistry } from '../../services/ai/AIToolRegistry';
import { aiOrchestrator } from '../../services/ai/AIOrchestrator';
import { GexTerminalModal } from '../gex/GexTerminalModal';
import { OptionsDataProvider } from '../../services/gex/OptionsDataProvider';
import { GexEngine } from '../../services/gex/GexEngine';
import { GexMetrics, OptionChainSnapshot } from '../../types/gex';
import { isPricePlausibleForSymbol } from '../../utils/priceSanity';

import { BinanceAdapter } from '../../services/exchange/BinanceAdapter';
import { ComexAdapter } from '../../services/exchange/ComexAdapter';
import { GoldPriceDevAdapter } from '../../services/exchange/GoldPriceDevAdapter';
import { MT5Adapter } from '../../services/exchange/MT5Adapter';
import { IExchangeAdapter } from '../../services/exchange/ExchangeAdapter';
import { ExchangeId, Candle } from '../../types/market';
import { InstrumentRegistry } from '../../services/market/InstrumentRegistry';
import { MarketSessionService } from '../../services/market/MarketSessionService';
import { OrderBookManager } from '../../services/orderbook/OrderBookManager';
import { HeatmapEngine } from '../../services/heatmap/HeatmapEngine';
import { BigTradesEngine } from '../../services/bigTrades/BigTradesEngine';
import { CvdEngine } from '../../services/cvd/CvdEngine';
import { LiquidityShiftDetector } from '../../services/heatmap/LiquidityShiftDetector';
import { FootprintEngine, getSymbolDefaultFootprintTick } from '../../services/footprint/FootprintEngine';
import { DeltaProfileEngine } from '../../services/deltaProfile/DeltaProfileEngine';
import { colorMapEngine } from '../../services/heatmap/ColorMap';
import { indexedDBCache } from '../../services/storage/IndexedDBCache';
import { mergeAndDeduplicateCandles, TIMEFRAME_SECONDS } from '../../utils/candleUtils';
import { FEATURES, shouldUseBackendStorage } from '../../config/features';

import {
  DEFAULT_TERMINAL_PREFERENCES,
  DEFAULT_HEATMAP_SETTINGS,
  DEFAULT_BIG_TRADES_SETTINGS,
  DEFAULT_CVD_SETTINGS,
  DEFAULT_DEPTH_PROFILE_SETTINGS,
  DEFAULT_FOOTPRINT_SETTINGS,
  DEFAULT_VWAP_SETTINGS,
  DEFAULT_GEX_SETTINGS,
  DEFAULT_DELTA_PROFILE_SETTINGS,
  TerminalPreferences,
  migrateLegacyTerminalPreferences,
} from '../../types/settings';
import { BigTradeAlertEvent } from '../../types/bigTrades';
import { CvdAlertEvent } from '../../types/cvd';
import { ConnectionState, LatencyMetrics } from '../../types/market';
import { HeatmapTimeSlice } from '../../types/heatmap';
import { PositionType } from '../../types/position';

export interface TradingTerminalProps {
  onLockTerminal?: () => void;
}

export const TradingTerminal: React.FC<TradingTerminalProps> = ({ onLockTerminal }) => {
  const [preferences, setPreferences] = useState<TerminalPreferences>(DEFAULT_TERMINAL_PREFERENCES);
  const [connectionState, setConnectionState] = useState<ConnectionState>('DISCONNECTED');
  const [latencyMetrics, setLatencyMetrics] = useState<LatencyMetrics>({
    wsPingMs: 0,
    orderBookAgeMs: 0,
    lastMessageTimestamp: 0,
    messageRatePerSec: 0,
    totalMessagesProcessed: 0,
    sequenceGapsDetected: 0,
    resyncCount: 0,
  });

  // Modal states
  const [isHeatmapSettingsOpen, setIsHeatmapSettingsOpen] = useState(false);
  const [isBigTradesSettingsOpen, setIsBigTradesSettingsOpen] = useState(false);
  const [bigTradeAlertToast, setBigTradeAlertToast] = useState<BigTradeAlertEvent | null>(null);
  const [isCvdSettingsOpen, setIsCvdSettingsOpen] = useState(false);
  const [cvdAlertToast, setCvdAlertToast] = useState<CvdAlertEvent | null>(null);
  const [activeWorkspaceTab, setActiveWorkspaceTab] = useState<'chart' | 'news'>('chart');
  const [newsAlertToast, setNewsAlertToast] = useState<ActiveNewsNotification | null>(null);
  const [hasImminentNews, setHasImminentNews] = useState(false);

  // Initialize Live News SSE stream & non-duplicate release notifications
  useEffect(() => {
    newsClientService.startLiveStream();
    const unsubAlert = newsClientService.onAlert((alert) => {
      setNewsAlertToast(alert);
      setTimeout(() => {
        setNewsAlertToast((cur) => (cur?.id === alert.id ? null : cur));
      }, 7500);
    });
    const unsubState = newsClientService.subscribe(() => {
      const risk = newsClientService.getCachedOrSyncRiskSummary(preferencesRef.current.symbol);
      setHasImminentNews(risk.riskLevel === 'HIGH_IMMINENT');
    });
    return () => {
      unsubAlert();
      unsubState();
    };
  }, []);
  const [isDepthProfileSettingsOpen, setIsDepthProfileSettingsOpen] = useState(false);
  const [isDeltaProfileSettingsOpen, setIsDeltaProfileSettingsOpen] = useState(false);
  const [isFootprintSettingsOpen, setIsFootprintSettingsOpen] = useState(false);
  const [isVwapSettingsOpen, setIsVwapSettingsOpen] = useState(false);
  const [isAbsorptionSettingsOpen, setIsAbsorptionSettingsOpen] = useState(false);
  const [isDiagnosticsOpen, setIsDiagnosticsOpen] = useState(false);
  const [isMarketComparisonOpen, setIsMarketComparisonOpen] = useState(false);
  const [isCacheModalOpen, setIsCacheModalOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isAIConfigOpen, setIsAIConfigOpen] = useState(false);
  const [selectedAIConfigProvider, setSelectedAIConfigProvider] = useState<AIProvider | undefined>(undefined);
  const [isAITerminalExpanded, setIsAITerminalExpanded] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      return window.innerWidth >= 1024;
    }
    return true;
  });

  // Responsive: collapse AI panel when viewport transitions to mobile/tablet (<1024px)
  useEffect(() => {
    let prevWidth = typeof window !== 'undefined' ? window.innerWidth : 1200;
    const handleResize = () => {
      const currentWidth = window.innerWidth;
      if (prevWidth >= 1024 && currentWidth < 1024) {
        setIsAITerminalExpanded(false);
      }
      prevWidth = currentWidth;
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);
  const [activeDrawingTool, setActiveDrawingTool] = useState<PositionType | null>(null);
  const [isRefreshingMarket, setIsRefreshingMarket] = useState(false);

  // GEX States
  const [isGexTerminalOpen, setIsGexTerminalOpen] = useState(false);
  const [optionChain, setOptionChain] = useState<OptionChainSnapshot | null>(null);
  const [gexMetrics, setGexMetrics] = useState<GexMetrics | null>(null);
  const [isGexLoading, setIsGexLoading] = useState(false);

  // Engine instances (memoized once on mount to prevent multi-engine churn on re-renders)
  const binanceAdapter = useMemo(() => new BinanceAdapter(), []);
  const comexAdapter = useMemo(() => new ComexAdapter(), []);
  const goldPriceDevAdapter = useMemo(() => new GoldPriceDevAdapter(), []);
  const mt5Adapter = useMemo(() => new MT5Adapter(), []);

  const binanceAdapterRef = useRef(binanceAdapter);
  const comexAdapterRef = useRef(comexAdapter);
  const goldPriceDevAdapterRef = useRef(goldPriceDevAdapter);
  const mt5AdapterRef = useRef(mt5Adapter);

  const getAdapter = useCallback((exchange: ExchangeId): IExchangeAdapter => {
    if (exchange === 'comex') return comexAdapterRef.current;
    if (exchange === 'goldprice_dev') return goldPriceDevAdapterRef.current;
    if (exchange === 'mt5') return mt5AdapterRef.current;
    return binanceAdapterRef.current;
  }, []);

  const orderBook = useMemo(() => new OrderBookManager(0.01), []);
  const orderBookRef = useRef(orderBook);

  const heatmapEngine = useMemo(() => new HeatmapEngine(250), []);
  const heatmapEngineRef = useRef(heatmapEngine);

  const bigTradesEngine = useMemo(
    () => new BigTradesEngine(DEFAULT_TERMINAL_PREFERENCES.bigTrades),
    []
  );
  const bigTradesEngineRef = useRef(bigTradesEngine);

  const cvdEngine = useMemo(
    () => new CvdEngine(DEFAULT_TERMINAL_PREFERENCES.cvd),
    []
  );
  const cvdEngineRef = useRef(cvdEngine);

  const shiftDetector = useMemo(() => new LiquidityShiftDetector(), []);
  const shiftDetectorRef = useRef(shiftDetector);

  const footprintEngine = useMemo(
    () =>
      new FootprintEngine(
        DEFAULT_TERMINAL_PREFERENCES.symbol,
        DEFAULT_TERMINAL_PREFERENCES.timeframe,
        getSymbolDefaultFootprintTick(DEFAULT_TERMINAL_PREFERENCES.symbol)
      ),
    []
  );
  const footprintEngineRef = useRef(footprintEngine);

  const absorptionEngine = useMemo(
    () => new AbsorptionEngine(DEFAULT_ABSORPTION_SETTINGS),
    []
  );
  const absorptionEngineRef = useRef(absorptionEngine);

  const deltaProfileEngine = useMemo(
    () =>
      new DeltaProfileEngine(
        DEFAULT_TERMINAL_PREFERENCES.symbol,
        DEFAULT_TERMINAL_PREFERENCES.exchange,
        DEFAULT_TERMINAL_PREFERENCES.timeframe
      ),
    []
  );
  const deltaProfileEngineRef = useRef(deltaProfileEngine);

  const chartRef = useRef<JarvisChartHandles | null>(null);

  const prevSliceRef = useRef<HeatmapTimeSlice | null>(null);
  const samplingTimerRef = useRef<number | null>(null);
  const progressiveTimerRef = useRef<number | null>(null);
  const candleSyncTimerRef = useRef<number | null>(null);
  const inFlightCandleLoads = useMemo(() => new Map<string, Promise<void>>(), []);
  const inFlightCandleLoadsRef = useRef(inFlightCandleLoads);
  const isLoadingMoreHistoryRef = useRef<boolean>(false);
  const hasReachedEarliestHistoryRef = useRef<boolean>(false);
  const preferencesRef = useRef(preferences);
  useEffect(() => {
    preferencesRef.current = preferences;
  }, [preferences]);

  // 1. Load preferences from IndexedDB on startup
  useEffect(() => {
    footprintEngineRef.current.setOrderBook(orderBookRef.current);
    bigTradesEngineRef.current.setOrderBook(orderBookRef.current);
    cvdEngineRef.current.setOrderBook(orderBookRef.current);
    cvdEngineRef.current.setBigTradesEngine(bigTradesEngineRef.current);
    absorptionEngineRef.current.setOrderBook(orderBookRef.current);
    absorptionEngineRef.current.setHeatmapEngine(heatmapEngineRef.current);
    aiToolRegistry.setContext({
      orderBook: orderBookRef.current,
      footprintEngine: footprintEngineRef.current,
      absorptionEngine: absorptionEngineRef.current,
      heatmapEngine: heatmapEngineRef.current,
      bigTradesEngine: bigTradesEngineRef.current,
      cvdEngine: cvdEngineRef.current,
      deltaProfileEngine: deltaProfileEngineRef.current,
    });

    const unsubCvdAlerts = cvdEngineRef.current.subscribeAlerts((alert) => {
      setCvdAlertToast(alert);
      setTimeout(() => {
        setCvdAlertToast((cur) => (cur?.id === alert.id ? null : cur));
      }, 4500);
    });

    const unsubBigTradeAlerts = bigTradesEngineRef.current.subscribeAlerts((alert) => {
      setBigTradeAlertToast(alert);
      const settings = bigTradesEngineRef.current.getActiveSettings();
      if (settings.alertSound && typeof window !== 'undefined' && typeof (window as any).AudioContext !== 'undefined') {
        try {
          const AudioCtx = (window as any).AudioContext || (window as any).webkitAudioContext;
          const ctx = new AudioCtx();
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.value = alert.side === 'buy' ? 660 : 440;
          gain.gain.value = 0.05;
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start();
          osc.stop(ctx.currentTime + 0.14);
        } catch {}
      }
      setTimeout(() => {
        setBigTradeAlertToast((cur) => (cur?.id === alert.id ? null : cur));
      }, 4500);
    });

    indexedDBCache.loadPreferences().then((stored) => {
      if (stored) {
        const migrated = migrateLegacyTerminalPreferences(stored as any);
        const inst = migrated.symbol ? InstrumentRegistry.getInstrument(migrated.symbol, migrated.exchange) : null;
        const safeSymbol = inst ? inst.symbol : DEFAULT_TERMINAL_PREFERENCES.symbol;
        const safeExchange = inst ? inst.providerId : DEFAULT_TERMINAL_PREFERENCES.exchange;

        // Mandate: At starting, all indicators and order-flow tools start disabled; user enables manually
        const activeDefaults: TerminalPreferences = {
          ...DEFAULT_TERMINAL_PREFERENCES,
          ...migrated,
          symbol: safeSymbol,
          exchange: safeExchange,
          showBigTrades: false,
          showAbsorption: false,
          showHeatmap: false,
          showDepthProfile: false,
          showFootprint: false,
          showBestBidAskLines: false,
          showLiquidityShifts: false,
          showVwap: false,
          showGex: false,
          showGexProfile: false,
          showDeltaProfile: false,
          showCandles: true,
          heatmap: {
            ...DEFAULT_HEATMAP_SETTINGS,
            ...migrated.heatmap,
            colorScale: 'bookmap',
            removeTradedLiquidity: false,
            minLiquidityQty: 0,
            lowerCutoffPercentile: 0,
            showContinuousHeatmap: false,
          },
          depthProfile: {
            ...DEFAULT_DEPTH_PROFILE_SETTINGS,
            ...migrated.depthProfile,
            enabled: false,
            widthPx: 210,
          },
          bigTrades: {
            ...DEFAULT_BIG_TRADES_SETTINGS,
            ...migrated.bigTrades,
            enabled: false,
          },
          absorption: {
            ...DEFAULT_ABSORPTION_SETTINGS,
            ...migrated.absorption,
            enabled: false,
          },
          footprint: {
            ...DEFAULT_FOOTPRINT_SETTINGS,
            ...migrated.footprint,
            enabled: false,
            showSideProfile: false,
          },
          vwap: {
            ...DEFAULT_VWAP_SETTINGS,
            ...migrated.vwap,
            enabled: false,
          },
          gex: {
            ...DEFAULT_GEX_SETTINGS,
            ...migrated.gex,
            enabled: false,
            showChartOverlay: false,
            showProfileLadder: false,
          },
          deltaProfile: {
            ...DEFAULT_DELTA_PROFILE_SETTINGS,
            ...migrated.deltaProfile,
            enabled: false,
          },
        };
        setPreferences(activeDefaults);
        bigTradesEngineRef.current.updateSettings(activeDefaults.bigTrades);
        cvdEngineRef.current.updateSettings(activeDefaults.cvd);
        absorptionEngineRef.current.updateSettings(activeDefaults.absorption);
        footprintEngineRef.current.updateSettings(activeDefaults.footprint);
        deltaProfileEngineRef.current.updateSettings(activeDefaults.deltaProfile);
        colorMapEngine.rebuildLut(
          activeDefaults.heatmap.colorScale,
          activeDefaults.heatmap.colorSaturation ?? 1.0,
          activeDefaults.heatmap.brightness,
          activeDefaults.heatmap.opacity
        );
      } else {
        bigTradesEngineRef.current.updateSettings(DEFAULT_TERMINAL_PREFERENCES.bigTrades);
        cvdEngineRef.current.updateSettings(DEFAULT_CVD_SETTINGS);
        absorptionEngineRef.current.updateSettings(DEFAULT_TERMINAL_PREFERENCES.absorption);
        footprintEngineRef.current.updateSettings(DEFAULT_TERMINAL_PREFERENCES.footprint);
      }
    });
    return () => {
      unsubBigTradeAlerts();
      unsubCvdAlerts();
    };
  }, []);

  const handleUpdatePreferences = useCallback((patch: Partial<TerminalPreferences>) => {
    // Synchronously purge stale cross-instrument state if symbol or exchange changes
    if (
      (patch.symbol && patch.symbol !== preferencesRef.current.symbol) ||
      (patch.exchange && patch.exchange !== preferencesRef.current.exchange)
    ) {
      const nextSym = patch.symbol || preferencesRef.current.symbol;
      latestCandlesRef.current = [];
      setRenderedCandles([]);
      orderBookRef.current.reset();
      deltaProfileEngineRef.current.clear();
      footprintEngineRef.current.clear();
      absorptionEngineRef.current.clear();
      shiftDetectorRef.current.clear();
      heatmapEngineRef.current.clear();
      bigTradesEngineRef.current.clear();
      aiOrchestrator.resetForSymbol(nextSym);
      aiOrchestrator.clearMessages();
      chartRef.current?.clearChart();
    }

    setPreferences((prev) => {
      const next = { ...prev, ...patch };

      // Keep showBigTrades and bigTrades.enabled in sync
      if (patch.showBigTrades !== undefined) {
        next.bigTrades = { ...next.bigTrades, enabled: patch.showBigTrades };
      }
      if (patch.bigTrades?.enabled !== undefined) {
        next.showBigTrades = patch.bigTrades.enabled;
      }

      // Keep showFootprint and footprint.enabled in sync
      if (patch.showFootprint !== undefined) {
        next.footprint = { ...next.footprint, enabled: patch.showFootprint };
      }
      if (patch.footprint?.enabled !== undefined) {
        next.showFootprint = patch.footprint.enabled;
      }

      // Keep showDepthProfile and depthProfile.enabled in sync
      if (patch.showDepthProfile !== undefined) {
        next.depthProfile = { ...next.depthProfile, enabled: patch.showDepthProfile };
      }
      if (patch.depthProfile?.enabled !== undefined) {
        next.showDepthProfile = patch.depthProfile.enabled;
      }

      // Keep showVwap and vwap.enabled in sync
      if (patch.showVwap !== undefined) {
        next.vwap = { ...next.vwap, enabled: patch.showVwap };
      }
      if (patch.vwap?.enabled !== undefined) {
        next.showVwap = patch.vwap.enabled;
      }

      // Keep showAbsorption and absorption.enabled in sync
      if (patch.showAbsorption !== undefined) {
        next.absorption = { ...next.absorption, enabled: patch.showAbsorption };
      }
      if (patch.absorption?.enabled !== undefined) {
        next.showAbsorption = patch.absorption.enabled;
      }

      // Keep showDeltaProfile and deltaProfile.enabled in sync
      if (patch.showDeltaProfile !== undefined) {
        next.deltaProfile = { ...next.deltaProfile, enabled: patch.showDeltaProfile };
      }
      if (patch.deltaProfile?.enabled !== undefined) {
        next.showDeltaProfile = patch.deltaProfile.enabled;
      }
      if (patch.deltaProfile || patch.showDeltaProfile !== undefined) {
        deltaProfileEngineRef.current.updateSettings(next.deltaProfile);
      }

      // Keep showCvd and cvd.enabled in sync
      if (patch.showCvd !== undefined) {
        next.cvd = { ...next.cvd, enabled: patch.showCvd };
      }
      if (patch.cvd?.enabled !== undefined) {
        next.showCvd = patch.cvd.enabled;
      }

      indexedDBCache.savePreferences(next);
      if (patch.bigTrades || patch.showBigTrades !== undefined) {
        bigTradesEngineRef.current.updateSettings(next.bigTrades);
      }
      if (patch.cvd || patch.showCvd !== undefined) {
        cvdEngineRef.current.updateSettings(next.cvd);
      }
      if (patch.heatmap || patch.showHeatmap !== undefined) {
        heatmapEngineRef.current.updateSettings(next.heatmap);
      }
      if (patch.footprint || patch.showFootprint !== undefined) {
        footprintEngineRef.current.updateSettings(next.footprint);
      }
      if (patch.absorption || patch.showAbsorption !== undefined) {
        absorptionEngineRef.current.updateSettings(next.absorption);
      }
      return next;
    });
  }, []);

  const latestCandlesRef = useRef<any[]>([]);
  const [renderedCandles, setRenderedCandles] = useState<Candle[]>([]);
  const currentInstrumentKeyRef = useRef<string>('');
  const currentSymbolKeyRef = useRef<string>('');
  const lastRenderedSyncRef = useRef<number>(0);
  const lastFootprintSyncRef = useRef<number>(0);
  const lastAbsorptionSyncRef = useRef<number>(0);
  const lastLiveTradeTimeRef = useRef<number>(0);
  const lastOrderBookUpdateTimeRef = useRef<number>(0);

  /**
   * Synchronizes all live analytical engines (Footprint, Delta Profile, Absorption, React Candle Prop)
   * whenever an active candle updates or a new bar opens, eliminating manual refreshes.
   */
  const syncLiveEnginesOnCandleUpdate = useCallback(
    (activeBar: Candle, isNewBar: boolean = false) => {
      if (!activeBar || activeBar.time <= 0) return;
      const now = Date.now();
      const prefs = preferencesRef.current;
      const inst = InstrumentRegistry.getInstrument(prefs.symbol, prefs.exchange);

      if (inst.supportsFootprint) {
        footprintEngineRef.current.updateLiveCandle(activeBar, orderBookRef.current);
      }
      deltaProfileEngineRef.current.updateLiveCandle(activeBar);

      // Periodically keep Delta Profile synced with Footprint candle levels
      if (isNewBar || now - lastFootprintSyncRef.current >= 1200) {
        lastFootprintSyncRef.current = now;
        if (inst.supportsFootprint) {
          deltaProfileEngineRef.current.syncFromFootprint(footprintEngineRef.current.getAllCandles());
        }
      }

      // Periodically sync candle-based structural Absorption when new bar forms or active candle evolves
      if (prefs.showAbsorption && (isNewBar || now - lastAbsorptionSyncRef.current >= 8000)) {
        lastAbsorptionSyncRef.current = now;
        if (latestCandlesRef.current.length >= 3 && typeof absorptionEngineRef.current.seedFromCandles === 'function') {
          absorptionEngineRef.current.seedFromCandles(latestCandlesRef.current);
        }
      }

      // Sync React renderedCandles prop immediately on new bar or throttled every ~1.2s for COB/Delta/GEX props
      if (isNewBar || now - lastRenderedSyncRef.current >= 1200) {
        lastRenderedSyncRef.current = now;
        setRenderedCandles([...latestCandlesRef.current]);
      }
    },
    []
  );

  const seedEngines = useCallback((candles: any[], symbol: string, timeframe: any, exchange: ExchangeId) => {
    const instrument = InstrumentRegistry.getInstrument(symbol, exchange);
    deltaProfileEngineRef.current.setInstrument(symbol, exchange, timeframe);
    bigTradesEngineRef.current.setInstrument(symbol, exchange, timeframe, instrument.priceTick);
    cvdEngineRef.current.setInstrument(symbol, exchange, timeframe);
    cvdEngineRef.current.syncCandles(candles);
    const sessionVol = Array.isArray(candles)
      ? candles.reduce((acc, c) => acc + (Number.isFinite(c?.volume) ? c.volume : 0), 0)
      : 0;
    bigTradesEngineRef.current.setSessionVolumeReference(sessionVol > 0 ? sessionVol : null);

    if (instrument.supportsFootprint) {
      footprintEngineRef.current.setTimeframe(timeframe);
      footprintEngineRef.current.clear();
      footprintEngineRef.current.seedFromCandles(candles, orderBookRef.current);
      deltaProfileEngineRef.current.syncFromFootprint(footprintEngineRef.current.getAllCandles());
    } else {
      footprintEngineRef.current.clear();
    }
    deltaProfileEngineRef.current.seedFromCandles(candles);

    if (instrument.supportsHeatmap) {
      heatmapEngineRef.current.seedFromCandlesAndOrderBook(candles, orderBookRef.current);
      heatmapEngineRef.current.seedHistoricalCandlesLiquidity(candles, symbol, exchange);
    } else {
      heatmapEngineRef.current.clear();
    }

    absorptionEngineRef.current.setContext(symbol, instrument.priceTick);
    if (typeof absorptionEngineRef.current.setTimeframe === 'function') {
      absorptionEngineRef.current.setTimeframe(timeframe);
    }
    if (typeof absorptionEngineRef.current.seedFromCandles === 'function') {
      absorptionEngineRef.current.seedFromCandles(candles);
    }
  }, []);

  // 2. Fetch Historical Candles (Instant RAM <1ms -> Instant DB <3ms -> Async Fresh Sync -> Progressive Background Pagination)
  const loadCandles = useCallback(async (symbol: string, timeframe: any, exchange: ExchangeId = preferencesRef.current.exchange) => {
    const cacheKey = `${exchange}_${symbol}_${timeframe}`;
    const adapter = getAdapter(exchange);
    const targetInst = InstrumentRegistry.getInstrument(symbol, exchange);

    // Cancel any background pagination from previous symbol/timeframe
    if (progressiveTimerRef.current !== null) {
      window.clearTimeout(progressiveTimerRef.current);
      progressiveTimerRef.current = null;
    }

    // Check Tier 1 synchronous cache before clearing to avoid unnecessary blank flicker
    const ramCandles = indexedDBCache.getCachedCandlesSync(symbol, timeframe, exchange);

    // Switch instrument key
    if (currentInstrumentKeyRef.current !== cacheKey) {
      currentInstrumentKeyRef.current = cacheKey;
      hasReachedEarliestHistoryRef.current = false;
      isLoadingMoreHistoryRef.current = false;
      latestCandlesRef.current = [];
      setRenderedCandles([]);
      if (!ramCandles || ramCandles.length === 0) {
        chartRef.current?.clearChart();
      }
    }

    let hasRendered = false;

    // TIER 0: Cloud Backend Fast Path (SQLite + Redis Hot Cache)
    const useBackend = await shouldUseBackendStorage();
    if (useBackend) {
      try {
        const limit = FEATURES.activeWorkingSetSize;
        const res = await fetch(
          `/api/candles?symbol=${encodeURIComponent(symbol)}&timeframe=${encodeURIComponent(timeframe)}&limit=${limit}`,
          { signal: AbortSignal.timeout(3000) }
        );
        const ct = res.headers.get('content-type') || '';
        if (res.ok && ct.includes('application/json')) {
          const backendCandles: Candle[] = await res.json();
          if (
            Array.isArray(backendCandles) &&
            backendCandles.length > 0 &&
            symbol === preferencesRef.current.symbol &&
            exchange === preferencesRef.current.exchange &&
            timeframe === preferencesRef.current.timeframe
          ) {
            const filteredBackend = backendCandles.filter(
              (c) => !MarketSessionService.isCandleInClosedSession(targetInst.marketSchedule, c.time)
            );
            if (filteredBackend.length > 0) {
              latestCandlesRef.current = filteredBackend;
              setRenderedCandles(filteredBackend);
              chartRef.current?.updateCandles(filteredBackend);
              seedEngines(filteredBackend, symbol, timeframe, exchange);
              indexedDBCache.saveCandles(symbol, timeframe, filteredBackend, exchange);
              return;
            }
          }
        }
      } catch (err) {
        console.warn('[TradingTerminal] Cloud backend query failed, falling back to client cache:', err);
      }
    }

    // TIER 1: In-Memory RAM Cache or Local Snapshot (Instant 0ms MT5-speed)
    if (
      ramCandles &&
      ramCandles.length > 0 &&
      symbol === preferencesRef.current.symbol &&
      exchange === preferencesRef.current.exchange &&
      timeframe === preferencesRef.current.timeframe
    ) {
      const filteredRam = ramCandles.filter(
        (c) => !MarketSessionService.isCandleInClosedSession(targetInst.marketSchedule, c.time)
      );
      if (filteredRam.length > 0) {
        latestCandlesRef.current = filteredRam;
        setRenderedCandles(filteredRam);
        chartRef.current?.updateCandles(filteredRam);
        seedEngines(filteredRam, symbol, timeframe, exchange);
        hasRendered = true;
      }
    }

    // Deduplicate in-flight requests for same symbol/timeframe
    if (inFlightCandleLoadsRef.current.has(cacheKey)) {
      return inFlightCandleLoadsRef.current.get(cacheKey);
    }

    const fetchPromise = (async () => {
      // 1. Kick off authoritative network fetch immediately in parallel (300 candles for instant < 20ms rendering)
      const networkFetch = adapter.fetchHistoricalCandles(symbol, timeframe, undefined, undefined, 300);

      // 2. Concurrently check IndexedDB local cache if not already rendered from RAM
      if (!hasRendered) {
        try {
          const dbCached = await indexedDBCache.loadCandles(symbol, timeframe, exchange);
          const tfSec = TIMEFRAME_SECONDS[timeframe] || 60;
          const isGold = symbol.toUpperCase().includes('XAU') || symbol.toUpperCase() === 'GC';
          if (
            dbCached &&
            dbCached.length > 0 &&
            !hasRendered &&
            symbol === preferencesRef.current.symbol &&
            exchange === preferencesRef.current.exchange &&
            timeframe === preferencesRef.current.timeframe
          ) {
            const validDb = dbCached.filter((c) =>
              Number.isFinite(c.time) && c.time > 0 &&
              Number.isFinite(c.open) && c.open > 0 &&
              Number.isFinite(c.high) && c.high > 0 &&
              Number.isFinite(c.low) && c.low > 0 &&
              Number.isFinite(c.close) && c.close > 0 &&
              c.low <= c.high &&
              !MarketSessionService.isCandleInClosedSession(targetInst.marketSchedule, c.time)
            ).map((c) => ({
              ...c,
              time: (Math.floor(c.time / tfSec) * tfSec) as any,
              high: Math.max(c.high, c.open, c.close),
              low: Math.min(c.low, c.open, c.close),
            }));
            const sample = validDb.slice(-30).map((c) => c.close).sort((a, b) => a - b);
            const median = sample[Math.floor(sample.length / 2)];
            if (median > 0 && !(isGold && (median > 15000 || median < 500))) {
              latestCandlesRef.current = validDb;
              setRenderedCandles(validDb);
              chartRef.current?.updateCandles(validDb);
              seedEngines(validDb, symbol, timeframe, exchange);
              hasRendered = true;
            }
          }
        } catch (e) {
          console.warn('[TradingTerminal] Local cache read error:', e);
        }
      }

      try {
        // Step 3: Await latest authoritative candles from network
        const freshCandles = await networkFetch;
        if (freshCandles && freshCandles.length > 0) {
          // Discard if symbol/exchange/timeframe changed while request was in-flight
          if (
            symbol !== preferencesRef.current.symbol ||
            exchange !== preferencesRef.current.exchange ||
            timeframe !== preferencesRef.current.timeframe
          ) {
            return;
          }

          // Filter: valid OHLC, correct relationship, skip closed-session bars, align to timeframe grid
          // NEVER sanitize wicks — the exchange data is the truth
          const isGold = symbol.toUpperCase().includes('XAU') || symbol.toUpperCase() === 'GC';
          const tfSec = TIMEFRAME_SECONDS[timeframe] || 60;
          const validBars = freshCandles.filter((c) =>
            Number.isFinite(c.time) && c.time > 0 &&
            Number.isFinite(c.open) && c.open > 0 &&
            Number.isFinite(c.high) && c.high > 0 &&
            Number.isFinite(c.low) && c.low > 0 &&
            Number.isFinite(c.close) && c.close > 0 &&
            c.low <= c.high &&
            !MarketSessionService.isCandleInClosedSession(targetInst.marketSchedule, c.time)
          ).map((c) => ({
            ...c,
            time: (Math.floor(c.time / tfSec) * tfSec) as any,
            high: Math.max(c.high, c.open, c.close),
            low: Math.min(c.low, c.open, c.close),
          }));
          const sample = validBars.slice(-30).map((c) => c.close).sort((a, b) => a - b);
          const median = sample[Math.floor(sample.length / 2)];

          if (isGold && (median > 15000 || median < 500)) {
            console.warn('[TradingTerminal] Rejecting invalid candles for Gold:', symbol, median);
            return;
          }

          const validFresh = median > 0
            ? validBars.filter((c) =>
                c.close >= median * 0.5 && c.close <= median * 2.0
              )
            : validBars;

          // Step 4: Seamlessly merge fresh candles with existing buffer
          const existingFiltered = latestCandlesRef.current;
          const merged = existingFiltered.length > 0
            ? mergeAndDeduplicateCandles(existingFiltered, validFresh, timeframe)
            : validFresh;

          latestCandlesRef.current = merged;
          setRenderedCandles(merged);

          // Step 5: Update the chart immediately with smooth auto-scaling
          chartRef.current?.updateCandles(merged);
          indexedDBCache.saveCandles(symbol, timeframe, merged, exchange);
          seedEngines(merged, symbol, timeframe, exchange);

          // Ingest recent & historical trades if supported (never reconstruct Big Trades from OHLC)
          const instrument = InstrumentRegistry.getInstrument(symbol, exchange);
          deltaProfileEngineRef.current.setInstrument(symbol, exchange, preferences.timeframe);
          if (instrument.supportsTrades) {
            adapter.fetchRecentTrades(symbol, 500).then((trades) => {
              if (symbol !== preferencesRef.current.symbol) return;
              bigTradesEngineRef.current.ingestHistoricalTrades(trades);
              cvdEngineRef.current.ingestHistoricalTrades(trades);
              trades.forEach((t) => {
                footprintEngineRef.current.addTrade(t);
                deltaProfileEngineRef.current.addTrade(t);
              });
            }).catch(() => {});

            if (
              instrument.supportsBigTrades &&
              typeof adapter.fetchAggTrades === 'function' &&
              validFresh.length > 0
            ) {
              const startMs = validFresh[0].time * 1000;
              const endMs = validFresh[validFresh.length - 1].time * 1000;
              adapter.fetchAggTrades(symbol, startMs, endMs, 1000).then((aggTrades) => {
                if (symbol !== preferencesRef.current.symbol || !Array.isArray(aggTrades)) return;
                bigTradesEngineRef.current.ingestHistoricalTrades(aggTrades);
                cvdEngineRef.current.ingestHistoricalTrades(aggTrades);
              }).catch(() => {});
            }
          }
        }

      } catch (e) {
        console.warn('[TradingTerminal] Could not fetch remote klines:', e);
      } finally {
        inFlightCandleLoadsRef.current.delete(cacheKey);
      }
    })();

    inFlightCandleLoadsRef.current.set(cacheKey, fetchPromise);
    return fetchPromise;
  }, [getAdapter, seedEngines]);

  // Reverse scroll historical pagination: fetches older candles from backend
  const handleLoadMoreHistory = useCallback(async () => {
    if (isLoadingMoreHistoryRef.current || hasReachedEarliestHistoryRef.current) return;
    const currentBars = latestCandlesRef.current;
    if (!currentBars || currentBars.length === 0) return;

    const oldest = currentBars[0];
    if (!oldest || !oldest.time) return;

    const symbol = preferencesRef.current.symbol;
    const timeframe = preferencesRef.current.timeframe;
    const endTime = Math.floor(oldest.time) - 1;

    isLoadingMoreHistoryRef.current = true;
    try {
      let olderCandles: Candle[] = [];
      const useBackend = await shouldUseBackendStorage();
      if (useBackend) {
        try {
          const res = await fetch(
            `/api/candles?symbol=${encodeURIComponent(symbol)}&timeframe=${encodeURIComponent(timeframe)}&endTime=${endTime}&limit=200`,
            { signal: AbortSignal.timeout(3000) }
          );
          const ct = res.headers.get('content-type') || '';
          if (res.ok && ct.includes('application/json')) {
            olderCandles = await res.json();
          }
        } catch {}
      }

      if (!olderCandles || olderCandles.length === 0) {
        const adapter = getAdapter(preferencesRef.current.exchange);
        olderCandles = await adapter.fetchHistoricalCandles(symbol, timeframe, undefined, endTime, 200);
      }

      if (Array.isArray(olderCandles) && olderCandles.length > 0) {
        const merged = mergeAndDeduplicateCandles(olderCandles, latestCandlesRef.current, timeframe);
        latestCandlesRef.current = merged;
        setRenderedCandles(merged);
        chartRef.current?.prependOlderCandles(olderCandles);

        // Lazy historical Big Trades fetch when user scrolls backward
        const adapter = getAdapter(preferencesRef.current.exchange);
        const inst = InstrumentRegistry.getInstrument(symbol, preferencesRef.current.exchange);
        if (inst.supportsBigTrades && typeof adapter.fetchAggTrades === 'function') {
          const histStartMs = olderCandles[0].time * 1000;
          const histEndMs = endTime * 1000;
          adapter.fetchAggTrades(symbol, histStartMs, histEndMs, 1000).then((aggTrades) => {
            if (symbol !== preferencesRef.current.symbol || !Array.isArray(aggTrades)) return;
            bigTradesEngineRef.current.ingestHistoricalTrades(aggTrades);
            cvdEngineRef.current.ingestHistoricalTrades(aggTrades);
          }).catch(() => {});
        }
      } else {
        hasReachedEarliestHistoryRef.current = true;
      }
    } catch (err) {
      console.warn('[TradingTerminal] Failed to fetch older candles:', err);
    } finally {
      isLoadingMoreHistoryRef.current = false;
    }
  }, []);

  // 3. Connect to live market data and coordinate pipelines
  useEffect(() => {
    const exchange = preferences.exchange;
    const symbol = preferences.symbol;
    const adapter = getAdapter(exchange);
    const orderBook = orderBookRef.current;
    const heatmap = heatmapEngineRef.current;
    const bigTrades = bigTradesEngineRef.current;
    const shiftDetector = shiftDetectorRef.current;

    // Reset latestCandlesRef when switching symbol, exchange, or timeframe!
    const currentKey = `${exchange}_${symbol}_${preferences.timeframe}`;
    if (currentInstrumentKeyRef.current !== currentKey) {
      currentInstrumentKeyRef.current = currentKey;
      hasReachedEarliestHistoryRef.current = false;
      isLoadingMoreHistoryRef.current = false;
      latestCandlesRef.current = [];
      setRenderedCandles([]);
      chartRef.current?.clearChart();
    }

    // Reset in-flight requests (do NOT clear chart to pitch black; loadCandles paints cached bars in 0ms)
    inFlightCandleLoadsRef.current.clear();

    // Only reset the live order book when changing the symbol or exchange!
    // Changing timeframe (e.g. 1m to 15m) keeps the continuous live order book and heatmap active!
    const symbolKey = `${exchange}_${symbol}`;
    const isNewSymbol = currentSymbolKeyRef.current !== symbolKey;
    if (isNewSymbol) {
      currentSymbolKeyRef.current = symbolKey;
      orderBook.reset();
      heatmap.clear();
      shiftDetector.clear();
      deltaProfileEngineRef.current.clear();
      aiOrchestrator.resetForSymbol(symbol);
      aiOrchestrator.clearMessages();
      const defaultTick = getSymbolDefaultFootprintTick(symbol);
      footprintEngineRef.current.clear();
      footprintEngineRef.current.setSymbol(symbol, exchange, defaultTick);
      footprintEngineRef.current.setOrderBook(orderBookRef.current);
      absorptionEngineRef.current.clear();
      absorptionEngineRef.current.setContext(symbol);
      prevSliceRef.current = null;
    }

    const instrument = InstrumentRegistry.getInstrument(symbol, exchange);
    bigTrades.setInstrument(symbol, exchange, preferences.timeframe, instrument.priceTick);
    cvdEngineRef.current.setInstrument(symbol, exchange, preferences.timeframe);
    footprintEngineRef.current.setTimeframe(preferences.timeframe);

    // Recover latest monotonic CVD checkpoint from Redis without blocking UI
    fetch(`/api/cvd/state?exchange=${encodeURIComponent(exchange)}&instrument=${encodeURIComponent(symbol)}&resetMode=${encodeURIComponent(preferencesRef.current.cvd.resetMode)}`, {
      signal: AbortSignal.timeout(1500),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.state && preferencesRef.current.symbol === symbol) {
          cvdEngineRef.current.reconcileRemoteSnapshot(data.state);
        }
      })
      .catch(() => {});
    if (typeof absorptionEngineRef.current.setTimeframe === 'function') {
      absorptionEngineRef.current.setTimeframe(preferences.timeframe);
    }

    deltaProfileEngineRef.current.setInstrument(symbol, exchange, preferences.timeframe);

    // Set tick size from instrument definition
    orderBook.setTickSize(instrument.priceTick);

    // Initial klines fetch for selected timeframe (renders in 0-3ms from RAM/IDB cache)
    loadCandles(symbol, preferences.timeframe, exchange);

    // Start Order Book Snapshot and Sequence Synchronization on symbol change or initial connect
    if (instrument.supportsOrderBook && (isNewSymbol || orderBook.getStats().bidLevelsCount === 0)) {
      orderBook.synchronize(adapter, symbol).then(async () => {
        // Re-seed heatmap with synchronized order book + latest candles
        if (latestCandlesRef.current.length > 0 && instrument.supportsHeatmap) {
          heatmap.seedFromCandlesAndOrderBook(latestCandlesRef.current, orderBook);
          heatmap.seedHistoricalCandlesLiquidity(latestCandlesRef.current, symbol, exchange);
        }

        // Load genuine historical slices previously recorded for THIS symbol from IndexedDB (up to 24h back)
        try {
          const queryStartMs = Date.now() - 24 * 3600000;
          const cachedSlices = await indexedDBCache.loadSlices(symbol, queryStartMs, Date.now());
          if (cachedSlices.length > 0) {
            heatmap.loadHistoricalSlices(cachedSlices);
          }
        } catch (err) {
          console.warn('[TradingTerminal] Could not load cached slices:', err);
        }

        // Sample initial authoritative live slice
        const isFutures = instrument.instrumentType === 'linear_perpetual' || instrument.instrumentType === 'commodity_futures';
        const marketType = isFutures ? 'linear_perpetual' : 'spot';
        heatmap.sampleOrderBook(orderBook, symbol, exchange, marketType, 100);
      });
    }

    // Connect adapter stream
    adapter.connect(symbol, preferences.timeframe, {
      onDepthUpdate: (update) => {
        if (!instrument.supportsOrderBook) return;
        lastOrderBookUpdateTimeRef.current = Date.now();
        orderBook.handleDepthUpdate(update, adapter, symbol);
      },
      onTrade: (trade) => {
        if (!instrument.supportsTrades || !trade || !Number.isFinite(trade.price) || trade.price <= 0) return;
        const targetSym = preferencesRef.current.symbol.toUpperCase().replace(/[-_/]/g, '');
        const isGoldTarget = targetSym.includes('XAU') || targetSym === 'GC' || targetSym === 'GOLD';
        const trSym = (trade.symbol || symbol).toUpperCase().replace(/[-_/]/g, '');
        const isGoldTrade = trSym.includes('XAU') || trSym === 'GC' || trSym === 'GOLD';

        if (isGoldTarget) {
          if (!isGoldTrade) return;
        } else if (!InstrumentRegistry.symbolsMatch(trSym, targetSym)) {
          return;
        }

        // =========================================================================
        // INSTITUTIONAL TICK SANITIZATION & RESTING ORDER OUTLIER GUARD
        // Prevent spurious ticks, resting limit liquidity or flash wicks from corrupting
        // the order book, trade engines, or candle OHLC wicks!
        // =========================================================================
        const curBestBid = orderBook.getBestBid();
        const curBestAsk = orderBook.getBestAsk();
        const lastBar = latestCandlesRef.current.length > 0 ? latestCandlesRef.current[latestCandlesRef.current.length - 1] : null;
        const refPrice = lastBar && lastBar.close > 0
          ? lastBar.close
          : (curBestBid > 0 && curBestAsk > 0 ? (curBestBid + curBestAsk) / 2 : trade.price);

        // 1. OrderBook Inside Spread Guard:
        // A genuine market execution strictly occurs at or near the best bid/ask.
        // If order book has active spread and the trade deviates > 0.4% from inside market,
        // it is an out-of-market resting limit order / aberrant packet and must be ignored.
        if (curBestBid > 0 && curBestAsk > 0 && curBestAsk >= curBestBid) {
          if (trade.price < curBestBid * 0.985 || trade.price > curBestAsk * 1.015) {
            return;
          }
        }

        // 2. Candle Wick Outlier Protection:
        // Protect against rogue packets from wrong symbol streams (> 8% deviation from reference close)
        if (refPrice > 0) {
          const tickDev = Math.abs(trade.price - refPrice) / refPrice;
          if (tickDev > 0.08) {
            const confirmedByBook = curBestBid > 0 && curBestAsk > 0 &&
              trade.price >= curBestBid * 0.985 && trade.price <= curBestAsk * 1.015;
            if (!confirmedByBook) {
              return;
            }
          }
        }

        const prefs = preferencesRef.current;
        const inst = InstrumentRegistry.getInstrument(preferencesRef.current.symbol, preferencesRef.current.exchange);
        lastLiveTradeTimeRef.current = Date.now();

        // Consume resting limit liquidity at the traded price so COB and prices move dynamically!
        orderBook.consumeLiquidity(trade.price, trade.quantity, trade.side);

        // Always keep live session engines fed so enabling any tool later shows live data immediately without manual refresh
        if (inst.supportsHeatmap) {
          shiftDetector.recordTrade(trade);
          heatmap.recordTrade(trade);
        }
        if (inst.supportsFootprint) {
          footprintEngineRef.current.addTrade(trade);
        }
        if (prefs.showAbsorption) {
          absorptionEngineRef.current.recordTrade(trade);
        }
        deltaProfileEngineRef.current.addTrade(trade);

        // Keep latestCandlesRef synchronized on every tick
        const session = MarketSessionService.getSessionInfo(inst.marketSchedule);
        const tfSec = TIMEFRAME_SECONDS[preferencesRef.current.timeframe] || 60;
        const tradeSec = Math.floor((trade.timestamp || Date.now()) / 1000);
        const barTime = Math.floor(tradeSec / tfSec) * tfSec;

        const isStreamGoverned = isGoldTarget || targetSym.includes('NAS') || targetSym.includes('NDX');
        if (isStreamGoverned) {
          // For stream-governed instruments (XAUUSD, NAS100), the candlestick OHLC and price scale
          // are governed by the authoritative TradingView stream via onKline and live execution trades.
          // Trades contribute volume and live tick updates to the forming candle and order-flow engines.
          if (!session.isOpen || MarketSessionService.isCandleInClosedSession(inst.marketSchedule, barTime)) {
            return;
          }
          if (latestCandlesRef.current.length > 0) {
            let isNewBar = false;
            const last = latestCandlesRef.current[latestCandlesRef.current.length - 1];
            if (last.time === barTime) {
              last.volume = (last.volume || 0) + (trade.quantity || 0);
              last.close = trade.price;
              last.high = Math.max(last.high, trade.price);
              last.low = Math.min(last.low > 0 ? last.low : trade.price, trade.price);
            } else if (last.time < barTime) {
              isNewBar = true;
              latestCandlesRef.current.push({
                time: barTime,
                open: trade.price,
                high: trade.price,
                low: trade.price,
                close: trade.price,
                volume: trade.quantity || 0,
              });
            }
            const active = latestCandlesRef.current[latestCandlesRef.current.length - 1];
            chartRef.current?.updateLiveCandle(active);
            syncLiveEnginesOnCandleUpdate(active, isNewBar);
          }
          chartRef.current?.updateTickPrice(trade.price, trade.timestamp);
          bigTrades.addTrade(trade);
          cvdEngineRef.current.addTrade(trade);
          return;
        }

        if (!session.isOpen) {
          // Market closed - update price label only, do NOT form or advance candles
          chartRef.current?.updateTickPrice(trade.price, trade.timestamp);
          return;
        }

        if (MarketSessionService.isCandleInClosedSession(inst.marketSchedule, barTime)) {
          chartRef.current?.updateTickPrice(trade.price, trade.timestamp);
          return;
        }

        if (latestCandlesRef.current.length > 0) {
          let isNewBar = false;
          const last = latestCandlesRef.current[latestCandlesRef.current.length - 1];
          if (last.time === barTime) {
            // Canonical Invariant: Expand high and low truthfully. Never shrink or discard valid price wicks.
            last.high = Math.max(last.high, trade.price);
            last.low = Math.min(last.low, trade.price);
            last.close = trade.price;
            last.volume = (last.volume || 0) + (trade.quantity || 0);
          } else if (last.time < barTime) {
            isNewBar = true;
            // New bar formed: Open is the first authentic executed trade price in the interval
            latestCandlesRef.current.push({
              time: barTime,
              open: trade.price,
              high: trade.price,
              low: trade.price,
              close: trade.price,
              volume: trade.quantity || 0,
            });

            // If more than 1 bar elapsed (gap detected due to tab sleep or stale initial cache),
            // seamlessly fill intermediate bars in background so no holes exist between history and live stream.
            if (barTime - last.time > tfSec) {
              const curSym = preferencesRef.current.symbol;
              const curTf = preferencesRef.current.timeframe;
              adapter.fetchHistoricalCandles(curSym, curTf, undefined, undefined, 20).then((recentBars) => {
                if (recentBars && recentBars.length > 0 && curSym === preferencesRef.current.symbol) {
                  const merged = mergeAndDeduplicateCandles(latestCandlesRef.current, recentBars, curTf);
                  latestCandlesRef.current = merged;
                  setRenderedCandles(merged);
                  chartRef.current?.updateCandles(merged);
                }
              }).catch(() => {});
            }
          }
          const active = latestCandlesRef.current[latestCandlesRef.current.length - 1];
          chartRef.current?.updateLiveCandle(active);
          syncLiveEnginesOnCandleUpdate(active, isNewBar);
        }

        chartRef.current?.updateTickPrice(trade.price, trade.timestamp);
        bigTrades.addTrade(trade);
        cvdEngineRef.current.addTrade(trade);
      },
      onKline: (candle) => {
        if (!candle || !Number.isFinite(candle.close) || candle.close <= 0) return;
        const targetSym = preferencesRef.current.symbol.toUpperCase().replace(/[-_/]/g, '');
        const isGoldTarget = targetSym.includes('XAU') || targetSym === 'GC' || targetSym === 'GOLD';
        const sSym = symbol.toUpperCase().replace(/[-_/]/g, '');
        const isGoldKline = sSym.includes('XAU') || sSym === 'GC' || sSym === 'GOLD';

        if (isGoldTarget) {
          if (!isGoldKline) return;
        } else if (sSym !== targetSym) {
          return;
        }

        // Verify candle matches current timeframe interval and align
        const tfSec = TIMEFRAME_SECONDS[preferencesRef.current.timeframe] || 60;
        const alignedCandle = { ...candle, time: Math.floor(candle.time / tfSec) * tfSec };

        const inst = InstrumentRegistry.getInstrument(preferencesRef.current.symbol, preferencesRef.current.exchange);
        const session = MarketSessionService.getSessionInfo(inst.marketSchedule);
        if (!session.isOpen || MarketSessionService.isCandleInClosedSession(inst.marketSchedule, alignedCandle.time)) {
          return;
        }

        if (latestCandlesRef.current.length > 0) {
          let isNewBar = false;
          const last = latestCandlesRef.current[latestCandlesRef.current.length - 1];
          if (last.time === alignedCandle.time) {
            // Authoritative kline reconciliation: keep true exchange open, reflect authentic exchange OHLC
            // For larger timeframes (tfSec > 60), the candle OPEN is locked once the bar starts.
            // NEVER allow subsequent 1-minute ticks or klines to overwrite the open of a larger candle!
            const isFirstMinuteOfBar = candle.time === alignedCandle.time;
            if (!last.open || last.open <= 0 || tfSec <= 60 || isFirstMinuteOfBar) {
              last.open = alignedCandle.open > 0 ? alignedCandle.open : last.open;
            }
            if (tfSec <= 60) {
              last.high = alignedCandle.high;
              last.low = alignedCandle.low;
            } else {
              last.high = Math.max(last.high || alignedCandle.high, alignedCandle.high, alignedCandle.close, last.open);
              last.low = Math.min(last.low && last.low > 0 ? last.low : alignedCandle.low, alignedCandle.low, alignedCandle.close, last.open);
            }
            last.close = alignedCandle.close;
            if (alignedCandle.volume) last.volume = Math.max(last.volume || 0, alignedCandle.volume);
          } else if (last.time < alignedCandle.time) {
            isNewBar = true;
            // Advance to new interval: preserve authentic exchange open (never erase market gaps)
            latestCandlesRef.current.push({
              time: alignedCandle.time,
              open: alignedCandle.open,
              high: Math.max(alignedCandle.high, alignedCandle.open, alignedCandle.close),
              low: Math.min(alignedCandle.low, alignedCandle.open, alignedCandle.close),
              close: alignedCandle.close,
              volume: alignedCandle.volume || 0,
            });

            if (alignedCandle.time - last.time > tfSec) {
              const curSym = preferencesRef.current.symbol;
              const curTf = preferencesRef.current.timeframe;
              adapter.fetchHistoricalCandles(curSym, curTf, undefined, undefined, 20).then((recentBars) => {
                if (recentBars && recentBars.length > 0 && curSym === preferencesRef.current.symbol) {
                  const merged = mergeAndDeduplicateCandles(latestCandlesRef.current, recentBars, curTf);
                  latestCandlesRef.current = merged;
                  setRenderedCandles(merged);
                  chartRef.current?.updateCandles(merged);
                }
              }).catch(() => {});
            }
          }
          const active = latestCandlesRef.current[latestCandlesRef.current.length - 1];
          chartRef.current?.updateLiveCandle(active);
          chartRef.current?.updateTickPrice(active.close, (alignedCandle.time || Math.floor(Date.now() / 1000)) * 1000);
          syncLiveEnginesOnCandleUpdate(active, isNewBar);
        }
      },
      onConnectionChange: (state, metrics) => {
        const session = MarketSessionService.getSessionInfo(instrument.marketSchedule);
        if (!session.isOpen && state === 'LIVE') {
          setConnectionState('STALE');
        } else {
          setConnectionState(state);
        }
        setLatencyMetrics(metrics);
      },
      onError: (err) => {
        console.warn('[TradingTerminal] Adapter error:', err);
      },
    });

    // Background Candle Watchdog (guarantees new candles form and advance every 2.5s)
    let syncTickCount = 0;
    candleSyncTimerRef.current = (setInterval as any)(async () => {
      if (document.visibilityState === 'hidden') return; // Eliminate background CPU & network lag while user is away

      const curExchange = preferencesRef.current.exchange;
      const curSymbol = preferencesRef.current.symbol;
      const curTf = preferencesRef.current.timeframe;
      if (curExchange !== exchange || curSymbol !== symbol) return;

      const inst = InstrumentRegistry.getInstrument(curSymbol, curExchange);
      const session = MarketSessionService.getSessionInfo(inst.marketSchedule);
      if (!session.isOpen) return; // Never advance or sync candles when market is closed

      syncTickCount++;
      const nowSec = Math.floor(Date.now() / 1000);
      const tfSec = TIMEFRAME_SECONDS[curTf] || 60;
      const currentBarStart = Math.floor(nowSec / tfSec) * tfSec;
      const lastBar = latestCandlesRef.current[latestCandlesRef.current.length - 1];

      // Re-sync when new candle interval has elapsed or periodically every 15s
      const isNewBarDue = !lastBar || lastBar.time < currentBarStart;
      const isPeriodicSync = syncTickCount % 6 === 0;

      if (isNewBarDue || isPeriodicSync) {
        try {
          const freshBars = await adapter.fetchHistoricalCandles(curSymbol, curTf, undefined, undefined, 5);
          if (
            curSymbol !== preferencesRef.current.symbol ||
            curExchange !== preferencesRef.current.exchange ||
            curTf !== preferencesRef.current.timeframe
          ) {
            return;
          }
          if (freshBars && freshBars.length > 0) {
            const valid = freshBars.filter((c) =>
              Number.isFinite(c.time) && c.time > 0 &&
              Number.isFinite(c.open) && c.open > 0 &&
              Number.isFinite(c.high) && c.high > 0 &&
              Number.isFinite(c.low) && c.low > 0 &&
              Number.isFinite(c.close) && c.close > 0 &&
              c.low <= c.high &&
              !MarketSessionService.isCandleInClosedSession(inst.marketSchedule, c.time)
            ).map((c) => ({
              ...c,
              time: (Math.floor(c.time / tfSec) * tfSec) as any,
            }));

            if (valid.length > 0) {
              const merged = mergeAndDeduplicateCandles(latestCandlesRef.current, valid, curTf);
              if (merged.length > 0) {
                latestCandlesRef.current = merged;
                // Only pass confirmed closed bars to chart so delayed REST polling never overwrites the live forming bar!
                const closedBars = valid.filter((c) => c.time < currentBarStart);
                if (closedBars.length > 0) {
                  chartRef.current?.incrementalUpdateCandles(closedBars);
                  if (inst.supportsFootprint) {
                    for (const cb of closedBars) {
                      footprintEngineRef.current.updateLiveCandle(cb, orderBookRef.current);
                    }
                  }
                }
                const formingBar = valid.find((c) => c.time === currentBarStart);
                if (formingBar) {
                  chartRef.current?.updateLiveCandle(formingBar);
                  syncLiveEnginesOnCandleUpdate(formingBar, isNewBarDue);
                } else {
                  const active = merged[merged.length - 1];
                  if (active) {
                    syncLiveEnginesOnCandleUpdate(active, isNewBarDue || closedBars.length > 0);
                  }
                }
                if (syncTickCount % 12 === 0) {
                  indexedDBCache.saveCandles(curSymbol, curTf, merged, curExchange);
                }
              }
            }
          }
        } catch {}

        // Self-healing Order Book & Trade backfill if WebSocket depth/trade streams pause
        const nowMs = Date.now();
        if (inst.supportsOrderBook && nowMs - lastOrderBookUpdateTimeRef.current > 12000) {
          lastOrderBookUpdateTimeRef.current = nowMs;
          orderBook.synchronize(adapter, curSymbol).catch(() => {});
        }
        if (inst.supportsTrades && isPeriodicSync && nowMs - lastLiveTradeTimeRef.current > 12000) {
          adapter.fetchRecentTrades(curSymbol, 60).then((trades) => {
            if (curSymbol !== preferencesRef.current.symbol || !Array.isArray(trades)) return;
            bigTradesEngineRef.current.ingestHistoricalTrades(trades);
            cvdEngineRef.current.ingestHistoricalTrades(trades);
            for (const t of trades) {
              if (inst.supportsFootprint) footprintEngineRef.current.addTrade(t);
              deltaProfileEngineRef.current.addTrade(t);
            }
            if (inst.supportsFootprint) {
              deltaProfileEngineRef.current.syncFromFootprint(footprintEngineRef.current.getAllCandles());
            }
          }).catch(() => {});
        }
        // Periodically checkpoint monotonic CVD state to Redis
        if (isPeriodicSync) {
          const snap = cvdEngineRef.current.exportStateSnapshot();
          if (snap && snap.latestEventTimestampMs > 0) {
            fetch('/api/cvd/state', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ snapshot: snap }),
            }).catch(() => {});
          }
        }
      }
    }, 2500);

    // Re-sync candles seamlessly when tab returns to foreground without reloading or resetting viewport
    let lastHiddenTimestamp = 0;
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        lastHiddenTimestamp = Date.now();
      } else if (document.visibilityState === 'visible') {
        const elapsedSinceHidden = lastHiddenTimestamp > 0 ? Date.now() - lastHiddenTimestamp : 0;
        lastHiddenTimestamp = 0;
        if (elapsedSinceHidden > 10000) {
          const curSymbol = preferencesRef.current.symbol;
          const curTf = preferencesRef.current.timeframe;
          const curExchange = preferencesRef.current.exchange;
          const targetAdapter = getAdapter(curExchange);
          const targetInst = InstrumentRegistry.getInstrument(curSymbol, curExchange);
          const tfSec = TIMEFRAME_SECONDS[curTf] || 60;
          const nowSec = Math.floor(Date.now() / 1000);
          const currentBarStart = Math.floor(nowSec / tfSec) * tfSec;

          targetAdapter.fetchHistoricalCandles(curSymbol, curTf, undefined, undefined, 15).then((recentBars) => {
            if (
              recentBars &&
              recentBars.length > 0 &&
              curSymbol === preferencesRef.current.symbol &&
              curTf === preferencesRef.current.timeframe &&
              curExchange === preferencesRef.current.exchange
            ) {
              const valid = recentBars.filter((c) =>
                Number.isFinite(c.time) && c.time > 0 &&
                Number.isFinite(c.close) && c.close > 0 &&
                !MarketSessionService.isCandleInClosedSession(targetInst.marketSchedule, c.time)
              ).map((c) => ({
                ...c,
                time: (Math.floor(c.time / tfSec) * tfSec) as any,
              }));

              if (valid.length > 0) {
                const merged = mergeAndDeduplicateCandles(latestCandlesRef.current, valid, curTf);
                latestCandlesRef.current = merged;
                const closedBars = valid.filter((c) => c.time < currentBarStart);
                if (closedBars.length > 0) {
                  chartRef.current?.incrementalUpdateCandles(closedBars);
                }
              }
            }
          }).catch(() => {});
        }
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    // Start periodic order-book sampling for Heatmap Time Slices (every 250ms for buttery-smooth live edge)
    samplingTimerRef.current = (setInterval as any)(() => {
      if (document.visibilityState === 'hidden') return; // Guard against unnecessary background CPU/memory load while tab is hidden
      const prefs = preferencesRef.current;
      if (!prefs.showHeatmap && !prefs.showLiquidityShifts) {
        return; // Guard against unnecessary background CPU/memory load when heatmap is off
      }
      if (!instrument.supportsHeatmap) {
        return; // Guard against fabricating fake heatmap slices for instruments without L2 book
      }

      const isFutures = instrument.instrumentType === 'linear_perpetual' || instrument.instrumentType === 'commodity_futures';
      const marketType = isFutures ? 'linear_perpetual' : 'spot';
      const slice = heatmap.sampleOrderBook(orderBook, symbol, exchange, marketType, 100);
      if (slice) {
        // Stream to Online Redis Hot Cache (zero client browser storage)
        indexedDBCache.queueSlice(symbol, slice);

        // Detect liquidity shifts
        if (prefs.showLiquidityShifts && prevSliceRef.current) {
          shiftDetector.detectShifts(prevSliceRef.current, slice);
        }
        prevSliceRef.current = slice;
      }
    }, 600);

    return () => {
      if (candleSyncTimerRef.current) {
        clearInterval(candleSyncTimerRef.current);
        candleSyncTimerRef.current = null;
      }
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (samplingTimerRef.current) {
        clearInterval(samplingTimerRef.current);
        samplingTimerRef.current = null;
      }
      if (progressiveTimerRef.current) {
        window.clearTimeout(progressiveTimerRef.current);
        progressiveTimerRef.current = null;
      }
      adapter.disconnect();
    };
  }, [preferences.exchange, preferences.symbol, preferences.timeframe, loadCandles, getAdapter]);

  // Fullscreen toggle
  const handleToggleFullscreen = useCallback(() => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().then(() => setIsFullscreen(true)).catch(() => {});
    } else {
      document.exitFullscreen().then(() => setIsFullscreen(false)).catch(() => {});
    }
  }, []);

  const handleZoomIn = useCallback(() => chartRef.current?.zoomIn(), []);
  const handleZoomOut = useCallback(() => chartRef.current?.zoomOut(), []);
  const handleResetView = useCallback(() => chartRef.current?.resetView(), []);
  const handleJumpToLatest = useCallback(() => chartRef.current?.jumpToLatest(), []);
  const handleOpenHeatmapSettings = useCallback(() => setIsHeatmapSettingsOpen(true), []);
  const handleOpenBigTradesSettings = useCallback(() => setIsBigTradesSettingsOpen(true), []);
  const handleOpenVwapSettings = useCallback(() => setIsVwapSettingsOpen(true), []);
  const handleOpenDepthProfileSettings = useCallback(() => setIsDepthProfileSettingsOpen(true), []);
  const handleOpenFootprintSettings = useCallback(() => setIsFootprintSettingsOpen(true), []);
  const handleOpenAbsorptionSettings = useCallback(() => setIsAbsorptionSettingsOpen(true), []);
  const handleOpenDiagnostics = useCallback(() => setIsDiagnosticsOpen(true), []);
  const handleOpenCacheModal = useCallback(() => setIsCacheModalOpen(true), []);
  const handleOpenGexTerminal = useCallback(() => setIsGexTerminalOpen(true), []);
  const handleToggleAITerminal = useCallback(() => setIsAITerminalExpanded((prev) => !prev), []);
  const handleOpenAIConfig = useCallback((initialProvider?: any) => {
    const validProvider: AIProvider =
      typeof initialProvider === 'string' && ['gemini', 'openai', 'grok'].includes(initialProvider)
        ? (initialProvider as AIProvider)
        : 'gemini';
    setSelectedAIConfigProvider(validProvider);
    setIsAIConfigOpen(true);
  }, []);
  const handleSelectDrawingTool = useCallback((tool: PositionType | null) => {
    setActiveDrawingTool((prev) => (prev === tool ? null : tool));
  }, []);
  const handleClearDrawingTool = useCallback(() => {
    setActiveDrawingTool(null);
  }, []);

  // Dedicated Market Refresh Action: Refreshes chart candles, COB, and all engines without altering active tools or AI
  const handleRefreshMarketData = useCallback(async () => {
    if (isRefreshingMarket) return;
    setIsRefreshingMarket(true);

    const symbol = preferencesRef.current.symbol;
    const timeframe = preferencesRef.current.timeframe;
    const exchange = preferencesRef.current.exchange;
    const adapter = getAdapter(exchange);
    const instrument = InstrumentRegistry.getInstrument(symbol, exchange);

    try {
      // 1. Invalidate in-flight loads so fresh network fetch is forced
      const cacheKey = `${exchange}_${symbol}_${timeframe}`;
      inFlightCandleLoadsRef.current.delete(cacheKey);

      // 2. Fetch fresh authoritative candles
      const tfSec = TIMEFRAME_SECONDS[timeframe] || 60;
      let freshBars: Candle[] = [];
      try {
        const rawBars = await adapter.fetchHistoricalCandles(symbol, timeframe, undefined, undefined, 300);
        if (Array.isArray(rawBars) && rawBars.length > 0) {
          freshBars = rawBars
            .filter((c) =>
              Number.isFinite(c.time) && c.time > 0 &&
              Number.isFinite(c.open) && c.open > 0 &&
              Number.isFinite(c.high) && c.high > 0 &&
              Number.isFinite(c.low) && c.low > 0 &&
              Number.isFinite(c.close) && c.close > 0 &&
              c.low <= c.high &&
              !MarketSessionService.isCandleInClosedSession(instrument.marketSchedule, c.time)
            )
            .map((c) => ({
              ...c,
              time: (Math.floor(c.time / tfSec) * tfSec) as any,
              high: Math.max(c.high, c.open, c.close),
              low: Math.min(c.low, c.open, c.close),
            }));
        }
      } catch (err) {
        console.warn('[TradingTerminal] Direct adapter fetch in refresh failed, using loadCandles fallback:', err);
      }

      if (freshBars.length > 0 && symbol === preferencesRef.current.symbol) {
        const existingFiltered = latestCandlesRef.current;
        const merged = existingFiltered.length > 0
          ? mergeAndDeduplicateCandles(existingFiltered, freshBars, timeframe)
          : freshBars;

        latestCandlesRef.current = merged;
        setRenderedCandles(merged);
        chartRef.current?.updateCandles(merged);
        indexedDBCache.saveCandles(symbol, timeframe, merged, exchange);
        seedEngines(merged, symbol, timeframe, exchange);
      } else {
        await loadCandles(symbol, timeframe, exchange);
      }

      // 3. Re-synchronize Order Book & COB snapshot
      if (instrument.supportsOrderBook) {
        await orderBook.synchronize(adapter, symbol);

        // Re-sample order book slice for heatmap
        const isFutures = instrument.instrumentType === 'linear_perpetual' || instrument.instrumentType === 'commodity_futures';
        const marketType = isFutures ? 'linear_perpetual' : 'spot';
        heatmapEngineRef.current.sampleOrderBook(orderBookRef.current, symbol, exchange, marketType, 100);

        // Re-link order book to footprint & delta engines
        footprintEngineRef.current.setOrderBook(orderBookRef.current);
      }

      // 4. Ingest recent trades to refresh Delta Profile, Footprint, and Big Trades
      if (instrument.supportsTrades) {
        try {
          const trades = await adapter.fetchRecentTrades(symbol, 300);
          if (symbol === preferencesRef.current.symbol && Array.isArray(trades)) {
            bigTradesEngineRef.current.ingestHistoricalTrades(trades);
            cvdEngineRef.current.ingestHistoricalTrades(trades);
            trades.forEach((t) => {
              footprintEngineRef.current.addTrade(t);
              deltaProfileEngineRef.current.addTrade(t);
            });
            if (instrument.supportsFootprint) {
              deltaProfileEngineRef.current.syncFromFootprint(footprintEngineRef.current.getAllCandles());
            }
          }
        } catch {}
      }

      // 5. Jump chart to latest view
      chartRef.current?.jumpToLatest();
    } catch (err) {
      console.warn('[TradingTerminal] Market data refresh error:', err);
    } finally {
      // Keep spin visible briefly for clear user feedback
      setTimeout(() => {
        setIsRefreshingMarket(false);
      }, 600);
    }
  }, [isRefreshingMarket, getAdapter, loadCandles, seedEngines]);

  // Provides latest live candles & order-book price directly from refs so AI Chat & Trade Analysis never read stale React props
  const getLatestAIMarketContext = useCallback(() => {
    const sym = preferencesRef.current.symbol;
    const rawCandles = latestCandlesRef.current.length > 0 ? latestCandlesRef.current : renderedCandles;
    const validCandles =
      rawCandles.length > 0 && isPricePlausibleForSymbol(sym, rawCandles[rawCandles.length - 1]?.close)
        ? rawCandles
        : [];
    const ob = orderBookRef.current;
    const rawPrice =
      ob.getLastTradedPrice() ||
      ob.getStats().midPrice ||
      (validCandles[validCandles.length - 1]?.close || 0);
    const livePrice = isPricePlausibleForSymbol(sym, rawPrice) ? rawPrice : undefined;
    return { candles: validCandles, livePrice };
  }, [renderedCandles]);

  // GEX Options Chain & Order Book Calculation Engine
  const fetchOptionsData = useCallback(async (symbol: string) => {
    setIsGexLoading(true);
    try {
      const ob = orderBookRef.current;
      const ex = preferencesRef.current.exchange;
      const lastBar = latestCandlesRef.current[latestCandlesRef.current.length - 1];
      const spot = ob.getLastTradedPrice() || ob.getStats().midPrice || ob.getBestBid() || (lastBar?.close || 0);

      const metrics = GexEngine.computeGexFromOrderBook(
        ob,
        symbol,
        spot,
        preferences.gex,
        ex,
        latestCandlesRef.current
      );
      setGexMetrics(metrics);

      const chain = OptionsDataProvider.createOptionChainFromOrderBook(
        ob,
        symbol,
        spot,
        ex,
        latestCandlesRef.current
      );
      setOptionChain(chain);
    } catch (err) {
      console.error('[TradingTerminal] Failed to calculate GEX metrics:', err);
      setOptionChain(null);
      setGexMetrics(null);
    } finally {
      setIsGexLoading(false);
    }
  }, [preferences.gex]);

  // Load option chain on symbol or exchange switch
  useEffect(() => {
    fetchOptionsData(preferences.symbol);
  }, [preferences.symbol, preferences.exchange, fetchOptionsData]);

  // Immediately synchronize any tool the instant the user enables it so manual refresh is never needed
  useEffect(() => {
    const candles = latestCandlesRef.current;
    const active = candles.length > 0 ? candles[candles.length - 1] : null;
    const inst = InstrumentRegistry.getInstrument(preferences.symbol, preferences.exchange);

    if (preferences.showFootprint && inst.supportsFootprint && active) {
      if (footprintEngineRef.current.getAllCandles().length === 0) {
        footprintEngineRef.current.seedFromCandles(candles, orderBookRef.current);
      } else {
        footprintEngineRef.current.updateLiveCandle(active, orderBookRef.current);
      }
      footprintEngineRef.current.notifyListeners(true);
    }

    if (preferences.showHeatmap && inst.supportsHeatmap) {
      if (heatmapEngineRef.current.getSlices().length === 0 && candles.length > 0) {
        heatmapEngineRef.current.seedFromCandlesAndOrderBook(candles, orderBookRef.current);
        heatmapEngineRef.current.seedHistoricalCandlesLiquidity(candles, preferences.symbol, preferences.exchange);
      }
      const isFutures = inst.instrumentType === 'linear_perpetual' || inst.instrumentType === 'commodity_futures';
      heatmapEngineRef.current.sampleOrderBook(orderBookRef.current, preferences.symbol, preferences.exchange, isFutures ? 'linear_perpetual' : 'spot', 100);
    }

    if (preferences.showAbsorption && candles.length >= 3) {
      absorptionEngineRef.current.seedFromCandles(candles);
    }

    if (preferences.showDeltaProfile) {
      if (candles.length > 0) {
        deltaProfileEngineRef.current.seedFromCandles(candles);
      }
      if (inst.supportsFootprint) {
        deltaProfileEngineRef.current.syncFromFootprint(footprintEngineRef.current.getAllCandles());
      }
      deltaProfileEngineRef.current.notify();
    }

    if (preferences.showGex || preferences.showGexProfile) {
      fetchOptionsData(preferences.symbol);
    }
  }, [
    preferences.showFootprint,
    preferences.showHeatmap,
    preferences.showAbsorption,
    preferences.showDeltaProfile,
    preferences.showGex,
    preferences.showGexProfile,
    preferences.symbol,
    preferences.exchange,
    fetchOptionsData,
  ]);

  // Real-Time GEX recalculation as Order Book depth updates
  useEffect(() => {
    let lastCalcTime = 0;
    const unsub = orderBook.subscribe(() => {
      if (document.visibilityState === 'hidden') return;

      const now = Date.now();
      const prefs = preferencesRef.current;
      const isGexActive = prefs.showGex || prefs.showGexProfile || isGexTerminalOpen;
      const minInterval = isGexActive ? 400 : 2500;

      // Adaptive throttle: 400ms when GEX is actively inspected/visualized, 2500ms when idle
      if (now - lastCalcTime < minInterval) return;
      lastCalcTime = now;

      const sym = prefs.symbol;
      const ex = prefs.exchange;
      const gexSettings = prefs.gex;
      const lastBar = latestCandlesRef.current[latestCandlesRef.current.length - 1];
      const spot = orderBook.getLastTradedPrice() || orderBook.getStats().midPrice || orderBook.getBestBid() || (lastBar?.close || 0);

      const metrics = GexEngine.computeGexFromOrderBook(
        orderBook,
        sym,
        spot,
        gexSettings,
        ex,
        latestCandlesRef.current
      );
      setGexMetrics(metrics);

      const chain = OptionsDataProvider.createOptionChainFromOrderBook(
        orderBook,
        sym,
        spot,
        ex,
        latestCandlesRef.current
      );
      setOptionChain(chain);
    });
    return unsub;
  }, [orderBook, isGexTerminalOpen]);

  return (
    <div
      className="jarvis-trading-terminal"
      style={{
        display: 'flex',
        flexDirection: 'column',
        width: '100%',
        maxWidth: '100%',
        height: '100dvh',
        position: 'fixed',
        inset: 0,
        overflow: 'hidden',
        background: '#070709',
      }}
    >
      {/* Top Professional Toolbar */}
      <TopToolbar
        preferences={preferences}
        onUpdatePreferences={handleUpdatePreferences}
        connectionState={connectionState}
        latencyMetrics={latencyMetrics}
        colorMapEngine={colorMapEngine}
        onZoomIn={handleZoomIn}
        onZoomOut={handleZoomOut}
        onResetView={handleResetView}
        onJumpToLatest={handleJumpToLatest}
        onToggleFullscreen={handleToggleFullscreen}
        isFullscreen={isFullscreen}
        onOpenHeatmapSettings={handleOpenHeatmapSettings}
        onOpenBigTradesSettings={handleOpenBigTradesSettings}
        bigTradesSubtitle={(() => {
          const cap = bigTradesEngine.getCapabilityInfo();
          if (!cap.supportsBigTrades) return `Unavailable • Quote Feed Only`;
          const diag = bigTradesEngine.getThresholdDiagnostics();
          return `${diag.filterMode === 'auto' ? `Auto ${diag.intensity.toUpperCase()}` : 'Manual'} • Min ${diag.calculatedMinimum} ${diag.unitLabel}`;
        })()}
        onOpenVwapSettings={handleOpenVwapSettings}
        onOpenDepthProfileSettings={handleOpenDepthProfileSettings}
        onOpenDeltaProfileSettings={() => setIsDeltaProfileSettingsOpen(true)}
        onOpenCvdSettings={() => setIsCvdSettingsOpen(true)}
        cvdSubtitle={(() => {
          const cap = cvdEngine.getCapabilityInfo();
          if (cap.classificationMethod === 'unavailable') return 'Unavailable • Quote Feed';
          return `${preferences.cvd.visualizationMode.toUpperCase()} • ${preferences.cvd.resetMode.toUpperCase()} • ${cap.dataQualityLabel}`;
        })()}
        onOpenFootprintSettings={handleOpenFootprintSettings}
        onOpenAbsorptionSettings={handleOpenAbsorptionSettings}
        onOpenDiagnostics={handleOpenDiagnostics}
        onOpenMarketComparison={() => setIsMarketComparisonOpen(true)}
        onOpenCacheModal={handleOpenCacheModal}
        onOpenGexTerminal={handleOpenGexTerminal}
        gexMetrics={gexMetrics}
        onLockTerminal={onLockTerminal}
        onOpenAIConfig={handleOpenAIConfig}
        onToggleAITerminal={handleToggleAITerminal}
        isAITerminalOpen={isAITerminalExpanded}
        activeDrawingTool={activeDrawingTool}
        onSelectDrawingTool={handleSelectDrawingTool}
        onRefreshMarket={handleRefreshMarketData}
        isRefreshingMarket={isRefreshingMarket}
        activeTab={activeWorkspaceTab}
        onSelectTab={setActiveWorkspaceTab}
        hasImminentHighImpactNews={hasImminentNews}
      />

      {/* Full-Page Dedicated News & Economic Calendar Terminal when NEWS Tab Active */}
      {activeWorkspaceTab === 'news' && (
        <NewsTerminal
          currentSymbol={preferences.symbol}
          onBackToChart={() => setActiveWorkspaceTab('chart')}
        />
      )}

      {/* Main Terminal Viewport: Left AI Panel + Right Chart Area (kept mounted to preserve WS/CVD streams) */}
      <div style={{ flex: 1, display: activeWorkspaceTab === 'chart' ? 'flex' : 'none', flexDirection: 'row', position: 'relative', overflow: 'hidden' }}>
        {(() => {
          const rawCandles = latestCandlesRef.current.length > 0 ? latestCandlesRef.current : renderedCandles;
          const safeCandles = (rawCandles.length > 0 && isPricePlausibleForSymbol(preferences.symbol, rawCandles[rawCandles.length - 1]?.close))
            ? rawCandles
            : [];
          const rawLivePrice = orderBook.getLastTradedPrice() || orderBook.getStats().midPrice || (safeCandles[safeCandles.length - 1]?.close || 0);
          const safeLivePrice = isPricePlausibleForSymbol(preferences.symbol, rawLivePrice) ? rawLivePrice : undefined;

          return (
            <JarvisAITerminal
              symbol={preferences.symbol}
              timeframe={preferences.timeframe}
              candles={safeCandles}
              livePrice={safeLivePrice}
              isExpanded={isAITerminalExpanded}
              onToggleExpand={handleToggleAITerminal}
              onOpenConfig={handleOpenAIConfig}
              onRefreshMarket={handleRefreshMarketData}
              isRefreshingMarket={isRefreshingMarket}
              getLatestMarketContext={getLatestAIMarketContext}
            />
          );
        })()}

        <main style={{ flex: 1, position: 'relative', overflow: 'hidden' }}>
          <JarvisChart
            ref={chartRef}
            candles={renderedCandles}
            preferences={preferences}
            orderBook={orderBook}
            heatmapEngine={heatmapEngine}
            bigTradesEngine={bigTradesEngine}
            shiftDetector={shiftDetector}
            colorMapEngine={colorMapEngine}
            footprintEngine={footprintEngine}
            absorptionEngine={absorptionEngine}
            onUpdatePreferences={handleUpdatePreferences}
            connectionState={connectionState}
            onLoadMoreHistory={handleLoadMoreHistory}
            activeDrawingTool={activeDrawingTool}
            onClearDrawingTool={handleClearDrawingTool}
            gexMetrics={gexMetrics}
            onOpenGexSettings={handleOpenGexTerminal}
            deltaProfileEngine={deltaProfileEngineRef.current}
            onOpenDeltaProfileSettings={() => setIsDeltaProfileSettingsOpen(true)}
            cvdEngine={cvdEngineRef.current}
            onOpenCvdSettings={() => setIsCvdSettingsOpen(true)}
            onOpenNewsTerminal={() => setActiveWorkspaceTab('news')}
          />
        </main>
      </div>

      {/* Modals */}
      <HeatmapSettingsModal
        isOpen={isHeatmapSettingsOpen}
        onClose={() => setIsHeatmapSettingsOpen(false)}
        settings={preferences.heatmap}
        onChange={(updated) => handleUpdatePreferences({ heatmap: updated })}
        colorMapEngine={colorMapEngine}
      />

      <BigTradesSettingsModal
        isOpen={isBigTradesSettingsOpen}
        onClose={() => setIsBigTradesSettingsOpen(false)}
        instrumentSymbol={preferences.symbol}
        settings={preferences.bigTrades}
        capability={bigTradesEngine.getCapabilityInfo()}
        diagnostics={bigTradesEngine.getThresholdDiagnostics()}
        onChange={(updated) => handleUpdatePreferences({ bigTrades: updated })}
        onLoadHistoricalRange={(days) => {
          const adapter = getAdapter(preferencesRef.current.exchange);
          const sym = preferencesRef.current.symbol;
          const cap = bigTradesEngineRef.current.getCapabilityInfo();
          if (cap.supportsBigTrades && typeof adapter.fetchAggTrades === 'function') {
            const endMs = Date.now();
            const startMs = Math.max(endMs - Math.min(days, 7) * 86_400_000, endMs - 6 * 3600_000);
            adapter.fetchAggTrades(sym, startMs, endMs, 1000).then((agg) => {
              if (sym === preferencesRef.current.symbol && Array.isArray(agg)) {
                bigTradesEngineRef.current.ingestHistoricalTrades(agg);
              }
            }).catch(() => {});
          }
        }}
      />

      {bigTradeAlertToast && (
        <div
          style={{
            position: 'fixed',
            bottom: 22,
            right: 22,
            zIndex: 80,
            padding: '9px 14px',
            borderRadius: 7,
            background: 'rgba(10, 15, 28, 0.96)',
            border: `1px solid ${bigTradeAlertToast.side === 'buy' ? '#00e5c8' : '#ff4d6d'}`,
            boxShadow: '0 8px 24px rgba(0,0,0,0.65)',
            color: '#f8fafc',
            fontSize: 12,
            fontWeight: 700,
          }}
        >
          {bigTradeAlertToast.message}
        </div>
      )}

      <CvdSettingsModal
        isOpen={isCvdSettingsOpen}
        onClose={() => setIsCvdSettingsOpen(false)}
        settings={preferences.cvd}
        capability={cvdEngine.getCapabilityInfo()}
        onChange={(updated) => handleUpdatePreferences({ cvd: updated })}
        onManualReset={() => {
          const nowTs = Date.now();
          cvdEngineRef.current.triggerManualReset(nowTs);
          handleUpdatePreferences({
            cvd: { ...preferencesRef.current.cvd, resetMode: 'manual', manualResetTimestampMs: nowTs },
          });
        }}
      />

      {cvdAlertToast && (
        <div
          style={{
            position: 'fixed',
            bottom: bigTradeAlertToast ? 68 : 22,
            right: 22,
            zIndex: 80,
            padding: '9px 14px',
            borderRadius: 7,
            background: 'rgba(10, 15, 28, 0.96)',
            border: '1px solid #38bdf8',
            boxShadow: '0 8px 24px rgba(0,0,0,0.65)',
            color: '#f8fafc',
            fontSize: 12,
            fontWeight: 700,
          }}
        >
          {cvdAlertToast.message}
        </div>
      )}

      {newsAlertToast && (
        <div
          onClick={() => setActiveWorkspaceTab('news')}
          style={{
            position: 'fixed',
            bottom: bigTradeAlertToast || cvdAlertToast ? 114 : 22,
            right: 22,
            zIndex: 85,
            padding: '10px 14px',
            borderRadius: 7,
            cursor: 'pointer',
            background: 'rgba(10, 15, 28, 0.98)',
            border: `1px solid ${newsAlertToast.impact === 'high' ? '#ef4444' : '#f59e0b'}`,
            boxShadow: '0 10px 28px rgba(0,0,0,0.75)',
            color: '#f8fafc',
            fontSize: 12,
            fontWeight: 700,
          }}
        >
          {newsAlertToast.message}
        </div>
      )}

      <AbsorptionSettingsModal
        isOpen={isAbsorptionSettingsOpen}
        onClose={() => setIsAbsorptionSettingsOpen(false)}
        settings={preferences.absorption}
        onChange={(updated) => handleUpdatePreferences({ absorption: updated })}
        onReset={() => handleUpdatePreferences({ absorption: DEFAULT_ABSORPTION_SETTINGS })}
        absorptionEngine={absorptionEngine}
      />

      <VwapSettingsModal
        isOpen={isVwapSettingsOpen}
        onClose={() => setIsVwapSettingsOpen(false)}
        settings={preferences.vwap}
        onChange={(updated) => handleUpdatePreferences({ vwap: updated })}
        onReset={() => handleUpdatePreferences({ vwap: DEFAULT_TERMINAL_PREFERENCES.vwap })}
      />

      <DepthProfileSettingsModal
        isOpen={isDepthProfileSettingsOpen}
        onClose={() => setIsDepthProfileSettingsOpen(false)}
        settings={preferences.depthProfile}
        onChange={(updated) => handleUpdatePreferences({ depthProfile: updated })}
        onReset={() => handleUpdatePreferences({ depthProfile: DEFAULT_TERMINAL_PREFERENCES.depthProfile })}
      />

      <DeltaProfileSettingsModal
        isOpen={isDeltaProfileSettingsOpen}
        onClose={() => setIsDeltaProfileSettingsOpen(false)}
        settings={preferences.deltaProfile}
        symbol={preferences.symbol}
        exchange={preferences.exchange}
        onChange={(updated) => handleUpdatePreferences({ deltaProfile: updated })}
        onReset={() => handleUpdatePreferences({ deltaProfile: DEFAULT_TERMINAL_PREFERENCES.deltaProfile })}
      />

      <FootprintSettingsModal
        isOpen={isFootprintSettingsOpen}
        onClose={() => setIsFootprintSettingsOpen(false)}
        settings={preferences.footprint}
        onChange={(updated) => handleUpdatePreferences({ footprint: updated })}
        onReset={() => handleUpdatePreferences({ footprint: DEFAULT_TERMINAL_PREFERENCES.footprint })}
      />

      <OrderBookDiagnosticsModal
        isOpen={isDiagnosticsOpen}
        onClose={() => setIsDiagnosticsOpen(false)}
        orderBook={orderBook}
        metrics={latencyMetrics}
        onTriggerResync={() => {
          orderBook.reset();
          orderBook.synchronize(getAdapter(preferences.exchange), preferences.symbol);
        }}
      />

      <MarketDataComparisonModal
        isOpen={isMarketComparisonOpen}
        onClose={() => setIsMarketComparisonOpen(false)}
        pipeline={canonicalMarketDataEngine.getPipeline(preferences.symbol, preferences.timeframe)}
        currentSymbol={preferences.symbol}
      />

      <CacheSettingsModal
        isOpen={isCacheModalOpen}
        onClose={() => setIsCacheModalOpen(false)}
        onReloadHistory={() => loadCandles(preferences.symbol, preferences.timeframe)}
      />

      {/* JARVIS Multi-AI Engine Configuration Modal (Phase 1) */}
      <AIConfigModal
        isOpen={isAIConfigOpen}
        initialProvider={selectedAIConfigProvider}
        onClose={() => {
          setIsAIConfigOpen(false);
          setSelectedAIConfigProvider(undefined);
        }}
      />

      {/* GEX — Gamma Exposure Analytics & Scenario Terminal */}
      <GexTerminalModal
        isOpen={isGexTerminalOpen}
        onClose={() => setIsGexTerminalOpen(false)}
        symbol={preferences.symbol}
        currentSpotPrice={orderBook.getLastTradedPrice() || orderBook.getStats().midPrice || (latestCandlesRef.current[latestCandlesRef.current.length - 1]?.close || 0)}
        metrics={gexMetrics}
        settings={preferences.gex}
        onUpdateSettings={(patch) =>
          handleUpdatePreferences({ gex: { ...preferences.gex, ...patch } })
        }
        onRefresh={() => fetchOptionsData(preferences.symbol)}
        isLoading={isGexLoading}
        orderBook={orderBook}
        exchange={preferences.exchange}
      />
    </div>
  );
};
