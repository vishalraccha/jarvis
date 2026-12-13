/**
 * JARVIS Institutional Big Trades & Large Executions Engine
 * Phases 1-11 Complete Architecture:
 * - Separate / Cumulative / MBO execution processing with sequence & ID deduplication
 * - Adaptive statistical Auto Threshold Engine (Low / Medium / Strong) + Full Manual overrides
 * - Honest Aggressor Side classification (Exchange-reported / Quote-estimated / Unknown)
 * - Strict Timeframe Independence (events retain original timestamp & volume across 1m-1d)
 * - Zoom-Aware Bookmap-style Volume Dots bucketing
 * - Horizontal Execution Zones, Real-time Alerts with cooldown, and AI Analytics
 * - Zero fake candle seeding or OANDA quote-tick fabrication
 */

import { Candle, CandleTimeframe, ExchangeId, MarketTrade, TradeSide } from '../../types/market';
import {
  AIBigTradesAnalytics,
  AggressorClassificationMethod,
  BigTradeAlertEvent,
  BigTradeEvent,
  BigTradeInstrumentSettings,
  BigTradeMarkerShape,
  BigTradeReactionSummary,
  BigTradeSessionFilter,
  BigTradesSettings,
  BigTradeZone,
  DataSourceCapabilityInfo,
  DEFAULT_BIG_TRADES_SETTINGS,
  resolveInstrumentBigTradeSettings,
  ThresholdDiagnostics,
  VolumeDotBucket,
} from '../../types/bigTrades';
import { OrderBookManager } from '../orderbook/OrderBookManager';
import { AutoThresholdEngine } from './AutoThresholdEngine';
import {
  isAcceptedTradeQuality,
  normalizeBigTradeInstrumentKey,
  resolveDataSourceCapability,
} from './DataSourceCapabilities';

interface ClassifiedRawTrade {
  trade: MarketTrade;
  executionId: string;
  classifiedSide: TradeSide;
  aggressorMethod: AggressorClassificationMethod;
  dataQuality: NonNullable<MarketTrade['dataQuality']>;
  nearbyBid: number | null;
  nearbyAsk: number | null;
}

interface InstrumentStore {
  rawTrades: ClassifiedRawTrade[];
  seenKeys: Set<string>;
  keyOrder: string[];
  cumulativeEvents: BigTradeEvent[];
  separateEvents: BigTradeEvent[];
  mboEvents: BigTradeEvent[];
  hasHistoricalTrades: boolean;
  hasLiveTrades: boolean;
  hasMboEvents: boolean;
  hasEstimatedAggressor: boolean;
  providersSeen: Set<string>;
  earliestTs: number;
  latestTs: number;
  sessionVolume: number;
  sessionDayKey: string;
}

const MAX_RAW_TRADES_PER_INSTRUMENT = 25_000;

export class BigTradesEngine {
  private symbol: string = 'XAUUSD';
  private canonicalSymbol: string = 'XAUUSD';
  private exchange: ExchangeId = 'binance';
  private timeframe: CandleTimeframe = '1m';
  private priceTick: number = 0.01;
  private globalSettings: BigTradesSettings = { ...DEFAULT_BIG_TRADES_SETTINGS, perInstrument: {} };
  private autoThresholdEngine: AutoThresholdEngine = new AutoThresholdEngine();
  private orderBook: OrderBookManager | null = null;

  // Bounded cache isolated cleanly by provider + canonical instrument
  private stores: Map<string, InstrumentStore> = new Map();
  private listeners: Set<() => void> = new Set();
  private alertListeners: Set<(alert: BigTradeAlertEvent) => void> = new Set();
  private lastAlertTimeBySide: Record<string, number> = {};
  private sessionCandleVolume: number | null = null;

  constructor(settings: BigTradesSettings = DEFAULT_BIG_TRADES_SETTINGS) {
    this.globalSettings = {
      ...DEFAULT_BIG_TRADES_SETTINGS,
      ...settings,
      perInstrument: { ...(settings.perInstrument || {}) },
    };
  }

  public setOrderBook(ob: OrderBookManager | null): void {
    this.orderBook = ob;
  }

  public setSessionVolumeReference(volume: number | null): void {
    this.sessionCandleVolume = volume !== null && Number.isFinite(volume) && volume > 0 ? volume : null;
  }

  public setInstrument(
    symbol: string,
    exchange: ExchangeId = 'binance',
    timeframe: CandleTimeframe = '1m',
    priceTick: number = 0.01
  ): void {
    const nextCanonical = normalizeBigTradeInstrumentKey(symbol);
    const changed = this.canonicalSymbol !== nextCanonical || this.exchange !== exchange;
    this.symbol = symbol;
    this.canonicalSymbol = nextCanonical;
    this.exchange = exchange;
    this.timeframe = timeframe;
    this.priceTick = priceTick > 0 ? priceTick : 0.01;
    if (changed) {
      this.sessionCandleVolume = null;
    }
    this.notify();
  }

  /**
   * Timeframe switches NEVER alter stored trade timestamps, quantities, or execution IDs.
   */
  public setTimeframe(timeframe: CandleTimeframe): void {
    if (this.timeframe !== timeframe) {
      this.timeframe = timeframe;
      this.notify();
    }
  }

  public getTimeframe(): CandleTimeframe {
    return this.timeframe;
  }

  public getActiveSettings(): BigTradeInstrumentSettings {
    return resolveInstrumentBigTradeSettings(this.globalSettings, this.canonicalSymbol);
  }

  public updateSettings(settings: BigTradesSettings): void {
    this.globalSettings = {
      ...DEFAULT_BIG_TRADES_SETTINGS,
      ...settings,
      perInstrument: { ...(settings.perInstrument || {}) },
    };
    const cap = this.getCapabilityInfo();
    const active = this.getActiveSettings();
    if (active.filterMode === 'auto') {
      this.autoThresholdEngine.forceRecalculate(this.canonicalSymbol, cap.providerLabel, cap.fallbackMinVolume);
    }
    this.notify();
  }

  public subscribe(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  public subscribeAlerts(cb: (alert: BigTradeAlertEvent) => void): () => void {
    this.alertListeners.add(cb);
    return () => this.alertListeners.delete(cb);
  }

  private notify(): void {
    this.listeners.forEach((cb) => cb());
  }

  private getStoreKey(symbol: string = this.canonicalSymbol, exchange: string = this.exchange): string {
    return `${String(exchange || 'binance').toLowerCase()}::${normalizeBigTradeInstrumentKey(symbol)}`;
  }

  private getOrCreateStore(key: string): InstrumentStore {
    let store = this.stores.get(key);
    if (!store) {
      const todayKey = new Date().toISOString().slice(0, 10);
      store = {
        rawTrades: [],
        seenKeys: new Set(),
        keyOrder: [],
        cumulativeEvents: [],
        separateEvents: [],
        mboEvents: [],
        hasHistoricalTrades: false,
        hasLiveTrades: false,
        hasMboEvents: false,
        hasEstimatedAggressor: false,
        providersSeen: new Set(),
        earliestTs: Infinity,
        latestTs: 0,
        sessionVolume: 0,
        sessionDayKey: todayKey,
      };
      this.stores.set(key, store);
    }
    return store;
  }

  public getCapabilityInfo(): DataSourceCapabilityInfo {
    const store = this.stores.get(this.getStoreKey());
    return resolveDataSourceCapability(this.symbol, this.exchange, {
      hasLiveTrades: store?.hasLiveTrades,
      hasHistoricalTrades: store?.hasHistoricalTrades,
      hasMboEvents: store?.hasMboEvents,
      hasEstimatedAggressor: store?.hasEstimatedAggressor,
      isMultiVenue: (store?.providersSeen.size || 0) > 1,
    });
  }

  public getThresholdDiagnostics(): ThresholdDiagnostics {
    const cap = this.getCapabilityInfo();
    const active = this.getActiveSettings();
    return this.autoThresholdEngine.getDiagnostics(
      this.canonicalSymbol,
      cap.providerLabel,
      active.filterMode,
      active.calculationMode,
      active.intensity,
      cap.unitLabel,
      cap.fallbackMinVolume,
      active.manualMinVolume
    );
  }

  public clear(symbol?: string, exchange?: ExchangeId): void {
    if (symbol) {
      const k = this.getStoreKey(symbol, exchange || this.exchange);
      this.stores.delete(k);
    } else {
      this.stores.clear();
      this.autoThresholdEngine.clearAll();
      this.sessionCandleVolume = null;
    }
    this.notify();
  }

  /**
   * Classify aggressor side strictly without using candle color or fabrication.
   */
  private classifyAggressor(trade: MarketTrade): {
    side: TradeSide;
    method: AggressorClassificationMethod;
    dataQuality: NonNullable<MarketTrade['dataQuality']>;
    nearbyBid: number | null;
    nearbyAsk: number | null;
  } {
    let nearbyBid: number | null =
      typeof trade.bidAtTrade === 'number' && Number.isFinite(trade.bidAtTrade) && trade.bidAtTrade > 0
        ? trade.bidAtTrade
        : null;
    let nearbyAsk: number | null =
      typeof trade.askAtTrade === 'number' && Number.isFinite(trade.askAtTrade) && trade.askAtTrade > 0
        ? trade.askAtTrade
        : null;

    if (!trade.isHistorical && this.orderBook && nearbyBid === null && nearbyAsk === null) {
      const obSym = (this.orderBook as any)?.getSymbol ? (this.orderBook as any).getSymbol() : '';
      const matchesOb =
        !obSym || normalizeBigTradeInstrumentKey(obSym) === this.canonicalSymbol;
      if (matchesOb) {
        const b = this.orderBook.getBestBid();
        const a = this.orderBook.getBestAsk();
        if (b > 0) nearbyBid = b;
        if (a > 0) nearbyAsk = a;
      }
    }

    // 1. Exchange-reported maker/aggressor flag
    if (
      trade.aggressorMethod === 'exchange_flag' ||
      (trade.isBuyerMaker !== undefined && trade.aggressorMethod !== 'unavailable' && (trade.side === 'buy' || trade.side === 'sell'))
    ) {
      const side: TradeSide =
        trade.isBuyerMaker !== undefined
          ? (trade.isBuyerMaker ? 'sell' : 'buy')
          : trade.side;
      return {
        side,
        method: 'EXCHANGE_REPORTED',
        dataQuality: trade.isMbo
          ? 'mbo_order_level'
          : trade.dataQuality || 'verified_exchange_trade',
        nearbyBid,
        nearbyAsk,
      };
    }

    // 2. Quote comparison rule (explicitly labeled ESTIMATED) when side unknown and quote available
    if ((trade.side === 'unknown' || !trade.side) && nearbyBid !== null && nearbyAsk !== null && nearbyAsk >= nearbyBid) {
      const mid = (nearbyBid + nearbyAsk) / 2;
      if (trade.price >= nearbyAsk - this.priceTick * 0.1 || trade.price > mid) {
        return {
          side: 'buy',
          method: 'ESTIMATED_QUOTE_RULE',
          dataQuality: 'estimated_aggressor',
          nearbyBid,
          nearbyAsk,
        };
      }
      if (trade.price <= nearbyBid + this.priceTick * 0.1 || trade.price < mid) {
        return {
          side: 'sell',
          method: 'ESTIMATED_QUOTE_RULE',
          dataQuality: 'estimated_aggressor',
          nearbyBid,
          nearbyAsk,
        };
      }
    }

    // 3. Explicit 'buy' / 'sell' provided without isBuyerMaker flag & without quote rule override
    if (trade.side === 'buy' || trade.side === 'sell') {
      if (trade.aggressorMethod === 'quote_rule' || trade.aggressorMethod === 'tick_rule') {
        return {
          side: trade.side,
          method: 'ESTIMATED_QUOTE_RULE',
          dataQuality: 'estimated_aggressor',
          nearbyBid,
          nearbyAsk,
        };
      }
      return {
        side: trade.side,
        method: 'EXCHANGE_REPORTED',
        dataQuality: trade.isMbo ? 'mbo_order_level' : (trade.dataQuality || 'verified_exchange_trade'),
        nearbyBid,
        nearbyAsk,
      };
    }

    // 4. Honest Unknown
    return {
      side: 'unknown',
      method: 'UNKNOWN',
      dataQuality: trade.dataQuality || 'estimated_aggressor',
      nearbyBid,
      nearbyAsk,
    };
  }

  /**
   * Ingest a single live or recorded execution trade.
   */
  public addTrade(trade: MarketTrade, options?: { silent?: boolean }): BigTradeEvent | null {
    if (!trade || !Number.isFinite(trade.price) || trade.price <= 0 || !Number.isFinite(trade.quantity) || trade.quantity <= 0) {
      return null;
    }

    // Phase 9 Honesty: reject synthetic quote ticks and unavailable fallback data
    if (!isAcceptedTradeQuality(trade.dataQuality)) {
      return null;
    }

    // Determine target instrument key and prevent cross-instrument / cross-provider leakage
    const tradeSymKey = trade.symbol ? normalizeBigTradeInstrumentKey(trade.symbol) : this.canonicalSymbol;
    if (tradeSymKey !== this.canonicalSymbol) {
      return null;
    }

    const tradeEx = String(trade.exchange || this.exchange).toLowerCase();
    if (trade.exchange && tradeEx !== String(this.exchange).toLowerCase()) {
      // Strict provider separation: do not mix data from different exchanges into active profile
      return null;
    }

    // Phase 9 strict guard for quote-only OTC markets (OANDA XAUUSD, NAS100 CFD) unless verified tape explicitly injected
    const preCap = resolveDataSourceCapability(this.symbol, this.exchange, {
      hasLiveTrades: true,
      hasMboEvents: Boolean(trade.isMbo),
    });
    if (!preCap.supportsBigTrades) {
      return null;
    }

    const storeKey = this.getStoreKey(this.canonicalSymbol, this.exchange);
    const store = this.getOrCreateStore(storeKey);

    const execId = String(
      trade.executionId ||
      trade.id ||
      `${tradeEx}_${tradeSymKey}_${trade.timestamp}_${trade.price}_${trade.quantity}`
    );
    const dedupKey = trade.sequenceId !== undefined
      ? `${tradeEx}::${tradeSymKey}::seq::${trade.sequenceId}::${execId}`
      : `${tradeEx}::${tradeSymKey}::${execId}`;

    if (store.seenKeys.has(dedupKey)) {
      return null;
    }

    store.seenKeys.add(dedupKey);
    store.keyOrder.push(dedupKey);
    if (store.keyOrder.length > MAX_RAW_TRADES_PER_INSTRUMENT * 1.2) {
      const oldest = store.keyOrder.shift();
      if (oldest) store.seenKeys.delete(oldest);
    }

    const classified = this.classifyAggressor(trade);
    const entry: ClassifiedRawTrade = {
      trade: { ...trade, symbol: this.canonicalSymbol, exchange: this.exchange },
      executionId: execId,
      classifiedSide: classified.side,
      aggressorMethod: classified.method,
      dataQuality: classified.dataQuality,
      nearbyBid: classified.nearbyBid,
      nearbyAsk: classified.nearbyAsk,
    };

    store.rawTrades.push(entry);
    if (store.rawTrades.length > MAX_RAW_TRADES_PER_INSTRUMENT) {
      store.rawTrades.shift();
    }

    if (trade.isHistorical) store.hasHistoricalTrades = true;
    else store.hasLiveTrades = true;
    if (trade.isMbo) store.hasMboEvents = true;
    if (classified.method === 'ESTIMATED_QUOTE_RULE' || classified.side === 'unknown') {
      store.hasEstimatedAggressor = true;
    }
    if (trade.providerName) store.providersSeen.add(trade.providerName);
    else store.providersSeen.add(preCap.providerLabel);

    store.earliestTs = Math.min(store.earliestTs, trade.timestamp);
    store.latestTs = Math.max(store.latestTs, trade.timestamp);

    const tradeDayKey = new Date(trade.timestamp).toISOString().slice(0, 10);
    if (tradeDayKey !== store.sessionDayKey) {
      store.sessionDayKey = tradeDayKey;
      store.sessionVolume = trade.quantity;
    } else {
      store.sessionVolume += trade.quantity;
    }

    const cap = this.getCapabilityInfo();
    this.autoThresholdEngine.recordIndividualExecution(
      this.canonicalSymbol,
      cap.providerLabel,
      trade.quantity,
      trade.price,
      trade.timestamp,
      cap.fallbackMinVolume
    );

    const activeSettings = this.getActiveSettings();
    const activeThreshold = this.getEffectiveMinThreshold(activeSettings);

    // 1. Separate event
    const sepEvent = this.buildSeparateEvent(entry, cap, store, activeThreshold);
    store.separateEvents.push(sepEvent);
    if (store.separateEvents.length > MAX_RAW_TRADES_PER_INSTRUMENT) {
      store.separateEvents.shift();
    }

    // 2. Cumulative event (merge consecutive compatible executions cleanly)
    const cumEvent = this.appendToCumulativeEvents(store, entry, cap, activeSettings, activeThreshold);

    // 3. MBO event (strictly ONLY when genuine MBO metadata is supplied)
    let mboEvent: BigTradeEvent | null = null;
    if (trade.isMbo) {
      mboEvent = this.buildMboEvent(entry, cap, store, activeThreshold);
      store.mboEvents.push(mboEvent);
      if (store.mboEvents.length > MAX_RAW_TRADES_PER_INSTRUMENT) {
        store.mboEvents.shift();
      }
    }

    const primaryEvent =
      activeSettings.calculationMode === 'separate'
        ? sepEvent
        : activeSettings.calculationMode === 'mbo' && mboEvent
          ? mboEvent
          : cumEvent;

    // Evaluate alerts ONLY for live events passing threshold
    if (!trade.isHistorical && activeSettings.alertsEnabled && this.eventPassesFilter(primaryEvent, activeSettings)) {
      this.maybeTriggerAlert(primaryEvent, activeSettings);
    }

    if (!options?.silent) {
      this.notify();
    }
    return primaryEvent;
  }

  /**
   * Batch ingest historical trades sorted chronologically without duplicating live events.
   */
  public ingestHistoricalTrades(trades: MarketTrade[]): number {
    if (!Array.isArray(trades) || trades.length === 0) return 0;
    const sorted = trades.slice().sort((a, b) => a.timestamp - b.timestamp);
    let accepted = 0;
    for (const t of sorted) {
      const flagged = { ...t, isHistorical: t.isHistorical ?? true };
      const res = this.addTrade(flagged, { silent: true });
      if (res) accepted++;
    }
    if (accepted > 0) {
      const cap = this.getCapabilityInfo();
      this.autoThresholdEngine.forceRecalculate(this.canonicalSymbol, cap.providerLabel, cap.fallbackMinVolume);
      this.notify();
    }
    return accepted;
  }

  private getSessionVolPct(store: InstrumentStore, qty: number): number | null {
    const denom = this.sessionCandleVolume && this.sessionCandleVolume > 0
      ? this.sessionCandleVolume
      : store.sessionVolume > 0
        ? store.sessionVolume
        : 0;
    if (denom <= 0) return null;
    return Math.round((qty / denom) * 1_000_000) / 10_000;
  }

  private buildSeparateEvent(
    entry: ClassifiedRawTrade,
    cap: DataSourceCapabilityInfo,
    store: InstrumentStore,
    thresholdUsed: number
  ): BigTradeEvent {
    const { trade, executionId, classifiedSide, aggressorMethod, dataQuality, nearbyBid, nearbyAsk } = entry;
    const avg = this.autoThresholdEngine.getAverageExecutionSize(this.canonicalSymbol, cap.providerLabel, 'separate');
    return {
      id: `sep_${executionId}`,
      executionIds: [executionId],
      sequenceIds: trade.sequenceId !== undefined ? [trade.sequenceId] : [],
      instrument: this.canonicalSymbol,
      rawSymbol: trade.symbol || this.symbol,
      provider: trade.providerName || cap.providerLabel,
      exchange: String(trade.exchange || this.exchange),
      timestamp: trade.timestamp,
      endTimestamp: trade.timestamp,
      price: trade.price,
      quantity: trade.quantity,
      buyQty: classifiedSide === 'buy' ? trade.quantity : 0,
      sellQty: classifiedSide === 'sell' ? trade.quantity : 0,
      unknownQty: classifiedSide === 'unknown' ? trade.quantity : 0,
      notional: trade.notional || trade.price * trade.quantity * cap.contractMultiplier,
      side: classifiedSide,
      aggressorMethod,
      mode: 'Individual',
      executionCount: 1,
      markerShape: 'filled_circle',
      tradeCondition: trade.tradeCondition,
      thresholdUsed,
      relativeSizeVsAvg: avg && avg > 0 ? Math.round((trade.quantity / avg) * 100) / 100 : null,
      sessionVolumePct: this.getSessionVolPct(store, trade.quantity),
      nearbyBid,
      nearbyAsk,
      dataSource: trade.providerName || cap.providerLabel,
      dataQuality,
      isHistorical: Boolean(trade.isHistorical),
    };
  }

  private appendToCumulativeEvents(
    store: InstrumentStore,
    entry: ClassifiedRawTrade,
    cap: DataSourceCapabilityInfo,
    settings: BigTradeInstrumentSettings,
    thresholdUsed: number
  ): BigTradeEvent {
    const { trade, executionId, classifiedSide, aggressorMethod, dataQuality, nearbyBid, nearbyAsk } = entry;
    const priceTol = Math.max(1e-9, settings.cumulativePriceToleranceTicks * this.priceTick);
    const windowMs = Math.max(50, settings.cumulativeWindowMs);

    const last = store.cumulativeEvents[store.cumulativeEvents.length - 1];
    const canAggregate =
      last &&
      last.side === classifiedSide &&
      Math.abs(trade.price - last.price) <= priceTol + 1e-8 &&
      trade.timestamp >= last.endTimestamp &&
      trade.timestamp - last.timestamp <= windowMs;

    if (canAggregate && last) {
      const prevQty = last.quantity;
      const newQty = prevQty + trade.quantity;
      const vwapPrice = (last.price * prevQty + trade.price * trade.quantity) / newQty;

      last.price = vwapPrice;
      last.quantity = newQty;
      if (classifiedSide === 'buy') last.buyQty += trade.quantity;
      else if (classifiedSide === 'sell') last.sellQty += trade.quantity;
      else last.unknownQty += trade.quantity;
      last.notional += trade.notional || trade.price * trade.quantity * cap.contractMultiplier;
      last.endTimestamp = Math.max(last.endTimestamp, trade.timestamp);
      last.executionCount += 1;
      last.executionIds.push(executionId);
      if (trade.sequenceId !== undefined) last.sequenceIds.push(trade.sequenceId);
      last.markerShape = 'circle';
      last.thresholdUsed = thresholdUsed;
      last.sessionVolumePct = this.getSessionVolPct(store, newQty);
      if (last.aggressorMethod === 'EXCHANGE_REPORTED' && aggressorMethod !== 'EXCHANGE_REPORTED') {
        last.aggressorMethod = aggressorMethod;
      }
      if (nearbyBid !== null) last.nearbyBid = nearbyBid;
      if (nearbyAsk !== null) last.nearbyAsk = nearbyAsk;

      this.autoThresholdEngine.recordCumulativeCluster(
        this.canonicalSymbol,
        cap.providerLabel,
        newQty,
        cap.fallbackMinVolume
      );
      const avg = this.autoThresholdEngine.getAverageExecutionSize(this.canonicalSymbol, cap.providerLabel, 'cumulative');
      last.relativeSizeVsAvg = avg && avg > 0 ? Math.round((newQty / avg) * 100) / 100 : null;
      return last;
    }

    this.autoThresholdEngine.recordCumulativeCluster(
      this.canonicalSymbol,
      cap.providerLabel,
      trade.quantity,
      cap.fallbackMinVolume
    );
    const avg = this.autoThresholdEngine.getAverageExecutionSize(this.canonicalSymbol, cap.providerLabel, 'cumulative');
    const created: BigTradeEvent = {
      id: `cum_${executionId}`,
      executionIds: [executionId],
      sequenceIds: trade.sequenceId !== undefined ? [trade.sequenceId] : [],
      instrument: this.canonicalSymbol,
      rawSymbol: trade.symbol || this.symbol,
      provider: trade.providerName || cap.providerLabel,
      exchange: String(trade.exchange || this.exchange),
      timestamp: trade.timestamp,
      endTimestamp: trade.timestamp,
      price: trade.price,
      quantity: trade.quantity,
      buyQty: classifiedSide === 'buy' ? trade.quantity : 0,
      sellQty: classifiedSide === 'sell' ? trade.quantity : 0,
      unknownQty: classifiedSide === 'unknown' ? trade.quantity : 0,
      notional: trade.notional || trade.price * trade.quantity * cap.contractMultiplier,
      side: classifiedSide,
      aggressorMethod,
      mode: 'Cumulative',
      executionCount: 1,
      markerShape: 'filled_circle',
      tradeCondition: trade.tradeCondition,
      thresholdUsed,
      relativeSizeVsAvg: avg && avg > 0 ? Math.round((trade.quantity / avg) * 100) / 100 : null,
      sessionVolumePct: this.getSessionVolPct(store, trade.quantity),
      nearbyBid,
      nearbyAsk,
      dataSource: trade.providerName || cap.providerLabel,
      dataQuality,
      isHistorical: Boolean(trade.isHistorical),
    };
    store.cumulativeEvents.push(created);
    if (store.cumulativeEvents.length > MAX_RAW_TRADES_PER_INSTRUMENT) {
      store.cumulativeEvents.shift();
    }
    return created;
  }

  private buildMboEvent(
    entry: ClassifiedRawTrade,
    cap: DataSourceCapabilityInfo,
    store: InstrumentStore,
    thresholdUsed: number
  ): BigTradeEvent {
    const { trade, executionId, classifiedSide, aggressorMethod, nearbyBid, nearbyAsk } = entry;
    let markerShape: BigTradeMarkerShape = 'filled_circle';
    let mboOrderType: BigTradeEvent['mboOrderType'] = 'aggregated_executions';

    if (trade.mboAction === 'resting') {
      markerShape = 'square';
      mboOrderType = 'large_passive';
    } else if (trade.mboAction === 'aggressive' || trade.mboAction === 'iceberg_child') {
      markerShape = 'diamond';
      mboOrderType = 'large_aggressive';
    }

    const avg = this.autoThresholdEngine.getAverageExecutionSize(this.canonicalSymbol, cap.providerLabel, 'mbo');
    return {
      id: `mbo_${executionId}`,
      executionIds: [executionId],
      sequenceIds: trade.sequenceId !== undefined ? [trade.sequenceId] : [],
      instrument: this.canonicalSymbol,
      rawSymbol: trade.symbol || this.symbol,
      provider: trade.providerName || cap.providerLabel,
      exchange: String(trade.exchange || this.exchange),
      timestamp: trade.timestamp,
      endTimestamp: trade.timestamp,
      price: trade.price,
      quantity: trade.quantity,
      buyQty: classifiedSide === 'buy' ? trade.quantity : 0,
      sellQty: classifiedSide === 'sell' ? trade.quantity : 0,
      unknownQty: classifiedSide === 'unknown' ? trade.quantity : 0,
      notional: trade.notional || trade.price * trade.quantity * cap.contractMultiplier,
      side: classifiedSide,
      aggressorMethod,
      mode: 'MBO',
      executionCount: 1,
      markerShape,
      mboOrderType,
      mboOrderId: trade.mboOrderId,
      tradeCondition: trade.tradeCondition,
      thresholdUsed,
      relativeSizeVsAvg: avg && avg > 0 ? Math.round((trade.quantity / avg) * 100) / 100 : null,
      sessionVolumePct: this.getSessionVolPct(store, trade.quantity),
      nearbyBid,
      nearbyAsk,
      dataSource: trade.providerName || cap.providerLabel,
      dataQuality: 'mbo_order_level',
      isHistorical: Boolean(trade.isHistorical),
    };
  }

  public getEffectiveMinThreshold(
    settings: BigTradeInstrumentSettings = this.getActiveSettings(),
    event?: BigTradeEvent
  ): number {
    if (settings.filterMode === 'manual') {
      if (event) {
        if (settings.manualSeparateBuySell) {
          if (event.side === 'buy') return Math.max(0, settings.manualMinBuyVolume);
          if (event.side === 'sell') return Math.max(0, settings.manualMinSellVolume);
        }
        if (settings.manualSeparateIndividualCumulative) {
          return event.mode === 'Individual'
            ? Math.max(0, settings.manualMinIndividualVolume)
            : Math.max(0, settings.manualMinCumulativeVolume);
        }
      }
      return Math.max(0, settings.manualMinVolume);
    }

    const cap = this.getCapabilityInfo();
    return this.autoThresholdEngine.getThreshold(
      this.canonicalSymbol,
      cap.providerLabel,
      settings.calculationMode,
      settings.intensity,
      cap.fallbackMinVolume
    );
  }

  private passesSessionFilter(timestamp: number, filter: BigTradeSessionFilter): boolean {
    if (filter === 'all') return true;
    const d = new Date(timestamp);
    const utcMinutes = d.getUTCHours() * 60 + d.getUTCMinutes();
    switch (filter) {
      case 'asia':
        return utcMinutes >= 0 && utcMinutes < 540; // 00:00 - 09:00 UTC
      case 'london':
        return utcMinutes >= 420 && utcMinutes < 960; // 07:00 - 16:00 UTC
      case 'ny':
        return utcMinutes >= 780 && utcMinutes < 1260; // 13:00 - 21:00 UTC
      case 'rth':
        return utcMinutes >= 870 && utcMinutes < 1260; // 14:30 - 21:00 UTC (US Cash)
      default:
        return true;
    }
  }

  public eventPassesFilter(
    event: BigTradeEvent,
    settings: BigTradeInstrumentSettings = this.getActiveSettings()
  ): boolean {
    if (event.side === 'buy' && !settings.showBuyTrades) return false;
    if (event.side === 'sell' && !settings.showSellTrades) return false;
    if (event.side === 'unknown' && !settings.showUnknownTrades) return false;

    if (!this.passesSessionFilter(event.timestamp, settings.sessionFilter)) return false;

    const minVol = this.getEffectiveMinThreshold(settings, event);
    if (event.quantity < minVol) return false;

    if (settings.filterMode === 'manual' && settings.manualMaxVolume > 0) {
      if (event.quantity > settings.manualMaxVolume) return false;
    }
    return true;
  }

  /**
   * Returns timeframe-independent qualifying events visible within [fromTimeMs, toTimeMs].
   */
  public getVisibleEvents(
    fromTimeMs: number,
    toTimeMs: number,
    settingsOverride?: BigTradeInstrumentSettings,
    zoomOptions?: { pixelsPerBar?: number; candleIntervalMs?: number }
  ): BigTradeEvent[] {
    const settings = settingsOverride || this.getActiveSettings();
    if (!settings.enabled) return [];

    const cap = this.getCapabilityInfo();
    if (!cap.supportsBigTrades) return [];

    const store = this.stores.get(this.getStoreKey());
    if (!store) return [];

    const sourceList =
      settings.calculationMode === 'separate'
        ? store.separateEvents
        : settings.calculationMode === 'mbo'
          ? (store.hasMboEvents ? store.mboEvents : store.cumulativeEvents)
          : store.cumulativeEvents;

    const anchorTs = store.latestTs > 0 ? store.latestTs : Date.now();
    const daysCutoff =
      settings.historicalDays > 0
        ? Math.max(0, anchorTs - settings.historicalDays * 86_400_000)
        : 0;

    const effectiveMin = this.getEffectiveMinThreshold(settings);
    const filtered: BigTradeEvent[] = [];
    for (let i = 0; i < sourceList.length; i++) {
      const ev = sourceList[i];
      if (ev.timestamp < fromTimeMs || ev.timestamp > toTimeMs) continue;
      if (daysCutoff > 0 && ev.timestamp < daysCutoff) continue;
      if (!this.eventPassesFilter(ev, settings)) continue;
      filtered.push(
        ev.thresholdUsed === effectiveMin ? ev : { ...ev, thresholdUsed: effectiveMin }
      );
    }

    // Optional visual grouping ONLY when zoomed far out (underlying store stays 100% intact!)
    if (
      settings.aggregateOnZoomOut &&
      zoomOptions?.pixelsPerBar !== undefined &&
      zoomOptions.pixelsPerBar < 4 &&
      zoomOptions.candleIntervalMs &&
      filtered.length > 150
    ) {
      const grouped = new Map<string, BigTradeEvent>();
      const groupSpanMs = zoomOptions.candleIntervalMs * 2;
      for (const ev of filtered) {
        const tBucket = Math.floor(ev.timestamp / groupSpanMs) * groupSpanMs;
        const k = `${tBucket}_${ev.side}`;
        const existing = grouped.get(k);
        if (!existing) {
          grouped.set(k, { ...ev, executionIds: [...ev.executionIds] });
        } else {
          const totalQ = existing.quantity + ev.quantity;
          existing.price = (existing.price * existing.quantity + ev.price * ev.quantity) / totalQ;
          existing.quantity = totalQ;
          existing.buyQty += ev.buyQty;
          existing.sellQty += ev.sellQty;
          existing.unknownQty += ev.unknownQty;
          existing.notional += ev.notional;
          existing.executionCount += ev.executionCount;
          existing.endTimestamp = Math.max(existing.endTimestamp, ev.endTimestamp);
          existing.markerShape = 'circle';
          existing.executionIds.push(...ev.executionIds);
        }
      }
      return Array.from(grouped.values()).sort((a, b) => a.timestamp - b.timestamp);
    }

    return filtered;
  }

  /**
   * Returns all qualifying events for active instrument across loaded range.
   */
  public getQualifyingEvents(settingsOverride?: BigTradeInstrumentSettings): BigTradeEvent[] {
    const settings = settingsOverride || this.getActiveSettings();
    const prevEnabled = settings.enabled;
    return this.getVisibleEvents(0, Number.MAX_SAFE_INTEGER, { ...settings, enabled: true, aggregateOnZoomOut: false });
    void prevEnabled;
  }

  /**
   * Phase 4.9: Horizontal Execution Price Zones derived from qualifying Big Trades.
   */
  public getHorizontalZones(
    visibleEvents: BigTradeEvent[],
    settings: BigTradeInstrumentSettings = this.getActiveSettings()
  ): BigTradeZone[] {
    if (!settings.zonesEnabled || visibleEvents.length === 0) return [];

    let biggestId = '';
    let maxQty = -1;
    for (const ev of visibleEvents) {
      if (ev.quantity > maxQty) {
        maxQty = ev.quantity;
        biggestId = ev.id;
      }
    }

    const chosen = settings.zonesBiggestOnly
      ? visibleEvents.filter((e) => e.id === biggestId)
      : visibleEvents.slice(-25);

    const bandHalf = Math.max(this.priceTick * 1.5, visibleEvents[0].price * 0.00025);
    return chosen.map((ev) => ({
      id: `zone_${ev.id}`,
      eventId: ev.id,
      instrument: ev.instrument,
      price: ev.price,
      highPrice: ev.price + bandHalf,
      lowPrice: ev.price - bandHalf,
      timestamp: ev.timestamp,
      side: ev.side,
      quantity: ev.quantity,
      notional: ev.notional,
      extensionBars: Math.max(2, settings.zonesExtensionBars),
      isBiggest: ev.id === biggestId,
    }));
  }

  /**
   * Phase 6: Bookmap-Style Zoom-Aware Volume Dots
   * Uses independent min individual trade filter & aggregate dot threshold.
   */
  public getVolumeDotBuckets(
    fromTimeMs: number,
    toTimeMs: number,
    timeBucketMs: number,
    priceBucketSize: number,
    settings: BigTradeInstrumentSettings = this.getActiveSettings()
  ): VolumeDotBucket[] {
    if (!settings.volumeDotsEnabled) return [];
    const cap = this.getCapabilityInfo();
    if (!cap.supportsBigTrades) return [];
    const store = this.stores.get(this.getStoreKey());
    if (!store || store.rawTrades.length === 0) return [];

    const safeTimeStep = Math.max(500, timeBucketMs);
    const safePriceStep = Math.max(this.priceTick, priceBucketSize);
    const minInd = Math.max(0, settings.volumeDotsMinIndividualTradeSize);
    const minAgg = Math.max(0, settings.volumeDotsMinAggregateVolume);

    const buckets = new Map<string, VolumeDotBucket>();
    for (let i = 0; i < store.rawTrades.length; i++) {
      const entry = store.rawTrades[i];
      const { trade, classifiedSide } = entry;
      if (trade.timestamp < fromTimeMs || trade.timestamp > toTimeMs) continue;
      if (trade.quantity < minInd) continue;
      if (!this.passesSessionFilter(trade.timestamp, settings.sessionFilter)) continue;

      const tBucket = Math.floor(trade.timestamp / safeTimeStep) * safeTimeStep;
      const pBucket = Math.round(trade.price / safePriceStep) * safePriceStep;
      const key = `${tBucket}_${pBucket.toFixed(6)}`;

      let b = buckets.get(key);
      if (!b) {
        b = {
          id: `vdot_${key}`,
          timestamp: tBucket,
          endTimestamp: tBucket + safeTimeStep,
          price: pBucket,
          buyQty: 0,
          sellQty: 0,
          unknownQty: 0,
          totalQty: 0,
          notional: 0,
          tradeCount: 0,
          dominantSide: 'unknown',
          buyRatio: 0,
          sellRatio: 0,
        };
        buckets.set(key, b);
      }

      if (classifiedSide === 'buy') b.buyQty += trade.quantity;
      else if (classifiedSide === 'sell') b.sellQty += trade.quantity;
      else b.unknownQty += trade.quantity;
      b.totalQty += trade.quantity;
      b.notional += trade.notional || trade.price * trade.quantity * cap.contractMultiplier;
      b.tradeCount += 1;
    }

    const result: VolumeDotBucket[] = [];
    for (const b of buckets.values()) {
      if (b.totalQty < minAgg) continue;
      if (b.buyQty > b.sellQty && b.buyQty >= b.unknownQty) b.dominantSide = 'buy';
      else if (b.sellQty > b.buyQty && b.sellQty >= b.unknownQty) b.dominantSide = 'sell';
      else b.dominantSide = 'unknown';

      const classifiedTotal = b.buyQty + b.sellQty;
      b.buyRatio = classifiedTotal > 0 ? b.buyQty / classifiedTotal : 0.5;
      b.sellRatio = classifiedTotal > 0 ? b.sellQty / classifiedTotal : 0.5;
      result.push(b);
    }

    return result.sort((a, b) => a.timestamp - b.timestamp);
  }

  /**
   * Logarithmic or Square-Root volume-to-radius scaling bounded cleanly.
   */
  public calculateBubbleRadiusPx(
    quantity: number,
    referenceEvents: Array<{ quantity: number }>,
    settings: BigTradeInstrumentSettings = this.getActiveSettings()
  ): number {
    const minPx = Math.max(4, settings.minBubbleSizePx);
    const maxPx = Math.max(minPx + 2, settings.maxBubbleSizePx);
    const minThreshold = Math.max(1e-6, this.getEffectiveMinThreshold(settings));

    let maxObs = minThreshold * 6;
    for (let i = 0; i < referenceEvents.length; i++) {
      if (referenceEvents[i].quantity > maxObs) maxObs = referenceEvents[i].quantity;
    }

    const qClamped = Math.max(minThreshold, quantity);
    let norm = 0;
    if (settings.scalingMode === 'log') {
      const lo = Math.log1p(minThreshold);
      const hi = Math.max(lo + 0.1, Math.log1p(maxObs));
      norm = Math.max(0, Math.min(1, (Math.log1p(qClamped) - lo) / (hi - lo)));
    } else {
      const lo = Math.sqrt(minThreshold);
      const hi = Math.max(lo + 0.05, Math.sqrt(maxObs));
      norm = Math.max(0, Math.min(1, (Math.sqrt(qClamped) - lo) / (hi - lo)));
    }

    const diameter = (minPx + norm * (maxPx - minPx)) * settings.bubbleScale;
    return Math.max(minPx / 2, Math.min(maxPx, Math.round((diameter / 2) * 10) / 10));
  }

  public getLoadedTimeBounds(): { earliestTs: number; latestTs: number; tradeCount: number } {
    const store = this.stores.get(this.getStoreKey());
    if (!store || store.rawTrades.length === 0) {
      return { earliestTs: 0, latestTs: 0, tradeCount: 0 };
    }
    return {
      earliestTs: store.earliestTs,
      latestTs: store.latestTs,
      tradeCount: store.rawTrades.length,
    };
  }

  private maybeTriggerAlert(event: BigTradeEvent, settings: BigTradeInstrumentSettings): void {
    if (event.side === 'buy' && !settings.alertOnLargeBuy) return;
    if (event.side === 'sell' && !settings.alertOnLargeSell) return;
    if (event.side === 'unknown') return;

    const requiredVol = event.thresholdUsed * Math.max(1, settings.alertThresholdMultiplier);
    if (event.quantity < requiredVol) return;

    const sideKey = `${this.canonicalSymbol}_${event.side}`;
    const lastTs = this.lastAlertTimeBySide[sideKey] || 0;
    const now = Date.now();
    if (now - lastTs < settings.alertCooldownMs) return;

    this.lastAlertTimeBySide[sideKey] = now;
    const alert: BigTradeAlertEvent = {
      id: `alert_${event.id}`,
      eventId: event.id,
      instrument: event.instrument,
      side: event.side,
      price: event.price,
      quantity: event.quantity,
      thresholdUsed: event.thresholdUsed,
      timestamp: event.timestamp,
      message: `Large Aggressive ${event.side.toUpperCase()} (${event.quantity.toFixed(2)}) @ ${event.price}`,
    };
    this.alertListeners.forEach((cb) => cb(alert));
  }

  /**
   * Hit-test against rendered screen bubbles/dots (topmost wins).
   */
  public hitTest<T extends { cx: number; cy: number; radius: number }>(
    x: number,
    y: number,
    renderedItems: T[]
  ): T | null {
    for (let i = renderedItems.length - 1; i >= 0; i--) {
      const r = renderedItems[i];
      const dx = x - r.cx;
      const dy = y - r.cy;
      if (dx * dx + dy * dy <= (r.radius + 4) * (r.radius + 4)) {
        return r;
      }
    }
    return null;
  }

  /**
   * Phase 11: Structured Big Trades evidence snapshot for JARVIS AI Engine.
   * Explicitly separates detection, aggressive direction, subsequent price reaction,
   * potential absorption, and retest observation. Never calls big buys blindly bullish.
   */
  public getAIAnalytics(candles: Candle[], currentPrice: number): AIBigTradesAnalytics {
    const cap = this.getCapabilityInfo();
    const diag = this.getThresholdDiagnostics();

    if (!cap.supportsBigTrades) {
      return {
        instrument: cap.canonicalSymbol,
        dataSource: cap.providerLabel,
        availabilityStatus: cap.status,
        dataQuality: 'unavailable',
        calculatedThreshold: diag.calculatedMinimum,
        unitLabel: cap.unitLabel,
        recentSignificantBuys: [],
        recentSignificantSells: [],
        largestExecutions: [],
        cumulativeClusters: [],
        majorPriceLevels: [],
        potentialAbsorptions: [],
        summaryObservations: [
          `Big Trades unavailable on ${cap.canonicalSymbol}: ${cap.reason}`,
        ],
      };
    }

    const qualifying = this.getQualifyingEvents({
      ...this.getActiveSettings(),
      enabled: true,
      aggregateOnZoomOut: false,
    });

    if (qualifying.length === 0) {
      return {
        instrument: cap.canonicalSymbol,
        dataSource: cap.providerLabel,
        availabilityStatus: cap.status,
        dataQuality: 'verified_exchange_trade',
        calculatedThreshold: diag.calculatedMinimum,
        unitLabel: cap.unitLabel,
        recentSignificantBuys: [],
        recentSignificantSells: [],
        largestExecutions: [],
        cumulativeClusters: [],
        majorPriceLevels: [],
        potentialAbsorptions: [],
        summaryObservations: [
          `No executions currently exceed ${diag.calculatedMinimum} ${cap.unitLabel} threshold (${diag.sampleSize} samples observed).`,
        ],
      };
    }

    // Estimate ATR from candles to judge post-trade price follow-through cleanly
    const recentBars = candles.slice(-14);
    let atrSum = 0;
    for (const c of recentBars) atrSum += Math.max(0, c.high - c.low);
    const atr =
      recentBars.length > 0
        ? Math.max(this.priceTick * 3, atrSum / recentBars.length)
        : Math.max(this.priceTick * 5, (currentPrice || qualifying[qualifying.length - 1].price) * 0.001);

    const evaluateReaction = (ev: BigTradeEvent): BigTradeReactionSummary => {
      const postCandles = candles.filter((c) => c.time * 1000 >= ev.timestamp);
      const refEndPrice =
        postCandles.length > 0
          ? postCandles[postCandles.length - 1].close
          : currentPrice > 0
            ? currentPrice
            : ev.price;
      const move = refEndPrice - ev.price;
      const moveRatio = move / atr;
      const isNearLevel = currentPrice > 0 && Math.abs(currentPrice - ev.price) <= atr * 0.35;

      let priceReaction: BigTradeReactionSummary['priceReaction'] = 'PENDING_REACTION';
      let notes = '';

      if (ev.side === 'buy') {
        if (moveRatio >= 0.4) {
          priceReaction = 'PRICE_ADVANCED';
          notes = `Aggressive buy (${ev.quantity.toFixed(2)} ${cap.unitLabel}) detected @ ${ev.price} -> Price advanced +${move.toFixed(2)}.`;
        } else if (moveRatio <= -0.35) {
          priceReaction = 'POTENTIAL_ABSORPTION';
          notes = `Aggressive buy (${ev.quantity.toFixed(2)} ${cap.unitLabel}) @ ${ev.price} failed to lift market (moved ${move.toFixed(2)}) -> Potential overhead absorption.`;
        } else if (isNearLevel && postCandles.length >= 2) {
          priceReaction = 'RETESTING_LEVEL';
          notes = `Significant buy cluster @ ${ev.price} is currently being retested.`;
        } else {
          notes = `Large buy (${ev.quantity.toFixed(2)} ${cap.unitLabel}) @ ${ev.price}; awaiting confirmed follow-through.`;
        }
      } else if (ev.side === 'sell') {
        if (moveRatio <= -0.4) {
          priceReaction = 'PRICE_DECLINED';
          notes = `Aggressive sell (${ev.quantity.toFixed(2)} ${cap.unitLabel}) detected @ ${ev.price} -> Price declined ${move.toFixed(2)}.`;
        } else if (moveRatio >= 0.35) {
          priceReaction = 'POTENTIAL_ABSORPTION';
          notes = `Aggressive sell (${ev.quantity.toFixed(2)} ${cap.unitLabel}) @ ${ev.price} absorbed without breakdown (+${move.toFixed(2)}) -> Potential demand absorption.`;
        } else if (isNearLevel && postCandles.length >= 2) {
          priceReaction = 'RETESTING_LEVEL';
          notes = `Significant sell cluster @ ${ev.price} is currently being retested.`;
        } else {
          notes = `Large sell (${ev.quantity.toFixed(2)} ${cap.unitLabel}) @ ${ev.price}; awaiting confirmed follow-through.`;
        }
      } else {
        notes = `Unclassified large execution (${ev.quantity.toFixed(2)} ${cap.unitLabel}) @ ${ev.price}.`;
      }

      return {
        eventId: ev.id,
        timestamp: ev.timestamp,
        price: ev.price,
        quantity: ev.quantity,
        notional: ev.notional,
        side: ev.side,
        mode: ev.mode,
        aggressorMethod: ev.aggressorMethod,
        priceReaction,
        priceMoveAfterEvent: Math.round(move * 1000) / 1000,
        notes,
      };
    };

    const recentWindow = qualifying.slice(-40);
    const evaluated = recentWindow.map(evaluateReaction);

    const recentSignificantBuys = evaluated.filter((e) => e.side === 'buy').slice(-5);
    const recentSignificantSells = evaluated.filter((e) => e.side === 'sell').slice(-5);
    const largestExecutions = qualifying
      .slice()
      .sort((a, b) => b.quantity - a.quantity)
      .slice(0, 5)
      .map(evaluateReaction);

    const cumulativeClusters = qualifying
      .filter((e) => e.executionCount > 1)
      .slice(-6)
      .map((e) => ({
        timestamp: e.timestamp,
        price: e.price,
        side: e.side,
        totalQty: e.quantity,
        executionCount: e.executionCount,
      }));

    // Compact major price levels
    const levelMap = new Map<string, { price: number; side: TradeSide; totalVolume: number; eventCount: number; lastTimestamp: number; reactions: string[] }>();
    const bucketStep = Math.max(this.priceTick, atr * 0.25);
    for (const r of evaluated) {
      const pBucket = Math.round(r.price / bucketStep) * bucketStep;
      const k = `${pBucket.toFixed(4)}_${r.side}`;
      const existing = levelMap.get(k);
      if (!existing) {
        levelMap.set(k, {
          price: r.price,
          side: r.side,
          totalVolume: r.quantity,
          eventCount: 1,
          lastTimestamp: r.timestamp,
          reactions: [r.priceReaction],
        });
      } else {
        existing.totalVolume += r.quantity;
        existing.eventCount += 1;
        existing.lastTimestamp = Math.max(existing.lastTimestamp, r.timestamp);
        existing.reactions.push(r.priceReaction);
      }
    }

    const majorPriceLevels = Array.from(levelMap.values())
      .sort((a, b) => b.totalVolume - a.totalVolume)
      .slice(0, 6)
      .map((lvl) => ({
        price: lvl.price,
        side: lvl.side,
        totalVolume: Math.round(lvl.totalVolume * 1000) / 1000,
        eventCount: lvl.eventCount,
        lastTimestamp: lvl.lastTimestamp,
        retested: currentPrice > 0 && Math.abs(currentPrice - lvl.price) <= atr * 0.35,
        reaction: lvl.reactions[lvl.reactions.length - 1],
      }));

    const potentialAbsorptions = evaluated
      .filter((e) => e.priceReaction === 'POTENTIAL_ABSORPTION')
      .slice(-4)
      .map((e) => ({
        price: e.price,
        aggressiveSide: e.side,
        volume: e.quantity,
        timestamp: e.timestamp,
        reason: e.notes,
      }));

    const summaryObservations: string[] = [];
    for (const item of largestExecutions.slice(0, 3)) {
      summaryObservations.push(item.notes);
    }

    return {
      instrument: cap.canonicalSymbol,
      dataSource: cap.providerLabel,
      availabilityStatus: cap.status,
      dataQuality: recentWindow[recentWindow.length - 1]?.dataQuality || 'verified_exchange_trade',
      calculatedThreshold: diag.calculatedMinimum,
      unitLabel: cap.unitLabel,
      recentSignificantBuys,
      recentSignificantSells,
      largestExecutions,
      cumulativeClusters,
      majorPriceLevels,
      potentialAbsorptions,
      summaryObservations,
    };
  }
}
