/**
 * CVD Data Source Compatibility & Honesty Resolver (Sections 3 & 4)
 * Guarantees:
 * - OANDA / Vantage XAUUSD price updates never fabricate buy/sell volumes or exchange CVD.
 * - COMEX GC clearly labeled as COMEX Gold Futures CVD.
 * - Crypto pairs use exchange aggressor flags when supplied.
 * - EURUSD/GBPUSD separate genuine exchange proxy trades from OTC quote updates.
 * - NAS100, QQQ, NQ ($20/pt), and MNQ ($2/pt) remain strictly isolated.
 */

import {
  CvdCapabilityInfo,
  CvdClassificationMethod,
  CvdDataQualityLabel,
} from '../../types/cvd';
import { ExchangeId, MarketTradeDataQuality } from '../../types/market';
import { normalizeBigTradeInstrumentKey } from '../bigTrades/DataSourceCapabilities';

export function mapMethodToQualityLabel(method: CvdClassificationMethod): CvdDataQualityLabel {
  switch (method) {
    case 'exchange_flag':
      return 'ACTUAL AGGRESSOR DATA';
    case 'bid_ask_quote':
      return 'BID/ASK CLASSIFIED';
    case 'tick_rule':
      return 'ESTIMATED TICK RULE';
    case 'intrabar_approximation':
      return 'APPROXIMATED INTRABAR DELTA';
    default:
      return 'UNAVAILABLE';
  }
}

export function resolveCvdCapability(
  symbol: string,
  exchange: ExchangeId | string = 'binance',
  observed?: {
    hasGenuineExchangeTrades?: boolean;
    hasBidAskClassified?: boolean;
    hasTickRuleTrades?: boolean;
    hasValidVolumeCandles?: boolean;
    preferredMethod?: 'auto' | CvdClassificationMethod;
    isMultiVenue?: boolean;
  }
): CvdCapabilityInfo {
  const key = normalizeBigTradeInstrumentKey(symbol);
  const ex = String(exchange || 'binance').toLowerCase();
  const pref = observed?.preferredMethod || 'auto';
  const isMultiVenue = Boolean(observed?.isMultiVenue);

  const unitMap: Record<string, { unit: string; mult: number; canonical: string }> = {
    BTCUSDT: { unit: 'BTC', mult: 1, canonical: 'BTCUSDT' },
    ETHUSDT: { unit: 'ETH', mult: 1, canonical: 'ETHUSDT' },
    SOLUSDT: { unit: 'SOL', mult: 1, canonical: 'SOLUSDT' },
    BNBUSDT: { unit: 'BNB', mult: 1, canonical: 'BNBUSDT' },
    GC: { unit: 'contracts', mult: 100, canonical: 'GC' },
    XAUUSD: { unit: 'oz', mult: 1, canonical: 'XAUUSD' },
    XAUUSDVANTAGE: { unit: 'oz', mult: 1, canonical: 'XAUUSD_VANTAGE' },
    EURUSD: { unit: 'EUR', mult: 1, canonical: 'EURUSD' },
    GBPUSD: { unit: 'GBP', mult: 1, canonical: 'GBPUSD' },
    NAS100: { unit: 'contracts', mult: 1, canonical: 'NAS100' },
    QQQ: { unit: 'shares', mult: 1, canonical: 'QQQ' },
    NQ: { unit: 'contracts', mult: 20, canonical: 'NQ' },
    MNQ: { unit: 'contracts', mult: 2, canonical: 'MNQ' },
  };
  const spec = unitMap[key] || { unit: 'units', mult: 1, canonical: symbol.toUpperCase() };

  // 1. OANDA / Vantage XAUUSD (strict Section 4 rules)
  if (key === 'XAUUSD' || key === 'XAUUSDVANTAGE') {
    const providerLabel =
      key === 'XAUUSDVANTAGE' ? 'Vantage XAU/USD (Quote Feed)' : 'OANDA XAU/USD (Quote Feed)';
    if (pref === 'intrabar_approximation' && observed?.hasValidVolumeCandles) {
      return {
        instrument: spec.canonical,
        canonicalSymbol: spec.canonical,
        providerId: ex,
        providerLabel: `${providerLabel} • Estimated Intrabar`,
        unitLabel: spec.unit,
        contractMultiplier: spec.mult,
        supportsGenuineCvd: false,
        supportsIntrabarApprox: true,
        isMultiVenue: false,
        classificationMethod: 'intrabar_approximation',
        dataQualityLabel: 'APPROXIMATED INTRABAR DELTA',
        reason:
          'OANDA XAUUSD provides price updates without an executed trade tape. Displaying explicitly labeled Approximated Intrabar Delta from candle OHLCV; not true exchange aggressor CVD.',
      };
    }

    return {
      instrument: spec.canonical,
      canonicalSymbol: spec.canonical,
      providerId: ex,
      providerLabel,
      unitLabel: spec.unit,
      contractMultiplier: spec.mult,
      supportsGenuineCvd: false,
      supportsIntrabarApprox: Boolean(observed?.hasValidVolumeCandles),
      isMultiVenue: false,
      classificationMethod: 'unavailable',
      dataQualityLabel: 'UNAVAILABLE',
      reason:
        'OANDA / Vantage XAUUSD pricing updates do not represent executed market trades or true buy/sell volume. True execution CVD is UNAVAILABLE (use COMEX GC Gold Futures or switch Calculation to Intrabar Approximation if candle volume exists).',
    };
  }

  // 2. NAS100 Index CFD (quote-only feed)
  if (key === 'NAS100') {
    if (pref === 'intrabar_approximation' && observed?.hasValidVolumeCandles) {
      return {
        instrument: spec.canonical,
        canonicalSymbol: spec.canonical,
        providerId: ex,
        providerLabel: 'NAS100 CFD (Estimated Intrabar)',
        unitLabel: spec.unit,
        contractMultiplier: spec.mult,
        supportsGenuineCvd: false,
        supportsIntrabarApprox: true,
        isMultiVenue: false,
        classificationMethod: 'intrabar_approximation',
        dataQualityLabel: 'APPROXIMATED INTRABAR DELTA',
        reason: 'NAS100 CFD has no centralized execution tape; showing Approximated Intrabar Delta only.',
      };
    }
    return {
      instrument: spec.canonical,
      canonicalSymbol: spec.canonical,
      providerId: ex,
      providerLabel: 'NAS100 Index CFD (Quote Feed)',
      unitLabel: spec.unit,
      contractMultiplier: spec.mult,
      supportsGenuineCvd: false,
      supportsIntrabarApprox: Boolean(observed?.hasValidVolumeCandles),
      isMultiVenue: false,
      classificationMethod: 'unavailable',
      dataQualityLabel: 'UNAVAILABLE',
      reason: 'NAS100 Index CFD lacks genuine centralized transaction aggressor data.',
    };
  }

  // 3. COMEX Gold Futures (GC) — strictly distinct from OANDA XAUUSD
  if (key === 'GC') {
    const method: CvdClassificationMethod =
      pref !== 'auto'
        ? pref
        : observed?.hasGenuineExchangeTrades
          ? 'exchange_flag'
          : observed?.hasBidAskClassified
            ? 'bid_ask_quote'
            : observed?.hasTickRuleTrades
              ? 'tick_rule'
              : observed?.hasValidVolumeCandles
                ? 'intrabar_approximation'
                : 'exchange_flag';

    return {
      instrument: 'GC',
      canonicalSymbol: 'GC',
      providerId: ex || 'comex',
      providerLabel: isMultiVenue ? 'COMEX Gold Futures CVD (Multi-Source)' : 'COMEX Gold Futures CVD (CME Globex)',
      unitLabel: spec.unit,
      contractMultiplier: spec.mult,
      supportsGenuineCvd: true,
      supportsIntrabarApprox: true,
      isMultiVenue,
      classificationMethod: method,
      dataQualityLabel: mapMethodToQualityLabel(method),
      reason: 'COMEX Gold Futures CVD (100 oz contracts) separated strictly from OANDA XAUUSD spot pricing.',
    };
  }

  // 4. QQQ / NQ / MNQ
  if (key === 'NQ' || key === 'MNQ' || key === 'QQQ') {
    const labelMap: Record<string, string> = {
      NQ: 'CME E-mini Nasdaq-100 Futures ($20/pt)',
      MNQ: 'CME Micro E-mini Nasdaq-100 ($2/pt)',
      QQQ: 'Invesco QQQ ETF (1 share)',
    };
    const hasTrades = Boolean(observed?.hasGenuineExchangeTrades || observed?.hasBidAskClassified || observed?.hasTickRuleTrades);
    if (hasTrades) {
      const method: CvdClassificationMethod =
        pref !== 'auto'
          ? pref
          : observed?.hasGenuineExchangeTrades
            ? 'exchange_flag'
            : observed?.hasBidAskClassified
              ? 'bid_ask_quote'
              : 'tick_rule';
      return {
        instrument: spec.canonical,
        canonicalSymbol: spec.canonical,
        providerId: ex,
        providerLabel: labelMap[key],
        unitLabel: spec.unit,
        contractMultiplier: spec.mult,
        supportsGenuineCvd: method === 'exchange_flag' || method === 'bid_ask_quote',
        supportsIntrabarApprox: Boolean(observed?.hasValidVolumeCandles),
        isMultiVenue,
        classificationMethod: method,
        dataQualityLabel: mapMethodToQualityLabel(method),
        reason: `${labelMap[key]} active (${spec.unit}, x${spec.mult}).`,
      };
    }

    if (pref === 'intrabar_approximation' && observed?.hasValidVolumeCandles) {
      return {
        instrument: spec.canonical,
        canonicalSymbol: spec.canonical,
        providerId: ex,
        providerLabel: `${labelMap[key]} • Estimated Intrabar`,
        unitLabel: spec.unit,
        contractMultiplier: spec.mult,
        supportsGenuineCvd: false,
        supportsIntrabarApprox: true,
        isMultiVenue: false,
        classificationMethod: 'intrabar_approximation',
        dataQualityLabel: 'APPROXIMATED INTRABAR DELTA',
        reason: `${labelMap[key]} live execution tape absent; using explicitly labeled Intrabar Approximation.`,
      };
    }

    return {
      instrument: spec.canonical,
      canonicalSymbol: spec.canonical,
      providerId: ex,
      providerLabel: labelMap[key],
      unitLabel: spec.unit,
      contractMultiplier: spec.mult,
      supportsGenuineCvd: false,
      supportsIntrabarApprox: Boolean(observed?.hasValidVolumeCandles),
      isMultiVenue: false,
      classificationMethod: 'unavailable',
      dataQualityLabel: 'UNAVAILABLE',
      reason: `${labelMap[key]} execution feed unavailable; refusing to fabricate volume from price ticks.`,
    };
  }

  // 5. FX Pairs (EURUSD / GBPUSD)
  if (key === 'EURUSD' || key === 'GBPUSD') {
    if (ex === 'mt5' || ex === 'goldprice_dev') {
      return {
        instrument: spec.canonical,
        canonicalSymbol: spec.canonical,
        providerId: ex,
        providerLabel: `${ex.toUpperCase()} Broker Quote Feed`,
        unitLabel: spec.unit,
        contractMultiplier: 1,
        supportsGenuineCvd: false,
        supportsIntrabarApprox: false,
        isMultiVenue: false,
        classificationMethod: 'unavailable',
        dataQualityLabel: 'UNAVAILABLE',
        reason: 'Broker FX feed supplies bid/ask quotes without genuine executed volume.',
      };
    }
    const method: CvdClassificationMethod =
      pref !== 'auto'
        ? pref
        : observed?.hasGenuineExchangeTrades
          ? 'exchange_flag'
          : observed?.hasBidAskClassified
            ? 'bid_ask_quote'
            : observed?.hasTickRuleTrades
              ? 'tick_rule'
              : observed?.hasValidVolumeCandles
                ? 'intrabar_approximation'
                : 'exchange_flag';
    return {
      instrument: spec.canonical,
      canonicalSymbol: spec.canonical,
      providerId: ex,
      providerLabel: `${ex === 'bybit' ? 'Bybit' : 'Binance'} ${key === 'EURUSD' ? 'EURUSDT' : 'GBPUSDT'} Transaction Tape`,
      unitLabel: spec.unit,
      contractMultiplier: 1,
      supportsGenuineCvd: method === 'exchange_flag' || method === 'bid_ask_quote',
      supportsIntrabarApprox: true,
      isMultiVenue,
      classificationMethod: method,
      dataQualityLabel: mapMethodToQualityLabel(method),
      reason: 'FX exchange proxy transaction stream (distinct from OTC broker bid/ask quote updates).',
    };
  }

  // 6. Verified Crypto Streams (Binance / Bybit)
  const exName = ex === 'bybit' ? 'Bybit' : ex === 'binance' ? 'Binance' : ex.toUpperCase();
  const resolvedMethod: CvdClassificationMethod =
    pref !== 'auto'
      ? pref
      : observed?.hasGenuineExchangeTrades
        ? 'exchange_flag'
        : observed?.hasBidAskClassified
          ? 'bid_ask_quote'
          : observed?.hasTickRuleTrades
            ? 'tick_rule'
            : observed?.hasValidVolumeCandles
              ? 'intrabar_approximation'
              : 'exchange_flag';

  return {
    instrument: spec.canonical,
    canonicalSymbol: spec.canonical,
    providerId: ex,
    providerLabel: isMultiVenue ? `Aggregated Multi-Venue (${exName}+)` : `${exName} ${spec.canonical}`,
    unitLabel: spec.unit,
    contractMultiplier: spec.mult,
    supportsGenuineCvd: resolvedMethod === 'exchange_flag' || resolvedMethod === 'bid_ask_quote',
    supportsIntrabarApprox: true,
    isMultiVenue,
    classificationMethod: resolvedMethod,
    dataQualityLabel: mapMethodToQualityLabel(resolvedMethod),
    reason: `Exchange transaction stream active via ${exName}.`,
  };
}

export function isAcceptableCvdTradeQuality(q?: MarketTradeDataQuality): boolean {
  return q !== 'quote_tick_only' && q !== 'unavailable';
}
