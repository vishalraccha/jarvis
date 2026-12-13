/**
 * JARVIS Institutional Cumulative Volume Delta (CVD) Engine
 * Full Sections 1-17 Compliance:
 * - Priority classification: Exchange Flag -> Bid/Ask Quote Rule -> Tick Rule -> Intrabar Approximation
 * - Exact CVD OHLC construction across all timeframes & 9 anchor/reset modes
 * - Deterministic out-of-order & late-event reconciliation + deduplication
 * - Monotonic Redis state checkpointing & multi-instance recovery (stale snapshot guard)
 * - Non-repainting Price-vs-CVD Divergence detector + BigTrades corroboration
 * - 9 configurable alerts with cooldown & duplicate prevention
 * - Honest OANDA XAUUSD & quote-only rejection
 */

import { Candle, CandleTimeframe, ExchangeId, MarketTrade } from '../../types/market';
import {
  AICvdAnalytics,
  CvdAlertEvent,
  CvdAlertKind,
  CvdAnalyticsSummary,
  CvdCapabilityInfo,
  CvdClassificationMethod,
  CvdDataQualityLabel,
  CvdDivergenceSignal,
  CvdIntervalBar,
  CvdPriceRelationship,
  CvdSettings,
  CvdStateSnapshot,
  DEFAULT_CVD_SETTINGS,
} from '../../types/cvd';
import { OrderBookManager } from '../orderbook/OrderBookManager';
import { BigTradesEngine } from '../bigTrades/BigTradesEngine';
import { TIMEFRAME_SECONDS } from '../../utils/candleUtils';
import { normalizeBigTradeInstrumentKey } from '../bigTrades/DataSourceCapabilities';
import { MarketSchedule } from '../market/MarketSessionService';
import { InstrumentRegistry } from '../market/InstrumentRegistry';
import {
  isAcceptableCvdTradeQuality,
  mapMethodToQualityLabel,
  resolveCvdCapability,
} from './CvdDataHonesty';
import { CvdSessionManager } from './CvdSessionManager';
import { CvdDivergenceDetector } from './CvdDivergenceDetector';

interface NormalizedCvdEvent {
  id: string;
  timestamp: number;
  price: number;
  buyVol: number;
  sellVol: number;
  unknownVol: number;
  method: CvdClassificationMethod;
  sequenceOrder: number;
  isHistorical: boolean;
}

interface InstrumentCvdStore {
  events: NormalizedCvdEvent[];
  seenIds: Set<string>;
  idOrder: string[];
  candles: Candle[];
  intrabarSourceCandles: Candle[];
  bars: CvdIntervalBar[];
  divergenceSignals: CvdDivergenceSignal[];
  swingHighCvd: number | null;
  swingLowCvd: number | null;
  lastTickPrice: number | null;
  lastTickDirection: 'buy' | 'sell' | null;
  lastEventTimestampMs: number;
  sequenceCounter: number;
  hasGenuineExchangeTrades: boolean;
  hasBidAskClassified: boolean;
  hasTickRuleTrades: boolean;
  providersSeen: Set<string>;
  recoveredBaseline: CvdStateSnapshot | null;
  previousSessionCvdClose: number | null;
  sessionHigh: number;
  sessionLow: number;
  emittedAlertKeys: Set<string>;
  lastAlertTimestampByKind: Record<string, number>;
}

const MAX_CVD_EVENTS = 50_000;

export class CvdEngine {
  private symbol: string = 'XAUUSD';
  private canonicalSymbol: string = 'XAUUSD';
  private exchange: ExchangeId = 'binance';
  private timeframe: CandleTimeframe = '1m';
  private priceTick: number = 0.01;
  private marketSchedule: MarketSchedule = '24_7';
  private settings: CvdSettings = { ...DEFAULT_CVD_SETTINGS };

  private orderBook: OrderBookManager | null = null;
  private bigTradesEngine: BigTradesEngine | null = null;
  private stores: Map<string, InstrumentCvdStore> = new Map();
  private divergenceDetector: CvdDivergenceDetector = new CvdDivergenceDetector();
  private listeners: Set<() => void> = new Set();
  private alertListeners: Set<(alert: CvdAlertEvent) => void> = new Set();
  private visibleStartTimestampMs: number | null = null;

  constructor(settings: CvdSettings = DEFAULT_CVD_SETTINGS) {
    this.settings = { ...DEFAULT_CVD_SETTINGS, ...settings };
  }

  public setOrderBook(ob: OrderBookManager | null): void {
    this.orderBook = ob;
  }

  public setBigTradesEngine(bt: BigTradesEngine | null): void {
    this.bigTradesEngine = bt;
  }

  public setVisibleRangeStart(startSecOrMs: number | null): void {
    const ms =
      startSecOrMs && startSecOrMs > 0
        ? startSecOrMs < 1e11
          ? startSecOrMs * 1000
          : startSecOrMs
        : null;
    if (ms !== this.visibleStartTimestampMs) {
      this.visibleStartTimestampMs = ms;
      if (this.settings.resetMode === 'visible_range') {
        this.rebuildActiveStore();
      }
    }
  }

  public setInstrument(
    symbol: string,
    exchange: ExchangeId = 'binance',
    timeframe: CandleTimeframe = '1m'
  ): void {
    const nextCanon = normalizeBigTradeInstrumentKey(symbol);
    const changed = this.canonicalSymbol !== nextCanon || this.exchange !== exchange;
    const tfChanged = this.timeframe !== timeframe;
    this.symbol = symbol;
    this.canonicalSymbol = nextCanon;
    this.exchange = exchange;
    this.timeframe = timeframe;

    const inst = InstrumentRegistry.getInstrument(symbol, exchange);
    this.priceTick = inst?.priceTick || 0.01;
    this.marketSchedule = inst?.marketSchedule || '24_7';

    if (changed || tfChanged) {
      this.divergenceDetector.reset();
      this.rebuildActiveStore();
    }
    this.notify();
  }

  public setTimeframe(timeframe: CandleTimeframe): void {
    if (this.timeframe !== timeframe) {
      this.timeframe = timeframe;
      this.divergenceDetector.reset();
      this.rebuildActiveStore();
      this.notify();
    }
  }

  public updateSettings(patch: Partial<CvdSettings> | CvdSettings): void {
    const prev = this.settings;
    this.settings = { ...this.settings, ...patch };
    const structuralChange =
      prev.resetMode !== this.settings.resetMode ||
      prev.timezone !== this.settings.timezone ||
      prev.sessionStartTime !== this.settings.sessionStartTime ||
      prev.sessionEndTime !== this.settings.sessionEndTime ||
      prev.customAnchorTimestampMs !== this.settings.customAnchorTimestampMs ||
      prev.manualResetTimestampMs !== this.settings.manualResetTimestampMs ||
      prev.minExecutionSize !== this.settings.minExecutionSize ||
      prev.maxExecutionSize !== this.settings.maxExecutionSize ||
      prev.minAggregateVolume !== this.settings.minAggregateVolume ||
      prev.minBuyExecutionSize !== this.settings.minBuyExecutionSize ||
      prev.minSellExecutionSize !== this.settings.minSellExecutionSize ||
      prev.preferredMethod !== this.settings.preferredMethod ||
      prev.unknownHandling !== this.settings.unknownHandling ||
      prev.swingLookback !== this.settings.swingLookback ||
      prev.detectHiddenDivergence !== this.settings.detectHiddenDivergence ||
      prev.requireConfirmation !== this.settings.requireConfirmation;

    if (structuralChange) {
      this.divergenceDetector.reset();
      this.rebuildActiveStore();
    }
    this.notify();
  }

  public getSettings(): CvdSettings {
    return { ...this.settings };
  }

  public triggerManualReset(timestampMs: number = Date.now()): void {
    this.updateSettings({
      resetMode: 'manual',
      manualResetTimestampMs: timestampMs,
    });
  }

  public subscribe(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  public subscribeAlerts(cb: (alert: CvdAlertEvent) => void): () => void {
    this.alertListeners.add(cb);
    return () => this.alertListeners.delete(cb);
  }

  private notify(): void {
    this.listeners.forEach((cb) => cb());
  }

  private getStoreKey(symbol: string = this.canonicalSymbol, exchange: string = this.exchange): string {
    return `${String(exchange || 'binance').toLowerCase()}::${normalizeBigTradeInstrumentKey(symbol)}`;
  }

  private getOrCreateStore(key: string = this.getStoreKey()): InstrumentCvdStore {
    let store = this.stores.get(key);
    if (!store) {
      store = {
        events: [],
        seenIds: new Set(),
        idOrder: [],
        candles: [],
        intrabarSourceCandles: [],
        bars: [],
        divergenceSignals: [],
        swingHighCvd: null,
        swingLowCvd: null,
        lastTickPrice: null,
        lastTickDirection: null,
        lastEventTimestampMs: 0,
        sequenceCounter: 0,
        hasGenuineExchangeTrades: false,
        hasBidAskClassified: false,
        hasTickRuleTrades: false,
        providersSeen: new Set(),
        recoveredBaseline: null,
        previousSessionCvdClose: null,
        sessionHigh: 0,
        sessionLow: 0,
        emittedAlertKeys: new Set(),
        lastAlertTimestampByKind: {},
      };
      this.stores.set(key, store);
    }
    return store;
  }

  public clear(symbol?: string, exchange?: ExchangeId): void {
    this.divergenceDetector.reset();
    if (symbol) {
      this.stores.delete(this.getStoreKey(symbol, exchange || this.exchange));
    } else {
      this.stores.clear();
    }
    this.notify();
  }

  public getCapabilityInfo(): CvdCapabilityInfo {
    const store = this.stores.get(this.getStoreKey());
    const hasVolCandles = Boolean(
      store &&
      (store.intrabarSourceCandles.some((c) => c.volume > 0) ||
        store.candles.some((c) => c.volume > 0))
    );
    const hasCandleTakerBuy = Boolean(
      store?.candles.some(
        (c) =>
          typeof c.buyVolume === 'number' &&
          Number.isFinite(c.buyVolume) &&
          c.volume > 0 &&
          c.buyVolume >= 0 &&
          c.buyVolume <= c.volume
      )
    );
    return resolveCvdCapability(this.symbol, this.exchange, {
      hasGenuineExchangeTrades: Boolean(store?.hasGenuineExchangeTrades || hasCandleTakerBuy),
      hasBidAskClassified: store?.hasBidAskClassified,
      hasTickRuleTrades: store?.hasTickRuleTrades,
      hasValidVolumeCandles: hasVolCandles,
      preferredMethod: this.settings.preferredMethod,
      isMultiVenue: (store?.providersSeen.size || 0) > 1,
    });
  }

  /**
   * Synchronize main chart candlesticks (for Price High/Low comparison & optional Intrabar fallback).
   */
  public syncCandles(candles: Candle[]): void {
    if (!Array.isArray(candles) || candles.length === 0) return;
    const store = this.getOrCreateStore();
    store.candles = candles.slice();
    this.rebuildActiveStore();
    this.notify();
  }

  /**
   * Method 4: Ingest genuine lower-timeframe OHLCV candles for explicitly labeled
   * APPROXIMATED INTRABAR DELTA (only used when execution stream unavailable or selected).
   */
  public ingestIntrabarCandles(candles: Candle[], options?: { silent?: boolean }): void {
    if (!Array.isArray(candles) || candles.length === 0) return;
    const store = this.getOrCreateStore();
    const valid = candles.filter(
      (c) => Number.isFinite(c.time) && c.time > 0 && Number.isFinite(c.volume) && c.volume > 0
    );
    if (valid.length === 0) return;

    store.intrabarSourceCandles = valid.slice().sort((a, b) => a.time - b.time);

    // If instrument has no genuine execution events or user chose intrabar_approximation, project intrabar deltas
    const cap = this.getCapabilityInfo();
    if (
      cap.supportsIntrabarApprox &&
      (this.settings.preferredMethod === 'intrabar_approximation' ||
        (!store.hasGenuineExchangeTrades && !store.hasBidAskClassified && !store.hasTickRuleTrades && this.settings.preferredMethod === 'auto'))
    ) {
      this.rebuildActiveStore();
      if (!options?.silent) this.notify();
    }
  }

  /**
   * Priority 1 -> 2 -> 3 Classification of a trade event.
   */
  private classifyTrade(
    trade: MarketTrade,
    store: InstrumentCvdStore
  ): {
    buyVol: number;
    sellVol: number;
    unknownVol: number;
    method: CvdClassificationMethod;
  } {
    const qty = trade.quantity;
    const pref = this.settings.preferredMethod;

    // Method 1: Exchange-reported aggressor flag
    if (
      (pref === 'auto' || pref === 'exchange_flag') &&
      (trade.aggressorMethod === 'exchange_flag' ||
        (trade.isBuyerMaker !== undefined && trade.aggressorMethod !== 'unavailable'))
    ) {
      const side = trade.isBuyerMaker !== undefined ? (trade.isBuyerMaker ? 'sell' : 'buy') : trade.side;
      if (side === 'buy') {
        store.hasGenuineExchangeTrades = true;
        return { buyVol: qty, sellVol: 0, unknownVol: 0, method: 'exchange_flag' };
      }
      if (side === 'sell') {
        store.hasGenuineExchangeTrades = true;
        return { buyVol: 0, sellVol: qty, unknownVol: 0, method: 'exchange_flag' };
      }
    }

    // Also allow explicit buy/sell if marked verified_exchange_trade
    if (
      (pref === 'auto' || pref === 'exchange_flag') &&
      trade.dataQuality === 'verified_exchange_trade' &&
      (trade.side === 'buy' || trade.side === 'sell')
    ) {
      store.hasGenuineExchangeTrades = true;
      return trade.side === 'buy'
        ? { buyVol: qty, sellVol: 0, unknownVol: 0, method: 'exchange_flag' }
        : { buyVol: 0, sellVol: qty, unknownVol: 0, method: 'exchange_flag' };
    }

    // Method 2: Bid/Ask quote comparison
    let bid = typeof trade.bidAtTrade === 'number' && trade.bidAtTrade > 0 ? trade.bidAtTrade : 0;
    let ask = typeof trade.askAtTrade === 'number' && trade.askAtTrade > 0 ? trade.askAtTrade : 0;
    if (!trade.isHistorical && this.orderBook && (bid <= 0 || ask <= 0)) {
      const obSym = (this.orderBook as any)?.getSymbol ? (this.orderBook as any).getSymbol() : '';
      if (!obSym || normalizeBigTradeInstrumentKey(obSym) === this.canonicalSymbol) {
        bid = this.orderBook.getBestBid();
        ask = this.orderBook.getBestAsk();
      }
    }
    if ((pref === 'auto' || pref === 'bid_ask_quote') && bid > 0 && ask >= bid) {
      if (trade.price >= ask - this.priceTick * 0.1) {
        store.hasBidAskClassified = true;
        store.lastTickPrice = trade.price;
        store.lastTickDirection = 'buy';
        return { buyVol: qty, sellVol: 0, unknownVol: 0, method: 'bid_ask_quote' };
      }
      if (trade.price <= bid + this.priceTick * 0.1) {
        store.hasBidAskClassified = true;
        store.lastTickPrice = trade.price;
        store.lastTickDirection = 'sell';
        return { buyVol: 0, sellVol: qty, unknownVol: 0, method: 'bid_ask_quote' };
      }
    }

    // Method 3: Tick-rule estimation (strictly labeled ESTIMATED TICK RULE)
    if (
      pref === 'auto' ||
      pref === 'tick_rule' ||
      this.settings.unknownHandling === 'tick_rule_fallback'
    ) {
      if (store.lastTickPrice !== null) {
        if (trade.price > store.lastTickPrice) {
          store.lastTickPrice = trade.price;
          store.lastTickDirection = 'buy';
          store.hasTickRuleTrades = true;
          return { buyVol: qty, sellVol: 0, unknownVol: 0, method: 'tick_rule' };
        }
        if (trade.price < store.lastTickPrice) {
          store.lastTickPrice = trade.price;
          store.lastTickDirection = 'sell';
          store.hasTickRuleTrades = true;
          return { buyVol: 0, sellVol: qty, unknownVol: 0, method: 'tick_rule' };
        }
        // Unchanged price: carry forward last classified direction
        if (store.lastTickDirection === 'buy') {
          store.hasTickRuleTrades = true;
          return { buyVol: qty, sellVol: 0, unknownVol: 0, method: 'tick_rule' };
        }
        if (store.lastTickDirection === 'sell') {
          store.hasTickRuleTrades = true;
          return { buyVol: 0, sellVol: qty, unknownVol: 0, method: 'tick_rule' };
        }
      }
      store.lastTickPrice = trade.price;
    }

    return {
      buyVol: 0,
      sellVol: 0,
      unknownVol: qty,
      method: store.hasTickRuleTrades ? 'tick_rule' : 'unavailable',
    };
  }

  /**
   * Section 17 worked-example / recorded interval ingestion:
   * Allows directly recording verified Buy/Sell execution summaries per timestamp.
   */
  public recordClassifiedExecutionSplit(params: {
    id: string;
    timestamp: number;
    price: number;
    buyVolume: number;
    sellVolume: number;
    method?: CvdClassificationMethod;
    isHistorical?: boolean;
  }): void {
    const store = this.getOrCreateStore();
    if (store.seenIds.has(params.id)) return;
    store.seenIds.add(params.id);
    store.idOrder.push(params.id);

    const method = params.method || 'exchange_flag';
    if (method === 'exchange_flag') store.hasGenuineExchangeTrades = true;

    const ev: NormalizedCvdEvent = {
      id: params.id,
      timestamp: params.timestamp,
      price: params.price,
      buyVol: Math.max(0, params.buyVolume),
      sellVol: Math.max(0, params.sellVolume),
      unknownVol: 0,
      method,
      sequenceOrder: ++store.sequenceCounter,
      isHistorical: Boolean(params.isHistorical),
    };

    this.insertEventOrdered(store, ev);
    this.notify();
  }

  /**
   * Process a single live or recorded trade event incrementally & deterministically.
   */
  public addTrade(trade: MarketTrade, options?: { silent?: boolean }): boolean {
    if (
      !trade ||
      !Number.isFinite(trade.price) ||
      trade.price <= 0 ||
      !Number.isFinite(trade.quantity) ||
      trade.quantity <= 0
    ) {
      return false;
    }

    // Strict Section 4 Honesty: never accumulate OANDA/CFD quote ticks or offline fallback mocks
    if (!isAcceptableCvdTradeQuality(trade.dataQuality)) {
      return false;
    }

    const tradeSymKey = trade.symbol ? normalizeBigTradeInstrumentKey(trade.symbol) : this.canonicalSymbol;
    if (tradeSymKey !== this.canonicalSymbol) {
      return false;
    }

    const tradeEx = String(trade.exchange || this.exchange).toLowerCase();
    if (trade.exchange && tradeEx !== String(this.exchange).toLowerCase()) {
      // Strict provider isolation: never silently mix exchanges into a single CVD metric
      return false;
    }

    // Block OANDA/NAS100 quote pseudo-streams
    if (this.canonicalSymbol === 'XAUUSD' || this.canonicalSymbol === 'XAUUSDVANTAGE' || this.canonicalSymbol === 'NAS100') {
      return false;
    }

    const store = this.getOrCreateStore();
    const dedupId = String(
      trade.executionId ||
      trade.id ||
      `${tradeEx}_${tradeSymKey}_${trade.timestamp}_${trade.price}_${trade.quantity}`
    );
    const seqKey = trade.sequenceId !== undefined
      ? `${tradeEx}::${tradeSymKey}::seq::${trade.sequenceId}::${dedupId}`
      : `${tradeEx}::${tradeSymKey}::${dedupId}`;

    if (store.seenIds.has(seqKey)) {
      return false;
    }

    // If reconnecting after a Redis checkpoint recovery, skip already-processed tail IDs cleanly
    if (store.recoveredBaseline?.processedEventIdsTail.includes(dedupId)) {
      store.seenIds.add(seqKey);
      return false;
    }

    store.seenIds.add(seqKey);
    store.idOrder.push(seqKey);
    if (store.idOrder.length > MAX_CVD_EVENTS * 1.2) {
      const oldest = store.idOrder.shift();
      if (oldest) store.seenIds.delete(oldest);
    }

    if (trade.providerName) store.providersSeen.add(trade.providerName);

    const classified = this.classifyTrade(trade, store);
    const ev: NormalizedCvdEvent = {
      id: dedupId,
      timestamp: trade.timestamp,
      price: trade.price,
      buyVol: classified.buyVol,
      sellVol: classified.sellVol,
      unknownVol: classified.unknownVol,
      method: classified.method,
      sequenceOrder: ++store.sequenceCounter,
      isHistorical: Boolean(trade.isHistorical),
    };

    const wasLate = store.events.length > 0 && ev.timestamp < store.events[store.events.length - 1].timestamp;
    this.insertEventOrdered(store, ev);

    if (!ev.isHistorical && !wasLate) {
      this.evaluateLiveAlerts(store);
    }

    if (!options?.silent) {
      this.notify();
    }
    return true;
  }

  public ingestHistoricalTrades(trades: MarketTrade[]): number {
    if (!Array.isArray(trades) || trades.length === 0) return 0;
    const sorted = trades.slice().sort((a, b) => a.timestamp - b.timestamp);
    let added = 0;
    for (const t of sorted) {
      if (this.addTrade({ ...t, isHistorical: true }, { silent: true })) {
        added++;
      }
    }
    if (added > 0) {
      this.rebuildActiveStore();
      this.notify();
    }
    return added;
  }

  private eventPassesVolumeFilters(ev: NormalizedCvdEvent): boolean {
    const qty = ev.buyVol + ev.sellVol + ev.unknownVol;
    if (this.settings.minExecutionSize > 0 && qty < this.settings.minExecutionSize) {
      return false;
    }
    if (this.settings.maxExecutionSize > 0 && qty > this.settings.maxExecutionSize) {
      return false;
    }
    if (this.settings.minBuyExecutionSize > 0 && ev.buyVol > 0 && ev.buyVol < this.settings.minBuyExecutionSize) {
      return false;
    }
    if (this.settings.minSellExecutionSize > 0 && ev.sellVol > 0 && ev.sellVol < this.settings.minSellExecutionSize) {
      return false;
    }
    return true;
  }

  private insertEventOrdered(store: InstrumentCvdStore, ev: NormalizedCvdEvent): void {
    if (store.events.length === 0 || ev.timestamp >= store.events[store.events.length - 1].timestamp) {
      store.events.push(ev);
      if (store.events.length > MAX_CVD_EVENTS) {
        store.events.shift();
      }
      store.lastEventTimestampMs = Math.max(store.lastEventTimestampMs, ev.timestamp);

      // O(1) incremental path when appending in-order
      if (this.eventPassesVolumeFilters(ev)) {
        this.applySingleEventIncremental(store, ev);
      }
      return;
    }

    // Late or out-of-order historical backfill: binary insert + deterministic rebuild
    let lo = 0;
    let hi = store.events.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (store.events[mid].timestamp <= ev.timestamp) lo = mid + 1;
      else hi = mid;
    }
    store.events.splice(lo, 0, ev);
    if (store.events.length > MAX_CVD_EVENTS) {
      store.events.shift();
    }
    store.lastEventTimestampMs = Math.max(store.lastEventTimestampMs, ev.timestamp);
    this.rebuildStore(store);
  }

  private getEffectiveWeights(ev: NormalizedCvdEvent): { buy: number; sell: number; unknown: number } {
    if (ev.unknownVol > 0 && this.settings.unknownHandling === 'split_neutral') {
      const half = ev.unknownVol / 2;
      return { buy: ev.buyVol + half, sell: ev.sellVol + half, unknown: ev.unknownVol };
    }
    if (ev.unknownVol > 0 && this.settings.unknownHandling === 'exclude') {
      return { buy: ev.buyVol, sell: ev.sellVol, unknown: ev.unknownVol };
    }
    return { buy: ev.buyVol, sell: ev.sellVol, unknown: ev.unknownVol };
  }

  private getAnchorKey(timestampMs: number): string {
    return CvdSessionManager.computeAnchorKey(timestampMs, {
      resetMode: this.settings.resetMode,
      timezone: this.settings.timezone,
      sessionStartTime: this.settings.sessionStartTime,
      sessionEndTime: this.settings.sessionEndTime,
      marketSchedule: this.marketSchedule,
      customAnchorTimestampMs: this.settings.customAnchorTimestampMs,
      manualResetTimestampMs: this.settings.manualResetTimestampMs,
      visibleStartTimestampMs: this.visibleStartTimestampMs,
    });
  }

  private applySingleEventIncremental(store: InstrumentCvdStore, ev: NormalizedCvdEvent): void {
    const tfSec = TIMEFRAME_SECONDS[this.timeframe] || 60;
    const barTimeSec = Math.floor(Math.floor(ev.timestamp / 1000) / tfSec) * tfSec;
    const anchorKey = this.getAnchorKey(ev.timestamp);
    const { buy, sell, unknown } = this.getEffectiveWeights(ev);
    const evDelta = buy - sell;
    const evTotal = buy + sell;

    let bar = store.bars[store.bars.length - 1];

    if (!bar || bar.timeSec < barTimeSec) {
      const isReset =
        !bar
          ? false
          : bar.anchorKey !== anchorKey;
      const prevClose = isReset
        ? 0
        : bar
          ? bar.cvdClose
          : store.recoveredBaseline && store.recoveredBaseline.currentAnchorKey === anchorKey
            ? store.recoveredBaseline.runningCvd
            : 0;
      const prevCumBuy = isReset
        ? 0
        : bar
          ? bar.cumBuyVolume
          : store.recoveredBaseline && store.recoveredBaseline.currentAnchorKey === anchorKey
            ? store.recoveredBaseline.runningBuy
            : 0;
      const prevCumSell = isReset
        ? 0
        : bar
          ? bar.cumSellVolume
          : store.recoveredBaseline && store.recoveredBaseline.currentAnchorKey === anchorKey
            ? store.recoveredBaseline.runningSell
            : 0;

      if (isReset && bar) {
        store.previousSessionCvdClose = bar.cvdClose;
        store.sessionHigh = 0;
        store.sessionLow = 0;
      }

      const nextClose = prevClose + evDelta;
      bar = {
        timeSec: barTimeSec,
        buyVolume: buy,
        sellVolume: sell,
        unknownVolume: unknown,
        totalVolume: evTotal,
        delta: evDelta,
        deltaPercent: evTotal > 0 ? Math.round((evDelta / evTotal) * 10000) / 100 : 0,
        eventCount: 1,
        cvdOpen: prevClose,
        cvdHigh: Math.max(prevClose, nextClose),
        cvdLow: Math.min(prevClose, nextClose),
        cvdClose: nextClose,
        cumBuyVolume: prevCumBuy + buy,
        cumSellVolume: prevCumSell + sell,
        priceOpen: ev.price,
        priceHigh: ev.price,
        priceLow: ev.price,
        priceClose: ev.price,
        resetOccurred: isReset,
        anchorKey,
        classificationMethod: ev.method,
        dataQualityLabel: mapMethodToQualityLabel(ev.method),
      };
      store.bars.push(bar);
      store.sessionHigh = Math.max(store.sessionHigh, bar.cvdHigh);
      store.sessionLow = Math.min(store.sessionLow, bar.cvdLow);
    } else {
      bar.buyVolume += buy;
      bar.sellVolume += sell;
      bar.unknownVolume += unknown;
      bar.totalVolume += evTotal;
      bar.delta += evDelta;
      bar.deltaPercent = bar.totalVolume > 0 ? Math.round((bar.delta / bar.totalVolume) * 10000) / 100 : 0;
      bar.eventCount += 1;
      bar.cvdClose += evDelta;
      bar.cvdHigh = Math.max(bar.cvdHigh, bar.cvdClose);
      bar.cvdLow = Math.min(bar.cvdLow, bar.cvdClose);
      bar.cumBuyVolume += buy;
      bar.cumSellVolume += sell;
      bar.priceHigh = Math.max(bar.priceHigh, ev.price);
      bar.priceLow = bar.priceLow > 0 ? Math.min(bar.priceLow, ev.price) : ev.price;
      bar.priceClose = ev.price;
      if (bar.classificationMethod !== ev.method && ev.method !== 'exchange_flag') {
        bar.classificationMethod = ev.method;
        bar.dataQualityLabel = mapMethodToQualityLabel(ev.method);
      }
      store.sessionHigh = Math.max(store.sessionHigh, bar.cvdHigh);
      store.sessionLow = Math.min(store.sessionLow, bar.cvdLow);
    }

    // Incrementally re-check trailing divergences on latest bars
    const divRes = this.divergenceDetector.detectDivergences(store.bars, this.settings);
    this.enrichDivergencesWithBigTrades(divRes.signals);
    store.divergenceSignals = divRes.signals;
    store.swingHighCvd = divRes.latestSwingHighCvd;
    store.swingLowCvd = divRes.latestSwingLowCvd;
  }

  private rebuildActiveStore(): void {
    const store = this.stores.get(this.getStoreKey());
    if (store) {
      this.rebuildStore(store);
    }
  }

  /**
   * Deterministically rebuilds interval CVD OHLC bars from authoritative raw events (or intrabar fallback).
   */
  private rebuildStore(store: InstrumentCvdStore): void {
    const tfSec = TIMEFRAME_SECONDS[this.timeframe] || 60;
    const hasCandleTakerBuy = store.candles.some(
      (c) =>
        typeof c.buyVolume === 'number' &&
        Number.isFinite(c.buyVolume) &&
        c.volume > 0 &&
        c.buyVolume >= 0 &&
        c.buyVolume <= c.volume
    );
    const cap = resolveCvdCapability(this.symbol, this.exchange, {
      hasGenuineExchangeTrades: store.hasGenuineExchangeTrades || hasCandleTakerBuy,
      hasBidAskClassified: store.hasBidAskClassified,
      hasTickRuleTrades: store.hasTickRuleTrades,
      hasValidVolumeCandles: store.intrabarSourceCandles.length > 0 || store.candles.some((c) => c.volume > 0),
      preferredMethod: this.settings.preferredMethod,
    });

    const barMap = new Map<number, { bar: CvdIntervalBar; events: NormalizedCvdEvent[] }>();

    const useIntrabar =
      cap.classificationMethod === 'intrabar_approximation' &&
      (store.intrabarSourceCandles.length > 0 || store.candles.some((c) => c.volume > 0));

    if (useIntrabar) {
      const source =
        store.intrabarSourceCandles.length > 0 ? store.intrabarSourceCandles : store.candles;
      for (const c of source) {
        if (!Number.isFinite(c.volume) || c.volume <= 0) continue;
        const barTimeSec = Math.floor(c.time / tfSec) * tfSec;
        const range = Math.max(1e-9, c.high - c.low);
        // Estimate directional intrusion from OHLC price placement (strictly labeled APPROXIMATED INTRABAR DELTA)
        const upRatio = Math.max(0.05, Math.min(0.95, 0.5 + ((c.close - c.open) / range) * 0.4));
        const buy = c.volume * upRatio;
        const sell = c.volume - buy;

        const syntheticEv: NormalizedCvdEvent = {
          id: `intrabar_${c.time}`,
          timestamp: c.time * 1000,
          price: c.close,
          buyVol: buy,
          sellVol: sell,
          unknownVol: 0,
          method: 'intrabar_approximation',
          sequenceOrder: 0,
          isHistorical: true,
        };
        let entry = barMap.get(barTimeSec);
        if (!entry) {
          entry = {
            events: [],
            bar: {
              timeSec: barTimeSec,
              buyVolume: 0,
              sellVolume: 0,
              unknownVolume: 0,
              totalVolume: 0,
              delta: 0,
              deltaPercent: 0,
              eventCount: 0,
              cvdOpen: 0,
              cvdHigh: 0,
              cvdLow: 0,
              cvdClose: 0,
              cumBuyVolume: 0,
              cumSellVolume: 0,
              priceOpen: c.open,
              priceHigh: c.high,
              priceLow: c.low,
              priceClose: c.close,
              resetOccurred: false,
              anchorKey: this.getAnchorKey(c.time * 1000),
              classificationMethod: 'intrabar_approximation',
              dataQualityLabel: 'APPROXIMATED INTRABAR DELTA',
            },
          };
          barMap.set(barTimeSec, entry);
        }
        entry.bar.priceHigh = Math.max(entry.bar.priceHigh, c.high);
        entry.bar.priceLow = Math.min(entry.bar.priceLow, c.low);
        entry.bar.priceClose = c.close;
        entry.events.push(syntheticEv);
      }
    } else if (store.events.length > 0 || (cap.supportsGenuineCvd && store.candles.some((c) => typeof c.buyVolume === 'number' && c.buyVolume >= 0 && c.volume > 0))) {
      // Seed price OHLC context from main candles if available
      const candlePriceMap = new Map<number, Candle>();
      for (const c of store.candles) {
        const barTimeSec = Math.floor(c.time / tfSec) * tfSec;
        candlePriceMap.set(barTimeSec, c);
      }

      for (const ev of store.events) {
        if (!this.eventPassesVolumeFilters(ev)) continue;
        const barTimeSec = Math.floor(Math.floor(ev.timestamp / 1000) / tfSec) * tfSec;
        let entry = barMap.get(barTimeSec);
        if (!entry) {
          const refCandle = candlePriceMap.get(barTimeSec);
          entry = {
            events: [],
            bar: {
              timeSec: barTimeSec,
              buyVolume: 0,
              sellVolume: 0,
              unknownVolume: 0,
              totalVolume: 0,
              delta: 0,
              deltaPercent: 0,
              eventCount: 0,
              cvdOpen: 0,
              cvdHigh: 0,
              cvdLow: 0,
              cvdClose: 0,
              cumBuyVolume: 0,
              cumSellVolume: 0,
              priceOpen: refCandle?.open ?? ev.price,
              priceHigh: refCandle?.high ?? ev.price,
              priceLow: refCandle?.low ?? ev.price,
              priceClose: refCandle?.close ?? ev.price,
              resetOccurred: false,
              anchorKey: this.getAnchorKey(barTimeSec * 1000),
              classificationMethod: ev.method,
              dataQualityLabel: mapMethodToQualityLabel(ev.method),
            },
          };
          barMap.set(barTimeSec, entry);
        }
        entry.events.push(ev);
        entry.bar.priceHigh = Math.max(entry.bar.priceHigh, ev.price);
        entry.bar.priceLow = Math.min(entry.bar.priceLow, ev.price);
        entry.bar.priceClose = ev.price;
      }

      // Fill earlier/full-chart historical bars from verified exchange candle taker-buy volume (e.g. Binance klines k[9])
      // while preserving tick-exact execution bars wherever trade events exist, and preserving zero-volume continuity.
      if (store.candles.length > 0) {
        const minEvBar = barMap.size > 0 ? Math.min(...Array.from(barMap.keys())) : Number.MAX_SAFE_INTEGER;
        for (const c of store.candles) {
          const barTimeSec = Math.floor(c.time / tfSec) * tfSec;
          if (barMap.has(barTimeSec)) continue;

          const hasAuthenticTakerBuy =
            cap.supportsGenuineCvd &&
            typeof c.buyVolume === 'number' &&
            Number.isFinite(c.buyVolume) &&
            c.volume > 0 &&
            c.buyVolume >= 0 &&
            c.buyVolume <= c.volume;

          if (hasAuthenticTakerBuy) {
            const buy = c.buyVolume!;
            const sell = Math.max(0, c.volume - buy);
            const midPrice = (c.open + c.high + c.low + c.close) / 4;
            barMap.set(barTimeSec, {
              events: [
                {
                  id: `kline_taker_${c.time}`,
                  timestamp: barTimeSec * 1000,
                  price: c.open,
                  buyVol: buy * 0.5,
                  sellVol: sell * 0.5,
                  unknownVol: 0,
                  method: 'exchange_flag',
                  sequenceOrder: 0,
                  isHistorical: true,
                },
                {
                  id: `kline_taker_${c.time}_2`,
                  timestamp: barTimeSec * 1000 + Math.floor(tfSec * 500),
                  price: midPrice,
                  buyVol: buy * 0.5,
                  sellVol: sell * 0.5,
                  unknownVol: 0,
                  method: 'exchange_flag',
                  sequenceOrder: 1,
                  isHistorical: true,
                },
              ],
              bar: {
                timeSec: barTimeSec,
                buyVolume: 0,
                sellVolume: 0,
                unknownVolume: 0,
                totalVolume: 0,
                delta: 0,
                deltaPercent: 0,
                eventCount: c.tradeCount || 2,
                cvdOpen: 0,
                cvdHigh: 0,
                cvdLow: 0,
                cvdClose: 0,
                cumBuyVolume: 0,
                cumSellVolume: 0,
                priceOpen: c.open,
                priceHigh: c.high,
                priceLow: c.low,
                priceClose: c.close,
                resetOccurred: false,
                anchorKey: this.getAnchorKey(barTimeSec * 1000),
                classificationMethod: 'exchange_flag',
                dataQualityLabel: 'ACTUAL AGGRESSOR DATA',
              },
            });
          } else if (barTimeSec >= minEvBar) {
            barMap.set(barTimeSec, {
              events: [],
              bar: {
                timeSec: barTimeSec,
                buyVolume: 0,
                sellVolume: 0,
                unknownVolume: 0,
                totalVolume: 0,
                delta: 0,
                deltaPercent: 0,
                eventCount: 0,
                cvdOpen: 0,
                cvdHigh: 0,
                cvdLow: 0,
                cvdClose: 0,
                cumBuyVolume: 0,
                cumSellVolume: 0,
                priceOpen: c.open,
                priceHigh: c.high,
                priceLow: c.low,
                priceClose: c.close,
                resetOccurred: false,
                anchorKey: this.getAnchorKey(barTimeSec * 1000),
                classificationMethod: cap.classificationMethod,
                dataQualityLabel: cap.dataQualityLabel,
              },
            });
          }
        }
      }
    }

    const sortedTimes = Array.from(barMap.keys()).sort((a, b) => a - b);
    const outBars: CvdIntervalBar[] = [];
    let runningCvd = 0;
    let runningBuy = 0;
    let runningSell = 0;
    let prevAnchorKey: string | null = null;
    let prevSessionClose: number | null = null;
    let curSessionHigh = 0;
    let curSessionLow = 0;

    // Lookback limit if configured
    const lookback = this.settings.historicalLookbackBars;
    const startSlice = lookback > 0 && sortedTimes.length > lookback ? sortedTimes.length - lookback : 0;

    for (let i = startSlice; i < sortedTimes.length; i++) {
      const tSec = sortedTimes[i];
      const { bar, events } = barMap.get(tSec)!;
      const anchorKey = this.getAnchorKey(tSec * 1000);
      bar.anchorKey = anchorKey;

      const isReset = prevAnchorKey !== null && prevAnchorKey !== anchorKey;
      if (isReset) {
        prevSessionClose = runningCvd;
        runningCvd = 0;
        runningBuy = 0;
        runningSell = 0;
        curSessionHigh = 0;
        curSessionLow = 0;
        bar.resetOccurred = true;
      } else if (
        prevAnchorKey === null &&
        store.recoveredBaseline &&
        store.recoveredBaseline.currentAnchorKey === anchorKey &&
        store.events.length > 0 &&
        store.events[0].timestamp > store.recoveredBaseline.latestEventTimestampMs
      ) {
        // Recover pre-disconnect cumulative state seamlessly without duplicate accumulation
        runningCvd = store.recoveredBaseline.runningCvd;
        runningBuy = store.recoveredBaseline.runningBuy;
        runningSell = store.recoveredBaseline.runningSell;
        prevSessionClose = store.recoveredBaseline.previousSessionCvdClose;
      }

      const barOpenCvd = runningCvd;
      let intrabarHigh = barOpenCvd;
      let intrabarLow = barOpenCvd;
      let buySum = 0;
      let sellSum = 0;
      let unkSum = 0;

      for (const ev of events) {
        const w = this.getEffectiveWeights(ev);
        buySum += w.buy;
        sellSum += w.sell;
        unkSum += w.unknown;
        runningCvd += w.buy - w.sell;
        if (runningCvd > intrabarHigh) intrabarHigh = runningCvd;
        if (runningCvd < intrabarLow) intrabarLow = runningCvd;
      }

      const totalVol = buySum + sellSum;
      if (this.settings.minAggregateVolume > 0 && totalVol < this.settings.minAggregateVolume) {
        // Skip below aggregate bar threshold by resetting running change
        runningCvd = barOpenCvd;
        buySum = 0;
        sellSum = 0;
      }

      const netDelta = buySum - sellSum;
      runningBuy += buySum;
      runningSell += sellSum;

      bar.buyVolume = buySum;
      bar.sellVolume = sellSum;
      bar.unknownVolume = unkSum;
      bar.totalVolume = buySum + sellSum;
      bar.delta = netDelta;
      bar.deltaPercent = bar.totalVolume > 0 ? Math.round((netDelta / bar.totalVolume) * 10000) / 100 : 0;
      bar.eventCount = events.length;
      bar.cvdOpen = barOpenCvd;
      bar.cvdHigh = intrabarHigh;
      bar.cvdLow = intrabarLow;
      bar.cvdClose = runningCvd;
      bar.cumBuyVolume = runningBuy;
      bar.cumSellVolume = runningSell;

      curSessionHigh = outBars.length === 0 || isReset ? bar.cvdHigh : Math.max(curSessionHigh, bar.cvdHigh);
      curSessionLow = outBars.length === 0 || isReset ? bar.cvdLow : Math.min(curSessionLow, bar.cvdLow);

      prevAnchorKey = anchorKey;
      outBars.push(bar);
    }

    store.bars = outBars;
    store.previousSessionCvdClose = prevSessionClose;
    store.sessionHigh = curSessionHigh;
    store.sessionLow = curSessionLow;

    const divRes = this.divergenceDetector.detectDivergences(outBars, this.settings);
    this.enrichDivergencesWithBigTrades(divRes.signals);
    store.divergenceSignals = divRes.signals;
    store.swingHighCvd = divRes.latestSwingHighCvd;
    store.swingLowCvd = divRes.latestSwingLowCvd;
  }

  private enrichDivergencesWithBigTrades(signals: CvdDivergenceSignal[]): void {
    if (!this.bigTradesEngine || signals.length === 0) return;
    const bigEvents = this.bigTradesEngine.getQualifyingEvents();
    if (bigEvents.length === 0) return;

    for (const sig of signals) {
      const startMs = sig.swing1TimeSec * 1000;
      const endMs = sig.swing2TimeSec * 1000 + 60_000;
      const matching = bigEvents.filter((b) => b.timestamp >= startMs && b.timestamp <= endMs);
      if (matching.length > 0) {
        const buys = matching.filter((m) => m.side === 'buy').reduce((s, m) => s + m.quantity, 0);
        const sells = matching.filter((m) => m.side === 'sell').reduce((s, m) => s + m.quantity, 0);
        sig.bigTradeContext = `${matching.length} Big Trades during swing window (Buy: ${buys.toFixed(2)}, Sell: ${sells.toFixed(2)})`;
      }
    }
  }

  public getBars(fromSec?: number, toSec?: number): CvdIntervalBar[] {
    const store = this.stores.get(this.getStoreKey());
    if (!store) return [];
    if (fromSec === undefined && toSec === undefined) {
      return store.bars;
    }
    const lo = fromSec ?? 0;
    const hi = toSec ?? Number.MAX_SAFE_INTEGER;
    return store.bars.filter((b) => b.timeSec >= lo && b.timeSec <= hi);
  }

  public getDivergences(): CvdDivergenceSignal[] {
    const store = this.stores.get(this.getStoreKey());
    return store ? store.divergenceSignals : [];
  }

  public computePriceRelationship(bars: CvdIntervalBar[]): CvdPriceRelationship {
    if (bars.length < 3) {
      return {
        state: 'NEUTRAL',
        summary: 'Insufficient interval history to classify Price vs CVD relationship.',
        orderFlowImplication: 'Await additional completed bars.',
        isDivergentFlow: false,
      };
    }

    const recent = bars.slice(-Math.min(6, bars.length));
    const pChange = recent[recent.length - 1].priceClose - recent[0].priceOpen;
    const cChange = recent[recent.length - 1].cvdClose - recent[0].cvdOpen;

    if (pChange > 0 && cChange > 0) {
      return {
        state: 'PRICE_RISING_CVD_RISING',
        summary: 'Price rising + CVD rising',
        orderFlowImplication: 'Aggressive buying is confirming upward price movement.',
        isDivergentFlow: false,
      };
    }
    if (pChange > 0 && cChange < 0) {
      return {
        state: 'PRICE_RISING_CVD_FALLING',
        summary: 'Price rising + CVD falling',
        orderFlowImplication:
          'Price is rising despite net aggressive selling. Investigate passive buying, limit support and possible absorption.',
        isDivergentFlow: true,
      };
    }
    if (pChange < 0 && cChange < 0) {
      return {
        state: 'PRICE_FALLING_CVD_FALLING',
        summary: 'Price falling + CVD falling',
        orderFlowImplication: 'Aggressive selling is confirming downward price movement.',
        isDivergentFlow: false,
      };
    }
    if (pChange < 0 && cChange > 0) {
      return {
        state: 'PRICE_FALLING_CVD_RISING',
        summary: 'Price falling + CVD rising',
        orderFlowImplication:
          'Price is falling despite net aggressive buying. Investigate overhead passive selling and possible buyer absorption.',
        isDivergentFlow: true,
      };
    }
    return {
      state: 'NEUTRAL',
      summary: 'Balanced / sideways Price & CVD flow',
      orderFlowImplication: 'No decisive directional delta imbalance over the recent lookback window.',
      isDivergentFlow: false,
    };
  }

  public getAnalyticsSummary(): CvdAnalyticsSummary {
    const cap = this.getCapabilityInfo();
    const store = this.stores.get(this.getStoreKey());
    const bars = store?.bars || [];

    if (bars.length === 0) {
      return {
        instrument: cap.canonicalSymbol,
        providerLabel: cap.providerLabel,
        unitLabel: cap.unitLabel,
        currentCvd: 0,
        sessionCvd: 0,
        currentIntervalDelta: 0,
        totalBuyVolume: 0,
        totalSellVolume: 0,
        netDelta: 0,
        deltaPercent: 0,
        highestCvd: 0,
        lowestCvd: 0,
        sessionCvdHigh: 0,
        sessionCvdLow: 0,
        previousSessionCvdClose: store?.previousSessionCvdClose ?? null,
        cvdChangeOverPeriod: 0,
        recentSlope: 0,
        eventCount: 0,
        classificationMethod: cap.classificationMethod,
        dataQualityLabel: cap.dataQualityLabel,
        effectiveResolution: this.settings.lowerTimeframeResolution,
        dataFreshnessMs: null,
        relationship: this.computePriceRelationship([]),
        swingHighCvd: null,
        swingLowCvd: null,
      };
    }

    const lastBar = bars[bars.length - 1];
    let hi = -Infinity;
    let lo = Infinity;
    let eventSum = 0;
    for (const b of bars) {
      if (b.cvdHigh > hi) hi = b.cvdHigh;
      if (b.cvdLow < lo) lo = b.cvdLow;
      eventSum += b.eventCount;
    }

    const firstBar = bars[0];
    const slopeTail = bars.slice(-Math.min(5, bars.length));
    const recentSlope =
      slopeTail.length >= 2
        ? (slopeTail[slopeTail.length - 1].cvdClose - slopeTail[0].cvdOpen) / slopeTail.length
        : lastBar.delta;
    const totalBuy = lastBar.cumBuyVolume;
    const totalSell = lastBar.cumSellVolume;
    const net = totalBuy - totalSell;
    const denom = totalBuy + totalSell;

    return {
      instrument: cap.canonicalSymbol,
      providerLabel: cap.providerLabel,
      unitLabel: cap.unitLabel,
      currentCvd: Math.round(lastBar.cvdClose * 1000) / 1000,
      sessionCvd: Math.round(lastBar.cvdClose * 1000) / 1000,
      currentIntervalDelta: Math.round(lastBar.delta * 1000) / 1000,
      totalBuyVolume: Math.round(totalBuy * 1000) / 1000,
      totalSellVolume: Math.round(totalSell * 1000) / 1000,
      netDelta: Math.round(net * 1000) / 1000,
      deltaPercent: denom > 0 ? Math.round((net / denom) * 10000) / 100 : 0,
      highestCvd: hi > -Infinity ? Math.round(hi * 1000) / 1000 : 0,
      lowestCvd: lo < Infinity ? Math.round(lo * 1000) / 1000 : 0,
      sessionCvdHigh: Math.round((store?.sessionHigh ?? hi) * 1000) / 1000,
      sessionCvdLow: Math.round((store?.sessionLow ?? lo) * 1000) / 1000,
      previousSessionCvdClose: store?.previousSessionCvdClose ?? null,
      cvdChangeOverPeriod: Math.round((lastBar.cvdClose - firstBar.cvdOpen) * 1000) / 1000,
      recentSlope: Math.round(recentSlope * 1000) / 1000,
      eventCount: eventSum,
      classificationMethod: lastBar.classificationMethod,
      dataQualityLabel: lastBar.dataQualityLabel,
      effectiveResolution: this.settings.lowerTimeframeResolution,
      dataFreshnessMs: store && store.lastEventTimestampMs > 0 ? Math.max(0, Date.now() - store.lastEventTimestampMs) : null,
      relationship: this.computePriceRelationship(bars),
      swingHighCvd: store?.swingHighCvd ?? null,
      swingLowCvd: store?.swingLowCvd ?? null,
    };
  }

  /**
   * Section 15: Configurable CVD Alerts with deduplication & cooldown.
   */
  private evaluateLiveAlerts(store: InstrumentCvdStore): void {
    if (!this.settings.alertsEnabled || store.bars.length < 2) return;
    const bars = store.bars;
    const cur = bars[bars.length - 1];
    const prev = bars[bars.length - 2];
    const now = Date.now();

    const emit = (kind: CvdAlertKind, uniqueKey: string, msg: string) => {
      if (store.emittedAlertKeys.has(uniqueKey)) return;
      const lastTs = store.lastAlertTimestampByKind[kind] || 0;
      if (now - lastTs < this.settings.alertCooldownMs) return;

      store.emittedAlertKeys.add(uniqueKey);
      store.lastAlertTimestampByKind[kind] = now;
      const ev: CvdAlertEvent = {
        id: `${kind}_${uniqueKey}`,
        kind,
        instrument: this.canonicalSymbol,
        timestamp: now,
        cvdValue: cur.cvdClose,
        intervalDelta: cur.delta,
        message: msg,
      };
      this.alertListeners.forEach((cb) => cb(ev));
    };

    if (this.settings.alertCrossAboveZero && prev.cvdClose <= 0 && cur.cvdClose > 0 && !cur.resetOccurred) {
      emit('cross_above_zero', `xup_${cur.timeSec}`, `CVD crossed ABOVE zero (+${cur.cvdClose.toFixed(2)})`);
    }
    if (this.settings.alertCrossBelowZero && prev.cvdClose >= 0 && cur.cvdClose < 0 && !cur.resetOccurred) {
      emit('cross_below_zero', `xdn_${cur.timeSec}`, `CVD crossed BELOW zero (${cur.cvdClose.toFixed(2)})`);
    }
    if (this.settings.alertSessionThreshold > 0 && Math.abs(cur.cvdClose) >= this.settings.alertSessionThreshold) {
      emit(
        'session_threshold',
        `thresh_${cur.anchorKey}`,
        `Session CVD reached ${cur.cvdClose.toFixed(2)} (threshold ${this.settings.alertSessionThreshold})`
      );
    }
    if (this.settings.alertNewSessionHigh && cur.cvdClose >= store.sessionHigh && store.bars.length > 3) {
      emit('new_session_high', `hi_${cur.anchorKey}_${Math.round(cur.cvdClose)}`, `New Session CVD High: ${cur.cvdClose.toFixed(2)}`);
    }
    if (this.settings.alertNewSessionLow && cur.cvdClose <= store.sessionLow && store.bars.length > 3) {
      emit('new_session_low', `lo_${cur.anchorKey}_${Math.round(cur.cvdClose)}`, `New Session CVD Low: ${cur.cvdClose.toFixed(2)}`);
    }

    // Divergence alerts
    for (const sig of store.divergenceSignals) {
      if (sig.status === 'CONFIRMED') {
        if (this.settings.alertNewBullishDiv && (sig.type === 'regular_bullish' || sig.type === 'hidden_bullish')) {
          emit('new_bullish_divergence', `div_${sig.id}`, `${sig.label} (${sig.price2.toFixed(2)})`);
        }
        if (this.settings.alertNewBearishDiv && (sig.type === 'regular_bearish' || sig.type === 'hidden_bearish')) {
          emit('new_bearish_divergence', `div_${sig.id}`, `${sig.label} (${sig.price2.toFixed(2)})`);
        }
      }
    }

    // Price / CVD disagreement
    const rel = this.computePriceRelationship(bars);
    if (this.settings.alertPriceCvdDisagreement && rel.isDivergentFlow) {
      emit('price_cvd_disagreement', `disagree_${cur.timeSec}`, rel.summary);
    }

    // Sudden delta acceleration (>= 3x recent average abs delta)
    if (this.settings.alertSuddenDeltaAcceleration && bars.length >= 6) {
      const look = bars.slice(-6, -1);
      const avgAbsDelta = look.reduce((s, b) => s + Math.abs(b.delta), 0) / look.length;
      if (avgAbsDelta > 0 && Math.abs(cur.delta) >= avgAbsDelta * 3.0) {
        emit(
          'sudden_delta_acceleration',
          `accel_${cur.timeSec}`,
          `Sudden Delta Acceleration (${cur.delta >= 0 ? '+' : ''}${cur.delta.toFixed(2)}, >=3x avg)`
        );
      }
    }
  }

  /**
   * Section 16 & 17: Monotonic State Serialization & Redis/Multi-Instance Reconciliation.
   */
  public exportStateSnapshot(): CvdStateSnapshot | null {
    const store = this.stores.get(this.getStoreKey());
    if (!store) return null;
    const bars = store.bars;
    const lastBar = bars[bars.length - 1];
    return {
      version: 1,
      instrument: this.canonicalSymbol,
      exchange: this.exchange,
      resetMode: this.settings.resetMode,
      timezone: this.settings.timezone,
      sequenceWatermark: store.sequenceCounter,
      latestEventTimestampMs: store.lastEventTimestampMs,
      currentAnchorKey: lastBar?.anchorKey || this.getAnchorKey(Date.now()),
      runningCvd: lastBar?.cvdClose ?? (store.recoveredBaseline?.runningCvd || 0),
      runningBuy: lastBar?.cumBuyVolume ?? (store.recoveredBaseline?.runningBuy || 0),
      runningSell: lastBar?.cumSellVolume ?? (store.recoveredBaseline?.runningSell || 0),
      previousSessionCvdClose: store.previousSessionCvdClose,
      sessionHigh: store.sessionHigh,
      sessionLow: store.sessionLow,
      processedEventIdsTail: store.events.slice(-100).map((e) => e.id),
      updatedAt: Date.now(),
    };
  }

  /**
   * Accepts remote/Redis snapshot ONLY if strictly newer than local state;
   * stale snapshots NEVER overwrite newer local CVD state.
   */
  public reconcileRemoteSnapshot(
    remote: (Omit<CvdStateSnapshot, 'resetMode'> & { resetMode: string }) | null | undefined
  ): boolean {
    if (!remote || remote.instrument !== this.canonicalSymbol || String(remote.exchange) !== String(this.exchange)) {
      return false;
    }
    const store = this.getOrCreateStore();

    const isStaleByTimestamp =
      store.lastEventTimestampMs > 0 && remote.latestEventTimestampMs < store.lastEventTimestampMs;
    const isStaleBySeq =
      remote.latestEventTimestampMs === store.lastEventTimestampMs &&
      remote.sequenceWatermark <= store.sequenceCounter;

    if (isStaleByTimestamp || isStaleBySeq) {
      return false;
    }

    store.recoveredBaseline = {
      ...remote,
      resetMode: remote.resetMode as CvdSettings['resetMode'],
    };
    store.lastEventTimestampMs = Math.max(store.lastEventTimestampMs, remote.latestEventTimestampMs);
    store.sequenceCounter = Math.max(store.sequenceCounter, remote.sequenceWatermark);
    store.previousSessionCvdClose = remote.previousSessionCvdClose;
    store.sessionHigh = remote.sessionHigh;
    store.sessionLow = remote.sessionLow;
    this.rebuildStore(store);
    this.notify();
    return true;
  }

  /**
   * Computes a clear directional outlook message explaining whether CVD pressure
   * indicates the market can push HIGH or drop LOW, and why.
   */
  public getDirectionalOutlook(): {
    bias: 'LIKELY_HIGH' | 'LIKELY_LOW' | 'NEUTRAL';
    headline: string;
    reason: string;
  } {
    const cap = this.getCapabilityInfo();
    if (cap.classificationMethod === 'unavailable') {
      return {
        bias: 'NEUTRAL',
        headline: 'CVD UNAVAILABLE ON QUOTE FEED',
        reason: cap.reason,
      };
    }

    const bars = this.getBars();
    if (bars.length < 2) {
      return {
        bias: 'NEUTRAL',
        headline: 'AWAITING CVD EXECUTION FLOW',
        reason: 'Collecting live aggressive buy/sell trades to compute directional pressure.',
      };
    }

    const last = bars[bars.length - 1];
    const summary = this.getAnalyticsSummary();
    const divs = this.getDivergences();
    const recentDiv = divs.length > 0 && last.timeSec - divs[divs.length - 1].swing2TimeSec <= (TIMEFRAME_SECONDS[this.timeframe] || 60) * 15
      ? divs[divs.length - 1]
      : null;

    // 12-bar EMA Signal Baseline on CVD
    const k = 2 / (12 + 1);
    let ema = bars[0].cvdClose;
    for (let i = 1; i < bars.length; i++) {
      ema = bars[i].cvdClose * k + ema * (1 - k);
    }

    const deltaSign = last.delta >= 0 ? '+' : '';
    const slopeSign = summary.recentSlope >= 0 ? '+' : '';

    if (recentDiv?.type.includes('bullish')) {
      return {
        bias: 'LIKELY_HIGH',
        headline: '▲ LIKELY HIGH (BULLISH DIVERGENCE)',
        reason: `Price lower low vs higher CVD low (${recentDiv.status}); buyers absorbing supply — watch upward break.`,
      };
    }

    if (recentDiv?.type.includes('bearish')) {
      return {
        bias: 'LIKELY_LOW',
        headline: '▼ LIKELY LOW (BEARISH DIVERGENCE)',
        reason: `Price higher high on weaker CVD (${recentDiv.status}); aggressive buying fading — risk of drop.`,
      };
    }

    if (last.cvdClose > ema && summary.recentSlope > 0) {
      return {
        bias: 'LIKELY_HIGH',
        headline: '▲ LIKELY TO GO HIGH (BUYING PRESSURE)',
        reason: `CVD (${deltaSign}${last.delta.toFixed(2)}, Δ% ${last.deltaPercent}%) rising above Signal EMA (slope ${slopeSign}${summary.recentSlope.toFixed(2)}).`,
      };
    }

    if (last.cvdClose < ema && summary.recentSlope < 0) {
      return {
        bias: 'LIKELY_LOW',
        headline: '▼ LIKELY TO GO LOW (SELLING PRESSURE)',
        reason: `CVD (${deltaSign}${last.delta.toFixed(2)}, Δ% ${last.deltaPercent}%) falling below Signal EMA (slope ${slopeSign}${summary.recentSlope.toFixed(2)}).`,
      };
    }

    if (summary.recentSlope > 0 || last.delta > 0) {
      return {
        bias: 'LIKELY_HIGH',
        headline: '▲ BUYERS BUILDING (BIAS HIGH)',
        reason: `Net buying Δ ${deltaSign}${last.delta.toFixed(2)} (${cap.unitLabel}); watch Signal breakout for upside continuation.`,
      };
    }

    if (summary.recentSlope < 0 || last.delta < 0) {
      return {
        bias: 'LIKELY_LOW',
        headline: '▼ SELLERS LEADING (BIAS LOW)',
        reason: `Net selling Δ ${deltaSign}${last.delta.toFixed(2)} (${cap.unitLabel}); watch Signal breakdown for downside move.`,
      };
    }

    return {
      bias: 'NEUTRAL',
      headline: '◆ BALANCED FLOW (NEUTRAL)',
      reason: 'Aggressive buys and sells are evenly matched near the zero line.',
    };
  }

  /**
   * Section 14: Full Read-Only CVD Evidence Snapshot for JARVIS AI Engine.
   */
  public getAIAnalytics(): AICvdAnalytics {
    const cap = this.getCapabilityInfo();
    const summary = this.getAnalyticsSummary();
    const divs = this.getDivergences();

    const isUnavailable = cap.classificationMethod === 'unavailable';
    const isEstimated =
      cap.classificationMethod === 'tick_rule' ||
      cap.classificationMethod === 'intrabar_approximation' ||
      cap.classificationMethod === 'bid_ask_quote';

    const crossToolNotes: string[] = [];
    if (summary.relationship.isDivergentFlow) {
      crossToolNotes.push(summary.relationship.orderFlowImplication);
    }
    if (this.bigTradesEngine) {
      const btCap = this.bigTradesEngine.getCapabilityInfo();
      const btEvents = this.bigTradesEngine.getQualifyingEvents().slice(-5);
      if (btCap.supportsBigTrades && btEvents.length > 0) {
        const netBt = btEvents.reduce((acc, e) => acc + (e.side === 'buy' ? e.quantity : e.side === 'sell' ? -e.quantity : 0), 0);
        crossToolNotes.push(
          `Recent Big Trades net flow (${netBt >= 0 ? '+' : ''}${netBt.toFixed(2)} ${btCap.unitLabel}) ${
            (netBt > 0 && summary.recentSlope > 0) || (netBt < 0 && summary.recentSlope < 0)
              ? 'reinforces recent CVD slope.'
              : 'contrasts recent CVD slope (watch for passive absorption).'
          }`
        );
      }
    }

    return {
      instrument: cap.canonicalSymbol,
      providerLabel: cap.providerLabel,
      classificationMethod: summary.classificationMethod,
      dataQualityLabel: summary.dataQualityLabel,
      isEstimated,
      isUnavailable,
      unavailableReason: isUnavailable ? cap.reason : undefined,
      currentCvd: summary.currentCvd,
      sessionCvd: summary.sessionCvd,
      currentIntervalDelta: summary.currentIntervalDelta,
      totalBuyVolume: summary.totalBuyVolume,
      totalSellVolume: summary.totalSellVolume,
      deltaPercent: summary.deltaPercent,
      recentSlope: summary.recentSlope,
      swingHighCvd: summary.swingHighCvd,
      swingLowCvd: summary.swingLowCvd,
      dataFreshnessMs: summary.dataFreshnessMs,
      relationship: summary.relationship,
      activeDivergences: divs.slice(-4).map((d) => ({
        type: d.type,
        label: d.label,
        status: d.status,
        price1: d.price1,
        price2: d.price2,
        cvd1: d.cvd1,
        cvd2: d.cvd2,
        bigTradeContext: d.bigTradeContext,
      })),
      crossToolNotes,
    };
  }
}
