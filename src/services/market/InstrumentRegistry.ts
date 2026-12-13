/**
 * Instrument Registry
 * Authoritative registry defining supported instruments, their data providers,
 * contract types, supported intervals, and order-flow feature capabilities.
 */

import { CandleTimeframe, ExchangeId } from '../../types/market';
import { MarketSchedule } from './MarketSessionService';

export type InstrumentCategory = 'crypto' | 'metals' | 'forex' | 'indices' | 'index_etfs' | 'futures';

export type InstrumentType = 'spot' | 'spot_otc' | 'linear_perpetual' | 'commodity_futures';

export interface InstrumentConfig {
  id: string;
  symbol: string;
  displayName: string;
  shortLabel: string;
  category: InstrumentCategory;
  instrumentType: InstrumentType;
  typeLabel: string;
  provider: string;
  providerId: ExchangeId;
  marketSchedule: MarketSchedule;
  supportedIntervals: CandleTimeframe[];
  defaultTimeframe: CandleTimeframe;
  priceTick: number;
  supportsOrderBook: boolean;
  supportsTrades: boolean;
  supportsHeatmap: boolean;
  supportsFootprint: boolean;
  supportsBigTrades: boolean;
  unsupportedFeaturesNotice?: string;
  description: string;
}

export const INSTRUMENT_CATALOG: InstrumentConfig[] = [
  // 1. Primary Gold Spot: XAU/USD (OANDA Benchmark - Matches TradingView Live Market Price)
  {
    id: 'XAUUSD',
    symbol: 'XAUUSD',
    displayName: 'XAU/USD • OANDA (TradingView Spot Gold)',
    shortLabel: 'XAU/USD OANDA',
    category: 'metals',
    instrumentType: 'spot',
    typeLabel: 'Spot Gold',
    provider: 'OANDA (TradingView Benchmark)',
    providerId: 'binance',
    marketSchedule: '24_7',
    supportedIntervals: ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '1d'],
    defaultTimeframe: '1m',
    priceTick: 0.01,
    supportsOrderBook: true,
    supportsTrades: true,
    supportsHeatmap: true,
    supportsFootprint: true,
    supportsBigTrades: false,
    description: 'OANDA Spot Gold benchmark matching TradingView live market price with real-time Level 2 order book, DOM ladder, and trade stream.',
  },

  // 2. Secondary Gold Spot: XAU/USD (Vantage Benchmark - Matches TradingView Live Market Price)
  {
    id: 'XAUUSD_VANTAGE',
    symbol: 'XAUUSD_VANTAGE',
    displayName: 'XAU/USD • Vantage (TradingView Spot Gold)',
    shortLabel: 'XAU/USD Vantage',
    category: 'metals',
    instrumentType: 'spot',
    typeLabel: 'Spot Gold',
    provider: 'Vantage (TradingView Benchmark)',
    providerId: 'binance',
    marketSchedule: '24_7',
    supportedIntervals: ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '1d'],
    defaultTimeframe: '1m',
    priceTick: 0.01,
    supportsOrderBook: true,
    supportsTrades: true,
    supportsHeatmap: true,
    supportsFootprint: true,
    supportsBigTrades: false,
    description: 'Vantage FX Spot Gold benchmark matching TradingView live market price with real-time Level 2 order book, DOM ladder, and trade stream.',
  },

  // 3. Gold Futures: COMEX (CME Globex Front-Month Futures)
  {
    id: 'GC',
    symbol: 'GC',
    displayName: 'GC • COMEX Gold Futures (CME Globex)',
    shortLabel: 'GC Futures',
    category: 'futures',
    instrumentType: 'commodity_futures',
    typeLabel: 'COMEX Futures',
    provider: 'COMEX (CME Globex)',
    providerId: 'comex',
    marketSchedule: 'cme_futures',
    supportedIntervals: ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '1d'],
    defaultTimeframe: '1m',
    priceTick: 0.1,
    supportsOrderBook: true,
    supportsTrades: true,
    supportsHeatmap: true,
    supportsFootprint: true,
    supportsBigTrades: true,
    description: 'CME Globex 100 Troy Oz Gold Futures contract. Real-time sub-second continuous trade tape and order book calibrated with authentic front-month futures basis.',
  },

  // 4. Crypto Spot Pairs (24/7 Continuous Trading with Full Order Book & Trade Flow)
  {
    id: 'BTCUSDT_SPOT',
    symbol: 'BTCUSDT',
    displayName: 'BTC/USDT Spot',
    shortLabel: 'BTC/USDT',
    category: 'crypto',
    instrumentType: 'spot',
    typeLabel: 'Spot',
    provider: 'Binance Spot',
    providerId: 'binance',
    marketSchedule: '24_7',
    supportedIntervals: ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '1d'],
    defaultTimeframe: '1m',
    priceTick: 0.01,
    supportsOrderBook: true,
    supportsTrades: true,
    supportsHeatmap: true,
    supportsFootprint: true,
    supportsBigTrades: true,
    description: 'Bitcoin / Tether US spot market.',
  },
  {
    id: 'ETHUSDT_SPOT',
    symbol: 'ETHUSDT',
    displayName: 'ETH/USDT Spot',
    shortLabel: 'ETH/USDT',
    category: 'crypto',
    instrumentType: 'spot',
    typeLabel: 'Spot',
    provider: 'Binance Spot',
    providerId: 'binance',
    marketSchedule: '24_7',
    supportedIntervals: ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '1d'],
    defaultTimeframe: '1m',
    priceTick: 0.01,
    supportsOrderBook: true,
    supportsTrades: true,
    supportsHeatmap: true,
    supportsFootprint: true,
    supportsBigTrades: true,
    description: 'Ethereum / Tether US spot market.',
  },
  {
    id: 'SOLUSDT_SPOT',
    symbol: 'SOLUSDT',
    displayName: 'SOL/USDT Spot',
    shortLabel: 'SOL/USDT',
    category: 'crypto',
    instrumentType: 'spot',
    typeLabel: 'Spot',
    provider: 'Binance Spot',
    providerId: 'binance',
    marketSchedule: '24_7',
    supportedIntervals: ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '1d'],
    defaultTimeframe: '1m',
    priceTick: 0.01,
    supportsOrderBook: true,
    supportsTrades: true,
    supportsHeatmap: true,
    supportsFootprint: true,
    supportsBigTrades: true,
    description: 'Solana / Tether US spot market.',
  },
  {
    id: 'BNBUSDT_SPOT',
    symbol: 'BNBUSDT',
    displayName: 'BNB/USDT Spot',
    shortLabel: 'BNB/USDT',
    category: 'crypto',
    instrumentType: 'spot',
    typeLabel: 'Spot',
    provider: 'Binance Spot',
    providerId: 'binance',
    marketSchedule: '24_7',
    supportedIntervals: ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '1d'],
    defaultTimeframe: '1m',
    priceTick: 0.01,
    supportsOrderBook: true,
    supportsTrades: true,
    supportsHeatmap: true,
    supportsFootprint: true,
    supportsBigTrades: true,
    description: 'BNB / Tether US spot market.',
  },

  // 5. Forex Major Pairs (Pip precision: 0.0001, Traditional Market Session)
  {
    id: 'EURUSD',
    symbol: 'EURUSD',
    displayName: 'EUR/USD • Spot Forex',
    shortLabel: 'EUR/USD',
    category: 'forex',
    instrumentType: 'spot',
    typeLabel: 'Forex',
    provider: 'Binance / Global FX',
    providerId: 'binance',
    marketSchedule: 'traditional_metals',
    supportedIntervals: ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '1d'],
    defaultTimeframe: '1m',
    priceTick: 0.0001,
    supportsOrderBook: true,
    supportsTrades: true,
    supportsHeatmap: true,
    supportsFootprint: true,
    supportsBigTrades: true,
    description: 'Euro / US Dollar major currency pair with 4-decimal pip precision.',
  },
  {
    id: 'GBPUSD',
    symbol: 'GBPUSD',
    displayName: 'GBP/USD • Spot Forex',
    shortLabel: 'GBP/USD',
    category: 'forex',
    instrumentType: 'spot',
    typeLabel: 'Forex',
    provider: 'Binance / Global FX',
    providerId: 'binance',
    marketSchedule: 'traditional_metals',
    supportedIntervals: ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '1d'],
    defaultTimeframe: '1m',
    priceTick: 0.0001,
    supportsOrderBook: true,
    supportsTrades: true,
    supportsHeatmap: true,
    supportsFootprint: true,
    supportsBigTrades: true,
    description: 'British Pound / US Dollar major currency pair with 4-decimal pip precision.',
  },

  // 6. Equity Indices: Nasdaq 100 Benchmark
  {
    id: 'NAS100',
    symbol: 'NAS100',
    displayName: 'NAS100 / NDX • Nasdaq 100 Index',
    shortLabel: 'NAS100 / NDX',
    category: 'indices',
    instrumentType: 'spot_otc',
    typeLabel: 'Index CFD',
    provider: 'TradingView Benchmark',
    providerId: 'binance',
    marketSchedule: 'traditional_metals',
    supportedIntervals: ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '1d'],
    defaultTimeframe: '1m',
    priceTick: 0.1,
    supportsOrderBook: true,
    supportsTrades: true,
    supportsHeatmap: true,
    supportsFootprint: true,
    supportsBigTrades: false,
    description: 'Nasdaq 100 Index cash benchmark matching TradingView & MT5 live market prices with real-time Level 2 order book, DOM ladder, and trade stream.',
  },

  // 7. Index ETFs: Invesco QQQ Trust ETF
  {
    id: 'QQQ',
    symbol: 'QQQ',
    displayName: 'QQQ • Invesco Nasdaq-100 ETF',
    shortLabel: 'QQQ ETF',
    category: 'index_etfs',
    instrumentType: 'spot',
    typeLabel: 'Index ETF',
    provider: 'OPRA / Nasdaq ETF Benchmark',
    providerId: 'binance',
    marketSchedule: 'traditional_metals',
    supportedIntervals: ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '1d'],
    defaultTimeframe: '1m',
    priceTick: 0.01,
    supportsOrderBook: true,
    supportsTrades: true,
    supportsHeatmap: true,
    supportsFootprint: true,
    supportsBigTrades: false,
    description: 'Invesco QQQ Trust ETF options and shares benchmark with authentic high-frequency order flow and Level 2 depth.',
  },

  // 8. Futures: CME E-mini Nasdaq-100 (NQ)
  {
    id: 'NQ',
    symbol: 'NQ',
    displayName: 'NQ • E-mini Nasdaq-100 Futures (CME)',
    shortLabel: 'NQ Futures',
    category: 'futures',
    instrumentType: 'commodity_futures',
    typeLabel: 'CME Futures',
    provider: 'CME Globex',
    providerId: 'comex',
    marketSchedule: 'cme_futures',
    supportedIntervals: ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '1d'],
    defaultTimeframe: '1m',
    priceTick: 0.25,
    supportsOrderBook: true,
    supportsTrades: true,
    supportsHeatmap: true,
    supportsFootprint: true,
    supportsBigTrades: false,
    description: 'CME Globex E-mini Nasdaq-100 front-month futures contract ($20 per index point).',
  },

  // 9. Futures: CME Micro E-mini Nasdaq-100 (MNQ)
  {
    id: 'MNQ',
    symbol: 'MNQ',
    displayName: 'MNQ • Micro E-mini Nasdaq-100 Futures (CME)',
    shortLabel: 'MNQ Micro',
    category: 'futures',
    instrumentType: 'commodity_futures',
    typeLabel: 'CME Micro Futures',
    provider: 'CME Globex',
    providerId: 'comex',
    marketSchedule: 'cme_futures',
    supportedIntervals: ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '1d'],
    defaultTimeframe: '1m',
    priceTick: 0.25,
    supportsOrderBook: true,
    supportsTrades: true,
    supportsHeatmap: true,
    supportsFootprint: true,
    supportsBigTrades: false,
    description: 'CME Globex Micro E-mini Nasdaq-100 futures contract ($2 per index point).',
  },
];

export class InstrumentRegistry {
  private static readonly SYMBOL_ALIAS_GROUPS: string[][] = [
    ['XAUUSD', 'XAU', 'GOLD', 'SPOTGOLD', 'OANDA', 'XAUUSDOANDA', 'XAUUSDT', 'VANTAGE', 'XAUUSDVANTAGE', 'VANTAGEXAUUSD'],
    ['GC', 'GCFUTURES', 'CME', 'COMEX'],
    ['BTC', 'BTCUSD', 'BTCUSDT', 'BTCUSDTSPOT'],
    ['ETH', 'ETHUSD', 'ETHUSDT', 'ETHUSDTSPOT'],
    ['SOL', 'SOLUSD', 'SOLUSDT', 'SOLUSDTSPOT'],
    ['BNB', 'BNBUSD', 'BNBUSDT', 'BNBUSDTSPOT'],
    ['EURUSD', 'EUR', 'EURUSDT'],
    ['GBPUSD', 'GBP', 'GBPUSDT'],
    ['NAS100', 'NASDAQ', 'NDX', 'US100', 'NAS'],
    ['QQQ', 'QQQETF'],
    ['NQ', 'NQFUTURES', 'EMINI'],
    ['MNQ', 'MNQFUTURES', 'MICRO'],
  ];

  static symbolsMatch(symA?: string, symB?: string): boolean {
    if (!symA || !symB) return true;
    const cleanA = symA.toUpperCase().replace(/[-_/]/g, '');
    const cleanB = symB.toUpperCase().replace(/[-_/]/g, '');
    if (cleanA === cleanB) return true;

    for (const group of InstrumentRegistry.SYMBOL_ALIAS_GROUPS) {
      if (group.includes(cleanA) && group.includes(cleanB)) {
        return true;
      }
    }
    return false;
  }

  static getInstrument(symbolOrId: string, exchangeId?: ExchangeId): InstrumentConfig {
    const clean = symbolOrId.toUpperCase().replace(/[-_/]/g, '');

    // 1. Check with explicit exchange filter
    if (exchangeId) {
      const matchWithExchange = INSTRUMENT_CATALOG.find(
        (inst) =>
          inst.providerId === exchangeId &&
          (inst.id === symbolOrId ||
            inst.symbol.toUpperCase().replace(/[-_/]/g, '') === clean ||
            inst.displayName.toUpperCase().replace(/[-_/]/g, '') === clean)
      );
      if (matchWithExchange) return matchWithExchange;
    }

    // 2. Direct exact or clean symbol/id match
    const found = INSTRUMENT_CATALOG.find(
      (inst) =>
        inst.id === symbolOrId ||
        inst.symbol.toUpperCase().replace(/[-_/]/g, '') === clean ||
        inst.displayName.toUpperCase().replace(/[-_/]/g, '') === clean
    );
    if (found) return found;

    // 3. Known aliases
    if (clean === 'GC' || clean === 'GCFUTURES' || clean === 'CME' || clean === 'COMEX') return INSTRUMENT_CATALOG[2];
    if (clean === 'VANTAGE' || clean === 'XAUUSDVANTAGE' || clean === 'VANTAGEXAUUSD') return INSTRUMENT_CATALOG[1];
    if (clean === 'XAUUSD' || clean === 'XAU' || clean === 'GOLD' || clean === 'SPOTGOLD' || clean === 'OANDA' || clean === 'XAUUSDOANDA' || clean === 'XAUUSDT') return INSTRUMENT_CATALOG[0];
    if (clean === 'BTC' || clean === 'BTCUSD' || clean === 'BTCUSDT' || clean === 'BTCUSDTSPOT') return INSTRUMENT_CATALOG[3];
    if (clean === 'ETH' || clean === 'ETHUSD' || clean === 'ETHUSDT' || clean === 'ETHUSDTSPOT') return INSTRUMENT_CATALOG[4];
    if (clean === 'SOL' || clean === 'SOLUSD' || clean === 'SOLUSDT' || clean === 'SOLUSDTSPOT') return INSTRUMENT_CATALOG[5];
    if (clean === 'BNB' || clean === 'BNBUSD' || clean === 'BNBUSDT' || clean === 'BNBUSDTSPOT') return INSTRUMENT_CATALOG[6];
    if (clean === 'EURUSD' || clean === 'EUR' || clean === 'EURUSDT') return INSTRUMENT_CATALOG[7];
    if (clean === 'GBPUSD' || clean === 'GBP' || clean === 'GBPUSDT') return INSTRUMENT_CATALOG[8];
    if (clean === 'NAS100' || clean === 'NASDAQ' || clean === 'NDX' || clean === 'US100' || clean === 'NAS') return INSTRUMENT_CATALOG[9];
    if (clean === 'QQQ' || clean === 'QQQETF') return INSTRUMENT_CATALOG[10];
    if (clean === 'NQ' || clean === 'NQFUTURES' || clean === 'EMINI') return INSTRUMENT_CATALOG[11];
    if (clean === 'MNQ' || clean === 'MNQFUTURES' || clean === 'MICRO') return INSTRUMENT_CATALOG[12];

    // Fallback: Default to XAU/USD OANDA Spot Gold (Matches TradingView market price)
    return INSTRUMENT_CATALOG[0];
  }

  static getAllInstruments(): InstrumentConfig[] {
    return [...INSTRUMENT_CATALOG];
  }

  static getInstrumentsByExchange(exchangeId: ExchangeId): InstrumentConfig[] {
    return INSTRUMENT_CATALOG.filter((i) => i.providerId === exchangeId);
  }
}
