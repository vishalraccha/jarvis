/**
 * Data Source Compatibility, Units, Multipliers & Honesty Resolver for Big Trades
 * Phase 9 Compliance:
 * - Never presents OANDA XAUUSD quote updates as genuine executed trades.
 * - Clearly labels COMEX GC Futures activity separately from XAUUSD.
 * - Keeps NAS100, QQQ, NQ ($20/pt), and MNQ ($2/pt) strictly isolated.
 * - Explicitly reports MBO availability (disabled when feed is Level 2 MBP only).
 */

import {
  BigTradeAvailabilityStatus,
  DataSourceCapabilityInfo,
} from '../../types/bigTrades';
import { ExchangeId, MarketTradeDataQuality } from '../../types/market';

interface CanonicalSpec {
  canonicalSymbol: string;
  unitLabel: string;
  contractMultiplier: number;
  fallbackMinVolume: number;
}

const CANONICAL_SPECS: Record<string, CanonicalSpec> = {
  BTCUSDT: { canonicalSymbol: 'BTCUSDT', unitLabel: 'BTC', contractMultiplier: 1, fallbackMinVolume: 0.12 },
  ETHUSDT: { canonicalSymbol: 'ETHUSDT', unitLabel: 'ETH', contractMultiplier: 1, fallbackMinVolume: 1.5 },
  SOLUSDT: { canonicalSymbol: 'SOLUSDT', unitLabel: 'SOL', contractMultiplier: 1, fallbackMinVolume: 15.0 },
  BNBUSDT: { canonicalSymbol: 'BNBUSDT', unitLabel: 'BNB', contractMultiplier: 1, fallbackMinVolume: 2.5 },
  GC: { canonicalSymbol: 'GC', unitLabel: 'contracts', contractMultiplier: 100, fallbackMinVolume: 2.0 },
  XAUUSD: { canonicalSymbol: 'XAUUSD', unitLabel: 'oz', contractMultiplier: 1, fallbackMinVolume: 50.0 },
  XAUUSDVANTAGE: { canonicalSymbol: 'XAUUSD_VANTAGE', unitLabel: 'oz', contractMultiplier: 1, fallbackMinVolume: 50.0 },
  EURUSD: { canonicalSymbol: 'EURUSD', unitLabel: 'EUR', contractMultiplier: 1, fallbackMinVolume: 25000 },
  GBPUSD: { canonicalSymbol: 'GBPUSD', unitLabel: 'GBP', contractMultiplier: 1, fallbackMinVolume: 20000 },
  NAS100: { canonicalSymbol: 'NAS100', unitLabel: 'contracts', contractMultiplier: 1, fallbackMinVolume: 10.0 },
  QQQ: { canonicalSymbol: 'QQQ', unitLabel: 'shares', contractMultiplier: 1, fallbackMinVolume: 500 },
  NQ: { canonicalSymbol: 'NQ', unitLabel: 'contracts', contractMultiplier: 20, fallbackMinVolume: 5.0 },
  MNQ: { canonicalSymbol: 'MNQ', unitLabel: 'contracts', contractMultiplier: 2, fallbackMinVolume: 15.0 },
};

export function normalizeBigTradeInstrumentKey(symbol: string): string {
  const raw = (symbol || 'BTCUSDT').toUpperCase().replace(/[-_/]/g, '');
  if (raw === 'GC' || raw === 'GCFUTURES' || raw === 'COMEX' || raw === 'CME') return 'GC';
  if (raw === 'XAUUSDVANTAGE' || raw === 'VANTAGE' || raw === 'VANTAGEXAUUSD') return 'XAUUSDVANTAGE';
  if (raw.startsWith('XAU') || raw.startsWith('GOLD') || raw === 'OANDA') return 'XAUUSD';
  if (raw === 'MNQ' || raw === 'MNQFUTURES' || raw === 'MICRO') return 'MNQ';
  if (raw === 'NQ' || raw === 'NQFUTURES' || raw === 'EMINI') return 'NQ';
  if (raw === 'QQQ' || raw === 'QQQETF') return 'QQQ';
  if (raw.startsWith('NAS') || raw === 'NDX' || raw === 'US100') return 'NAS100';
  if (raw.startsWith('BTC')) return 'BTCUSDT';
  if (raw.startsWith('ETH')) return 'ETHUSDT';
  if (raw.startsWith('SOL')) return 'SOLUSDT';
  if (raw.startsWith('BNB')) return 'BNBUSDT';
  if (raw.startsWith('EUR')) return 'EURUSD';
  if (raw.startsWith('GBP')) return 'GBPUSD';
  return raw;
}

export function resolveDataSourceCapability(
  symbol: string,
  exchange: ExchangeId | string = 'binance',
  observed?: {
    hasLiveTrades?: boolean;
    hasHistoricalTrades?: boolean;
    hasMboEvents?: boolean;
    hasEstimatedAggressor?: boolean;
    isMultiVenue?: boolean;
  }
): DataSourceCapabilityInfo {
  const key = normalizeBigTradeInstrumentKey(symbol);
  const spec: CanonicalSpec = CANONICAL_SPECS[key] || {
    canonicalSymbol: symbol.toUpperCase(),
    unitLabel: 'units',
    contractMultiplier: 1,
    fallbackMinVolume: 10,
  };
  const ex = String(exchange || 'binance').toLowerCase();
  const hasMbo = Boolean(observed?.hasMboEvents);
  const isMultiVenue = Boolean(observed?.isMultiVenue);

  // 1. OANDA / Vantage Spot Gold -> Strict Phase 9 UNAVAILABLE
  if (key === 'XAUUSD' || key === 'XAUUSDVANTAGE') {
    return {
      instrument: spec.canonicalSymbol,
      canonicalSymbol: spec.canonicalSymbol,
      providerId: ex,
      providerLabel: key === 'XAUUSDVANTAGE' ? 'Vantage XAU/USD (Quote Feed)' : 'OANDA XAU/USD (Quote Feed)',
      unitLabel: spec.unitLabel,
      contractMultiplier: spec.contractMultiplier,
      status: 'UNAVAILABLE',
      supportsBigTrades: false,
      supportsHistoricalTrades: false,
      supportsMbo: false,
      isMultiVenue: false,
      fallbackMinVolume: spec.fallbackMinVolume,
      reason:
        'OANDA / Vantage XAUUSD supplies OTC price updates only, not an individual executed exchange trade tape. Select COMEX GC Gold Futures or Crypto pairs for authentic Big Trades.',
    };
  }

  // 2. NAS100 Index CFD -> Quote-only benchmark -> UNAVAILABLE
  if (key === 'NAS100') {
    return {
      instrument: spec.canonicalSymbol,
      canonicalSymbol: spec.canonicalSymbol,
      providerId: ex,
      providerLabel: 'NAS100 Index CFD (Quote Feed)',
      unitLabel: spec.unitLabel,
      contractMultiplier: spec.contractMultiplier,
      status: 'UNAVAILABLE',
      supportsBigTrades: false,
      supportsHistoricalTrades: false,
      supportsMbo: false,
      isMultiVenue: false,
      fallbackMinVolume: spec.fallbackMinVolume,
      reason:
        'NAS100 CFD provides index price updates without a centralized execution tape. Select an exchange-traded instrument or connect a verified CME/OPRA feed.',
    };
  }

  // 3. COMEX Gold Futures (GC) -> Explicitly labeled as COMEX Gold Futures Activity
  if (key === 'GC') {
    return {
      instrument: 'GC',
      canonicalSymbol: 'GC',
      providerId: ex || 'comex',
      providerLabel: 'COMEX Gold Futures Activity (CME Globex)',
      unitLabel: 'contracts',
      contractMultiplier: 100,
      status: observed?.hasHistoricalTrades
        ? 'PARTIAL HISTORICAL TRADE DATA'
        : observed?.hasEstimatedAggressor
          ? 'ESTIMATED AGGRESSOR SIDE'
          : 'LIVE ONLY',
      supportsBigTrades: true,
      supportsHistoricalTrades: Boolean(observed?.hasHistoricalTrades),
      supportsMbo: hasMbo,
      isMultiVenue,
      fallbackMinVolume: spec.fallbackMinVolume,
      reason: observed?.hasHistoricalTrades
        ? 'COMEX Gold Futures live & partial historical executions (MBO order-level feed unavailable).'
        : 'COMEX Gold Futures live stream active; deep CME tick history unavailable in free tier (Live stream only, MBO unavailable).',
    };
  }

  // 4. QQQ / NQ / MNQ -> Strict unit & multiplier isolation; MBO or CME/OPRA live stream required
  if (key === 'NQ' || key === 'MNQ' || key === 'QQQ') {
    const providerMap: Record<string, string> = {
      NQ: 'CME Globex E-mini Nasdaq-100 ($20/pt)',
      MNQ: 'CME Globex Micro E-mini Nasdaq-100 ($2/pt)',
      QQQ: 'OPRA / Nasdaq QQQ ETF (1 share)',
    };
    const hasQualifyingStream = Boolean(observed?.hasLiveTrades || observed?.hasHistoricalTrades || observed?.hasMboEvents);
    return {
      instrument: spec.canonicalSymbol,
      canonicalSymbol: spec.canonicalSymbol,
      providerId: ex,
      providerLabel: providerMap[key],
      unitLabel: spec.unitLabel,
      contractMultiplier: spec.contractMultiplier,
      status: hasQualifyingStream
        ? (observed?.hasEstimatedAggressor ? 'ESTIMATED AGGRESSOR SIDE' : observed?.hasHistoricalTrades ? 'VERIFIED TRADE DATA' : 'LIVE ONLY')
        : 'UNAVAILABLE',
      supportsBigTrades: hasQualifyingStream,
      supportsHistoricalTrades: Boolean(observed?.hasHistoricalTrades),
      supportsMbo: hasMbo,
      isMultiVenue,
      fallbackMinVolume: spec.fallbackMinVolume,
      reason: hasQualifyingStream
        ? `${providerMap[key]} execution feed active (${spec.unitLabel}, x${spec.contractMultiplier}).`
        : `${providerMap[key]} requires a licensed CME Globex / OPRA execution tape; price-only quotes are not converted into synthetic Big Trades.`,
    };
  }

  // 5. FX Pairs (EURUSD / GBPUSD)
  if (key === 'EURUSD' || key === 'GBPUSD') {
    const isQuoteOnlyAdapter = ex === 'mt5' || ex === 'goldprice_dev';
    if (isQuoteOnlyAdapter) {
      return {
        instrument: spec.canonicalSymbol,
        canonicalSymbol: spec.canonicalSymbol,
        providerId: ex,
        providerLabel: `${ex.toUpperCase()} OTC FX (Quote Only)`,
        unitLabel: spec.unitLabel,
        contractMultiplier: 1,
        status: 'UNAVAILABLE',
        supportsBigTrades: false,
        supportsHistoricalTrades: false,
        supportsMbo: false,
        isMultiVenue: false,
        fallbackMinVolume: spec.fallbackMinVolume,
        reason: 'OTC FX provider supplies bid/ask quotes only; genuine executed trade tape unavailable.',
      };
    }
    const providerLabel =
      ex === 'bybit'
        ? `Bybit ${key === 'EURUSD' ? 'EURUSDT' : 'GBPUSDT'} Spot Tape`
        : `Binance ${key === 'EURUSD' ? 'EURUSDT' : 'GBPUSDT'} Spot Tape`;
    return {
      instrument: spec.canonicalSymbol,
      canonicalSymbol: spec.canonicalSymbol,
      providerId: ex,
      providerLabel,
      unitLabel: spec.unitLabel,
      contractMultiplier: 1,
      status: observed?.hasEstimatedAggressor ? 'ESTIMATED AGGRESSOR SIDE' : 'PARTIAL HISTORICAL TRADE DATA',
      supportsBigTrades: true,
      supportsHistoricalTrades: true,
      supportsMbo: hasMbo,
      isMultiVenue,
      fallbackMinVolume: spec.fallbackMinVolume,
      reason: `Using genuine exchange proxy trade tape (${providerLabel}). MBO order-level feed unavailable.`,
    };
  }

  // 6. Verified Crypto Streams (BTCUSDT, ETHUSDT, SOLUSDT, BNBUSDT, or custom)
  const exchangeTitle = ex === 'bybit' ? 'Bybit' : ex === 'binance' ? 'Binance' : ex.toUpperCase();
  const status: BigTradeAvailabilityStatus = observed?.hasEstimatedAggressor
    ? 'ESTIMATED AGGRESSOR SIDE'
    : 'VERIFIED TRADE DATA';

  return {
    instrument: spec.canonicalSymbol,
    canonicalSymbol: spec.canonicalSymbol,
    providerId: ex,
    providerLabel: isMultiVenue ? `Aggregated Multi-Venue (${exchangeTitle}+)` : `${exchangeTitle} ${spec.canonicalSymbol}`,
    unitLabel: spec.unitLabel,
    contractMultiplier: spec.contractMultiplier,
    status,
    supportsBigTrades: true,
    supportsHistoricalTrades: ex === 'binance' || ex === 'bybit',
    supportsMbo: hasMbo,
    isMultiVenue,
    fallbackMinVolume: spec.fallbackMinVolume,
    reason: hasMbo
      ? 'Full trade execution + MBO order-level stream active.'
      : `Verified exchange execution tape & historical aggTrades via ${exchangeTitle}. MBO order-level mode unavailable (Level 2 MBP feed only).`,
  };
}

export function isAcceptedTradeQuality(q?: MarketTradeDataQuality): boolean {
  return q !== 'quote_tick_only' && q !== 'unavailable';
}
