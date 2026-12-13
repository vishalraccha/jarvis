/**
 * JARVIS Macroeconomic Indicator Knowledge Base & Instrument Relevance Mapper
 * Shared canonical domain logic for interpreting indicators honestly in context,
 * classifying categories/polarities, converting UTC -> presentation timezone,
 * and mapping currency releases to JARVIS instruments.
 */

import type {
  EconomicEvent,
  EconomicEventCategory,
  EconomicImpactLevel,
  EconomicPolarity,
  EventExplanation,
  InstrumentImpactAssessment,
} from '../../types/news.js';

export const COUNTRY_NAME_MAP: Record<string, string> = {
  US: 'United States',
  EU: 'Euro Area',
  DE: 'Germany',
  FR: 'France',
  IT: 'Italy',
  ES: 'Spain',
  GB: 'United Kingdom',
  UK: 'United Kingdom',
  JP: 'Japan',
  AU: 'Australia',
  NZ: 'New Zealand',
  CA: 'Canada',
  CH: 'Switzerland',
  CN: 'China',
  IN: 'India',
  KR: 'South Korea',
  SG: 'Singapore',
  HK: 'Hong Kong',
  BR: 'Brazil',
  MX: 'Mexico',
  TR: 'Turkey',
  ZA: 'South Africa',
  IL: 'Israel',
  SE: 'Sweden',
  NO: 'Norway',
  DK: 'Denmark',
  PL: 'Poland',
  CZ: 'Czech Republic',
  HU: 'Hungary',
  RO: 'Romania',
  RU: 'Russia',
  ID: 'Indonesia',
  TH: 'Thailand',
  MY: 'Malaysia',
  PH: 'Philippines',
  AE: 'United Arab Emirates',
  SA: 'Saudi Arabia',
};

export const SUPPORTED_DISPLAY_TIMEZONES = [
  { id: 'Asia/Kolkata', label: 'Asia/Kolkata (IST, UTC+5:30)' },
  { id: 'UTC', label: 'UTC (Coordinated Universal Time)' },
  { id: 'America/New_York', label: 'America/New_York (ET)' },
  { id: 'Europe/London', label: 'Europe/London (UK)' },
  { id: 'Europe/Frankfurt', label: 'Europe/Berlin (CET)' },
  { id: 'Asia/Tokyo', label: 'Asia/Tokyo (JST)' },
  { id: 'Asia/Singapore', label: 'Asia/Singapore (SGT)' },
  { id: 'Australia/Sydney', label: 'Australia/Sydney (AEST)' },
  { id: 'Asia/Dubai', label: 'Asia/Dubai (GST)' },
];

export function classifyEventCategory(
  title: string,
  sector?: string | null,
  rawType?: string | null
): EconomicEventCategory {
  const t = (title || '').toLowerCase();
  const s = (sector || '').toLowerCase();
  const rt = (rawType || '').toLowerCase();

  if (rt.includes('holiday') || t.includes('holiday') || t.includes('bank holiday') || t.includes('day off')) {
    return 'holidays';
  }
  if (
    t.includes('interest rate') ||
    t.includes('rate decision') ||
    t.includes('refinancing rate') ||
    t.includes('bank rate') ||
    t.includes('cash rate') ||
    t.includes('policy rate') ||
    t.includes('fomc statement') ||
    t.includes('fomc economic projections')
  ) {
    return 'interest_rates';
  }
  if (
    t.includes('fomc') ||
    t.includes('ecb ') ||
    t.includes('boe ') ||
    t.includes('boj ') ||
    t.includes('rba ') ||
    t.includes('rbnz') ||
    t.includes('boc ') ||
    t.includes('snb ') ||
    t.includes('central bank') ||
    t.includes('minutes') ||
    t.includes('monetary policy')
  ) {
    if (t.includes('speech') || t.includes('speaks') || t.includes('testif') || t.includes('conference') || t.includes('press')) {
      return 'speeches';
    }
    return 'central_bank';
  }
  if (t.includes('speech') || t.includes('speaks') || t.includes('testifies') || t.includes('summit') || t.includes('remarks')) {
    return 'speeches';
  }
  if (
    t.includes('cpi') ||
    t.includes('pce') ||
    t.includes('ppi') ||
    t.includes('inflation') ||
    t.includes('price index') ||
    t.includes('deflator') ||
    s === 'prices'
  ) {
    return 'inflation';
  }
  if (
    t.includes('non-farm') ||
    t.includes('nonfarm') ||
    t.includes('payroll') ||
    t.includes('unemployment') ||
    t.includes('jobless') ||
    t.includes('employment') ||
    t.includes('adp') ||
    t.includes('jolts') ||
    t.includes('earnings') ||
    t.includes('wage') ||
    s === 'jobs'
  ) {
    return 'employment';
  }
  if (t.includes('gdp') || t.includes('gross domestic') || s === 'gdp') {
    return 'gdp';
  }
  if (t.includes('pmi') || t.includes('purchasing managers')) {
    return 'pmi';
  }
  if (t.includes('retail sales')) {
    return 'retail_sales';
  }
  if (
    t.includes('manufacturing') ||
    t.includes('industrial production') ||
    t.includes('durable goods') ||
    t.includes('factory orders') ||
    t.includes('empire state') ||
    t.includes('philly fed')
  ) {
    return 'manufacturing';
  }
  if (
    t.includes('consumer confidence') ||
    t.includes('consumer sentiment') ||
    t.includes('michigan') ||
    t.includes('zew') ||
    t.includes('ifo') ||
    s === 'consumer'
  ) {
    return 'consumer_confidence';
  }
  if (t.includes('auction') || t.includes('bond') || t.includes('note') || t.includes('bill')) {
    return 'auctions';
  }
  if (s === 'trade' || t.includes('trade balance') || t.includes('exports') || t.includes('imports')) {
    return 'trade';
  }
  if (s === 'housing' || t.includes('housing') || t.includes('building permits') || t.includes('home sales')) {
    return 'housing';
  }
  return 'other';
}

export function determineEconomicPolarity(
  title: string,
  category: EconomicEventCategory
): EconomicPolarity {
  const t = (title || '').toLowerCase();
  if (category === 'holidays' || category === 'speeches' || category === 'auctions') {
    return 'neutral_event';
  }
  if (category === 'interest_rates' || category === 'central_bank') {
    return 'central_bank_decision';
  }
  if (category === 'inflation') {
    return 'pro_hawkish_inflation';
  }
  if (
    t.includes('unemployment') ||
    t.includes('jobless') ||
    t.includes('claimant') ||
    t.includes('layoff')
  ) {
    return 'inverse_unemployment';
  }
  if (t.includes('trade balance') || t.includes('current account')) {
    return 'pro_currency';
  }
  return 'pro_currency';
}

export function buildEventExplanation(ev: Pick<EconomicEvent, 'title' | 'currency' | 'countryName' | 'category' | 'impact' | 'officialSource'>): EventExplanation {
  const ccy = ev.currency || 'USD';
  const polarity = determineEconomicPolarity(ev.title, ev.category);
  const t = ev.title.toLowerCase();

  if (ev.category === 'inflation') {
    const isCore = t.includes('core');
    return {
      measures: `${ev.title} measures the rate of change in prices paid for consumer or producer goods and services${isCore ? ' excluding volatile food and energy components' : ''} in ${ev.countryName}.`,
      whyTradersCare: `Central banks target price stability directly. Sticky or re-accelerating inflation alters rate-cut/hike expectations, repricing ${ccy} sovereign yields, FX pairs, Gold, and equity valuation multiples simultaneously.`,
      higherThanForecast: `Higher than forecast suggests hotter underlying inflation. Markets frequently price a more hawkish ${ccy} central bank stance (higher-for-longer yields), which tends to support ${ccy} while pressuring non-yielding assets (Gold) and rate-sensitive Nasdaq growth equities—unless stagflation fears dominate.`,
      lowerThanForecast: `Lower than forecast indicates disinflationary relief, easing central bank tightening pressure. This typically softens ${ccy} yields and can boost risk assets (Nasdaq, Crypto) and Gold if real yields drop.`,
      monetaryPolicyContext: `Note: Inflation prints are nuanced—moderate disinflation often sparks risk-on rallies, whereas extreme upside surprises can cause simultaneous bond selloffs and risk-off liquidity sweeps.`,
      polarity,
      currencyEffectLabel: `Higher print = Hawkish ${ccy} bias (Yield-driven)`,
    };
  }

  if (ev.category === 'employment') {
    if (polarity === 'inverse_unemployment') {
      return {
        measures: `${ev.title} tracks the number of unemployed individuals or new unemployment insurance filings in ${ev.countryName}.`,
        whyTradersCare: `Labor market slack directly affects wage growth and consumer demand, serving as a leading input into central bank policy.`,
        higherThanForecast: `Higher than forecast signals labor market softening/rising slack. Generally negative for ${ccy} as markets price earlier policy easing, though sharp recession spikes can trigger broader risk-off volatility.`,
        lowerThanForecast: `Lower than forecast points to a resilient, tight labor market, supporting consumer spending and reinforcing ${ccy} yield support.`,
        monetaryPolicyContext: `Interpreted alongside wage growth and inflation: tight labor keeps policy restrictive; rising unemployment shifts focus toward growth support.`,
        polarity,
        currencyEffectLabel: `Higher print = Labor slack (Dovish / Weak ${ccy})`,
      };
    }

    return {
      measures: `${ev.title} gauges net job creation, payroll expansion, or labor compensation across ${ev.countryName}.`,
      whyTradersCare: `Employment strength drives household income, GDP momentum, and central bank maximum-employment mandates.`,
      higherThanForecast: `Stronger than expected hiring indicates healthy economic demand and lowers urgency for rate cuts, typically supporting ${ccy}. Risk assets may react cautiously if strong payrolls push sovereign yields sharply higher.`,
      lowerThanForecast: `Weaker than expected job growth increases odds of dovish central bank guidance, weighing on ${ccy} while often supporting Gold and duration-sensitive assets unless recession panic sets in.`,
      monetaryPolicyContext: `Dual-mandate interpretation: in an inflation-fighting regime, "too hot" payrolls can pressure equities via higher yields.`,
      polarity,
      currencyEffectLabel: `Higher print = Economic strength / Hawkish ${ccy}`,
    };
  }

  if (ev.category === 'interest_rates' || ev.category === 'central_bank') {
    return {
      measures: `${ev.title} communicates the official policy interest rate decision, balance-sheet stance, or forward guidance from ${ev.officialSource || `${ev.countryName} Central Bank`}.`,
      whyTradersCare: `Policy rates anchor the entire risk-free yield curve, FX carry differentials, and global liquidity conditions.`,
      higherThanForecast: `A higher rate decision or hawkish statement/dot-plot surprises tightening expectations upward—usually bullish ${ccy} and bearish for Gold/Nasdaq in the initial repricing window.`,
      lowerThanForecast: `A lower rate or dovish forward guidance compresses front-end yields—tending to weaken ${ccy} and lift Gold, Nasdaq, and risk assets.`,
      monetaryPolicyContext: `Headline rate alone is rarely the whole story: forward guidance, vote splits, and press-conference Q&A frequently reverse the initial algorithm spike.`,
      polarity,
      currencyEffectLabel: `Hawkish guidance = ${ccy} positive | Dovish = ${ccy} negative`,
    };
  }

  if (ev.category === 'speeches') {
    return {
      measures: `Scheduled remarks or testimony (${ev.title}) by monetary policymakers or government officials in ${ev.countryName}.`,
      whyTradersCare: `Prepared texts and live Q&A frequently signal shifts in rate-path consensus before official meetings.`,
      higherThanForecast: `Hawkish tone pushing back against rate cuts tends to lift ${ccy} yields and weigh on duration-heavy indices.`,
      lowerThanForecast: `Dovish tone acknowledging cooling inflation or growth risks tends to soften ${ccy} and support risk appetite.`,
      monetaryPolicyContext: `Unscripted volatility risk: live Q&A headlines can hit tape irregularly without fixed numeric forecasts.`,
      polarity,
      currencyEffectLabel: `Two-sided headline & tone risk`,
    };
  }

  if (ev.category === 'gdp' || ev.category === 'retail_sales' || ev.category === 'pmi' || ev.category === 'manufacturing' || ev.category === 'consumer_confidence') {
    return {
      measures: `${ev.title} measures real economic activity, business purchasing conditions, consumer demand, or sentiment in ${ev.countryName}.`,
      whyTradersCare: `Leading activity gauges help markets price recession risk, corporate earnings growth, and central bank room to stay restrictive.`,
      higherThanForecast: `Beats expectations, signaling firmer economic expansion in ${ev.countryName}. Generally supportive for ${ccy} and cyclical risk assets unless overheating revives rate-hike fears.`,
      lowerThanForecast: `Misses expectations, indicating moderating demand. Often weighs on ${ccy} and strengthens expectations for accommodative policy.`,
      monetaryPolicyContext: `Context matters: PMIs near the 50 expansion/contraction threshold carry extra inflection sensitivity.`,
      polarity,
      currencyEffectLabel: `Higher print = Growth expansion (${ccy} supportive)`,
    };
  }

  if (ev.category === 'holidays') {
    return {
      measures: `${ev.title} marks a market or banking holiday in ${ev.countryName}.`,
      whyTradersCare: `Reduced institutional desk participation lowers order-book depth, widens spreads, and increases the risk of erratic liquidity gaps.`,
      higherThanForecast: `N/A — Market liquidity closure.`,
      lowerThanForecast: `N/A — Watch for thin order-book conditions and widened spreads.`,
      monetaryPolicyContext: `Avoid relying on thin-holiday breakouts without confirming full-session participation.`,
      polarity: 'neutral_event',
      currencyEffectLabel: `Thinned ${ccy} session liquidity`,
    };
  }

  return {
    measures: `${ev.title} reports official macroeconomic or financial conditions for ${ev.countryName} (${ccy}).`,
    whyTradersCare: `Tracks domestic economic health and external balances that feed into ${ccy} monetary policy and FX valuation.`,
    higherThanForecast: `Above-consensus print generally signals stronger domestic conditions or firmer price/activity momentum for ${ccy}.`,
    lowerThanForecast: `Below-consensus print signals softer momentum relative to market expectations.`,
    monetaryPolicyContext: `Always evaluate alongside prevailing yield curve direction and higher-impact macro releases.`,
    polarity,
    currencyEffectLabel: `Standard macro surprise sensitivity for ${ccy}`,
  };
}

export function normalizeInstrumentKey(sym: string): string {
  const s = (sym || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (s === 'XAUUSDVANTAGE') return 'XAUUSD';
  if (s === 'XAUUSDT' || s === 'PAXGUSDT' || s === 'GOLD') return 'XAUUSD';
  if (s === 'NASDAQ' || s === 'US100') return 'NAS100';
  if (s === 'BTC') return 'BTCUSDT';
  if (s === 'ETH') return 'ETHUSDT';
  if (s === 'SOL') return 'SOLUSDT';
  if (s === 'BNB') return 'BNBUSDT';
  return s;
}

/**
 * Maps an economic event's currency, category, and impact level to each affected JARVIS instrument
 * with instrument-specific rationale and relevance score (0-100). Never assigns identical impact blindly.
 */
export function computeInstrumentImpacts(
  ev: Pick<EconomicEvent, 'currency' | 'category' | 'impact'> & { title?: string },
  historicalSamplesBySymbol?: Record<string, { count: number; avgAbsMovePct: number | null }>
): InstrumentImpactAssessment[] {
  const ccy = (ev.currency || '').toUpperCase();
  const impScore = ev.impact === 'high' ? 1.0 : ev.impact === 'medium' ? 0.68 : ev.impact === 'low' ? 0.36 : 0.25;
  const isUsd = ccy === 'USD';
  const isEur = ccy === 'EUR';
  const isGbp = ccy === 'GBP';
  const isJpy = ccy === 'JPY';
  const isCny = ccy === 'CNY';

  const isRateOrInflationOrJobs =
    ev.category === 'inflation' ||
    ev.category === 'interest_rates' ||
    ev.category === 'central_bank' ||
    ev.category === 'employment' ||
    ev.category === 'gdp';

  const candidates: Array<{
    symbol: string;
    displayName: string;
    baseRelevance: number;
    sensitivityDirection: 'POSITIVE' | 'INVERSE' | 'VOLATILITY_TWO_SIDED';
    rationale: string;
  }> = [];

  if (isUsd) {
    candidates.push(
      {
        symbol: 'XAUUSD',
        displayName: 'XAU/USD Spot Gold',
        baseRelevance: isRateOrInflationOrJobs ? 96 : 74,
        sensitivityDirection: ev.category === 'speeches' || ev.category === 'central_bank' ? 'VOLATILITY_TWO_SIDED' : 'INVERSE',
        rationale: isRateOrInflationOrJobs
          ? 'Gold prices inversely against US real yields and USD dollar strength around inflation, labor, and FOMC releases.'
          : 'Secondary USD liquidity and Treasury yield spillover affects spot Gold pricing.',
      },
      {
        symbol: 'GC',
        displayName: 'COMEX Gold Futures (GC)',
        baseRelevance: isRateOrInflationOrJobs ? 94 : 70,
        sensitivityDirection: ev.category === 'speeches' ? 'VOLATILITY_TWO_SIDED' : 'INVERSE',
        rationale: 'CME COMEX Gold futures attract immediate institutional futures hedging on USD rate/inflation prints.',
      },
      {
        symbol: 'EURUSD',
        displayName: 'EUR/USD Forex',
        baseRelevance: 92,
        sensitivityDirection: ev.category === 'speeches' ? 'VOLATILITY_TWO_SIDED' : 'INVERSE',
        rationale: 'Direct USD quote currency exposure; stronger USD data depresses EUR/USD via US-German yield spread widening.',
      },
      {
        symbol: 'GBPUSD',
        displayName: 'GBP/USD Forex',
        baseRelevance: 89,
        sensitivityDirection: ev.category === 'speeches' ? 'VOLATILITY_TWO_SIDED' : 'INVERSE',
        rationale: 'Direct USD quote exposure; sensitive to US Treasury front-end repricing relative to UK Gilt yields.',
      },
      {
        symbol: 'NAS100',
        displayName: 'NAS100 / NDX Index',
        baseRelevance: isRateOrInflationOrJobs ? 93 : 72,
        sensitivityDirection: 'VOLATILITY_TWO_SIDED',
        rationale: 'Long-duration tech cash flows react sharply to US inflation/Fed policy; hotter inflation can weigh via higher yields.',
      },
      {
        symbol: 'NQ',
        displayName: 'NQ E-mini Nasdaq Futures',
        baseRelevance: isRateOrInflationOrJobs ? 91 : 70,
        sensitivityDirection: 'VOLATILITY_TWO_SIDED',
        rationale: 'CME E-mini ($20/pt) reflects institutional pre-market and cash-open equity index repricing around US macro.',
      },
      {
        symbol: 'MNQ',
        displayName: 'MNQ Micro Nasdaq Futures',
        baseRelevance: isRateOrInflationOrJobs ? 88 : 66,
        sensitivityDirection: 'VOLATILITY_TWO_SIDED',
        rationale: 'Tracks NQ futures 1:1 on index points ($2/pt) with identical US macro duration sensitivity.',
      },
      {
        symbol: 'QQQ',
        displayName: 'QQQ Invesco Nasdaq ETF',
        baseRelevance: isRateOrInflationOrJobs ? 86 : 64,
        sensitivityDirection: 'VOLATILITY_TWO_SIDED',
        rationale: 'Cash-session ETF liquidity absorbs US macro surprises once NYSE/Nasdaq equity regular trading opens.',
      },
      {
        symbol: 'BTCUSDT',
        displayName: 'Bitcoin / USDT',
        baseRelevance: isRateOrInflationOrJobs ? 80 : 48,
        sensitivityDirection: 'VOLATILITY_TWO_SIDED',
        rationale: 'High-beta global dollar liquidity asset; major US CPI, FOMC, and NFP surprises drive correlated 24/7 spikes.',
      },
      {
        symbol: 'ETHUSDT',
        displayName: 'Ethereum / USDT',
        baseRelevance: isRateOrInflationOrJobs ? 74 : 42,
        sensitivityDirection: 'VOLATILITY_TWO_SIDED',
        rationale: 'Tracks BTC macro liquidity beta during major USD Fed & inflation releases with higher realized beta.',
      },
      {
        symbol: 'SOLUSDT',
        displayName: 'Solana / USDT',
        baseRelevance: isRateOrInflationOrJobs ? 66 : 36,
        sensitivityDirection: 'VOLATILITY_TWO_SIDED',
        rationale: 'Altcoin liquidity beta responds secondarily to USD risk-on/risk-off regime shifts.',
      },
      {
        symbol: 'BNBUSDT',
        displayName: 'BNB / USDT',
        baseRelevance: isRateOrInflationOrJobs ? 58 : 30,
        sensitivityDirection: 'VOLATILITY_TWO_SIDED',
        rationale: 'Lower macro sensitivity than BTC/Gold; moves primarily on broad crypto market correlation during Fed shocks.',
      }
    );
  } else if (isEur) {
    candidates.push(
      {
        symbol: 'EURUSD',
        displayName: 'EUR/USD Forex',
        baseRelevance: 96,
        sensitivityDirection: 'POSITIVE',
        rationale: 'Primary base-currency exposure; Eurozone & German inflation/PMI/ECB releases reprice EUR directly.',
      },
      {
        symbol: 'GBPUSD',
        displayName: 'GBP/USD Forex',
        baseRelevance: 64,
        sensitivityDirection: 'POSITIVE',
        rationale: 'European FX cross spillover & EUR/GBP repricing affects GBP/USD intraday flow.',
      },
      {
        symbol: 'XAUUSD',
        displayName: 'XAU/USD Spot Gold',
        baseRelevance: 52,
        sensitivityDirection: 'VOLATILITY_TWO_SIDED',
        rationale: 'Indirect DXY channel (EUR makes up ~57.6% of US Dollar Index), influencing USD leg of Gold.',
      },
      {
        symbol: 'NAS100',
        displayName: 'NAS100 / NDX Index',
        baseRelevance: 42,
        sensitivityDirection: 'VOLATILITY_TWO_SIDED',
        rationale: 'Global sovereign bond spillover when ECB policy shifts global developed-market yields.',
      },
      {
        symbol: 'BTCUSDT',
        displayName: 'Bitcoin / USDT',
        baseRelevance: 34,
        sensitivityDirection: 'VOLATILITY_TWO_SIDED',
        rationale: 'Modest global liquidity spillover during major ECB interest rate surprises.',
      }
    );
  } else if (isGbp) {
    candidates.push(
      {
        symbol: 'GBPUSD',
        displayName: 'GBP/USD Forex',
        baseRelevance: 97,
        sensitivityDirection: 'POSITIVE',
        rationale: 'Primary base-currency exposure; UK CPI, BoE MPC, and labor prints directly move Cable.',
      },
      {
        symbol: 'EURUSD',
        displayName: 'EUR/USD Forex',
        baseRelevance: 58,
        sensitivityDirection: 'POSITIVE',
        rationale: 'Secondary EUR/GBP & European bond yield correlation.',
      },
      {
        symbol: 'XAUUSD',
        displayName: 'XAU/USD Spot Gold',
        baseRelevance: 40,
        sensitivityDirection: 'VOLATILITY_TWO_SIDED',
        rationale: 'Modest DXY basket & London bullion market liquidity spillover.',
      }
    );
  } else if (isJpy || isCny) {
    candidates.push(
      {
        symbol: 'XAUUSD',
        displayName: 'XAU/USD Spot Gold',
        baseRelevance: isJpy ? 58 : 65,
        sensitivityDirection: 'VOLATILITY_TWO_SIDED',
        rationale: isCny
          ? 'China is one of the largest physical Gold consumers; CNY macro & PBOC liquidity cues impact metals demand.'
          : 'BOJ yield/FX intervention shifts affect global USD carry and safe-haven bullion flows.',
      },
      {
        symbol: 'EURUSD',
        displayName: 'EUR/USD Forex',
        baseRelevance: 48,
        sensitivityDirection: 'VOLATILITY_TWO_SIDED',
        rationale: 'G10 USD carry unwinding spills across broad Dollar majors.',
      },
      {
        symbol: 'NAS100',
        displayName: 'NAS100 / NDX Index',
        baseRelevance: isJpy ? 54 : 50,
        sensitivityDirection: 'VOLATILITY_TWO_SIDED',
        rationale: isJpy
          ? 'Yen carry-trade funding changes directly impact global leveraged equity positioning.'
          : 'China growth/PMI expectations impact global semiconductor & mega-cap tech supply chains.',
      },
      {
        symbol: 'BTCUSDT',
        displayName: 'Bitcoin / USDT',
        baseRelevance: 42,
        sensitivityDirection: 'VOLATILITY_TWO_SIDED',
        rationale: 'Asian-session macro liquidity shifts ripple into 24/7 crypto risk sentiment.',
      }
    );
  } else {
    // AUD, NZD, CAD, CHF, INR, etc. -> lower relevance to core JARVIS pairs unless high impact commodity/G10 spillover
    candidates.push(
      {
        symbol: 'EURUSD',
        displayName: 'EUR/USD Forex',
        baseRelevance: 38,
        sensitivityDirection: 'VOLATILITY_TWO_SIDED',
        rationale: `${ccy} macro data creates modest G10 cross-FX liquidity ripples.`,
      },
      {
        symbol: 'XAUUSD',
        displayName: 'XAU/USD Spot Gold',
        baseRelevance: ['AUD', 'CAD', 'CHF', 'INR'].includes(ccy) ? 46 : 25,
        sensitivityDirection: 'VOLATILITY_TWO_SIDED',
        rationale: ['AUD', 'CAD', 'CHF', 'INR'].includes(ccy)
          ? `Commodity/safe-haven/bullion-hub currency (${ccy}) carries secondary metals sensitivity.`
          : `Low direct Gold relevance for ${ccy} releases.`,
      }
    );
  }

  return candidates
    .map((c) => {
      const scaledScore = Math.max(10, Math.min(99, Math.round(c.baseRelevance * (0.55 + 0.45 * impScore))));
      const hist = historicalSamplesBySymbol?.[c.symbol];
      return {
        symbol: c.symbol,
        displayName: c.displayName,
        relevanceScore: scaledScore,
        sensitivityDirection: c.sensitivityDirection,
        rationale: c.rationale,
        historicalSampleCount: hist?.count ?? 0,
        avgAbsMovePct: hist?.avgAbsMovePct ?? null,
      };
    })
    .sort((a, b) => b.relevanceScore - a.relevanceScore);
}

export function doesEventAffectInstrument(ev: Pick<EconomicEvent, 'currency' | 'category' | 'impact'>, symbol: string): number {
  const norm = normalizeInstrumentKey(symbol);
  const impacts = computeInstrumentImpacts(ev);
  const found = impacts.find((m) => m.symbol === norm);
  if (found) return found.relevanceScore;
  // Secondary USD match for any USD-quoted pair
  if ((ev.currency || '').toUpperCase() === 'USD') return 55;
  return 15;
}

export function formatEconomicValue(
  val: number | null | undefined,
  unit: string,
  multiplier: string | null,
  digits: number = 1,
  fallbackText?: string
): string {
  if (val === null || val === undefined || !Number.isFinite(val)) {
    return fallbackText && fallbackText.trim().length > 0 ? fallbackText : '—';
  }
  const fixed = Math.abs(val) >= 1000 && digits === 0 ? val.toLocaleString('en-US') : val.toFixed(Math.max(0, Math.min(3, digits)));
  const multSuffix =
    multiplier === 'billions'
      ? 'B'
      : multiplier === 'millions'
        ? 'M'
        : multiplier === 'thousands'
          ? 'K'
          : '';
  if (unit === 'percent' || unit === '%') return `${fixed}%`;
  if (unit === 'currency' || unit === 'USD') return `${fixed}${multSuffix}`;
  return `${fixed}${multSuffix}`;
}

export function formatTimestampInTimezone(
  utcMs: number,
  timezone: string = 'Asia/Kolkata'
): { dateLabel: string; timeLabel: string; fullLabel: string; dateKey: string } {
  const d = new Date(utcMs);
  if (Number.isNaN(d.getTime())) {
    return { dateLabel: 'Invalid', timeLabel: '--:--', fullLabel: 'Invalid timestamp', dateKey: 'invalid' };
  }
  const tz = timezone || 'Asia/Kolkata';
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(d);

    const get = (t: string) => parts.find((p) => p.type === t)?.value || '';
    const isoParts = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(d);
    const y = isoParts.find((p) => p.type === 'year')?.value || '2026';
    const m = isoParts.find((p) => p.type === 'month')?.value || '01';
    const day = isoParts.find((p) => p.type === 'day')?.value || '01';

    const dateLabel = `${get('weekday')} ${get('day')} ${get('month')}`;
    const timeLabel = `${get('hour')}:${get('minute')}`;
    return {
      dateLabel,
      timeLabel,
      fullLabel: `${dateLabel} ${y} • ${timeLabel} (${tz})`,
      dateKey: `${y}-${m}-${day}`,
    };
  } catch {
    const iso = d.toISOString();
    return {
      dateLabel: iso.slice(0, 10),
      timeLabel: iso.slice(11, 16),
      fullLabel: `${iso.slice(0, 16)} UTC`,
      dateKey: iso.slice(0, 10),
    };
  }
}

export function normalizeImpactLevel(raw: string | null | undefined): EconomicImpactLevel {
  const s = (raw || '').toLowerCase();
  if (s === 'high' || s === '3' || s === 'red') return 'high';
  if (s === 'medium' || s === 'moderate' || s === '2' || s === 'orange' || s === 'yellow') return 'medium';
  if (s === 'holiday' || s === 'non-economic') return 'holiday';
  return 'low';
}

export interface NewsPairSignal {
  symbol: string;
  direction: 'UP' | 'DOWN' | 'VOLATILE';
  strength: 'STRONG' | 'MODERATE' | 'MILD';
  reason: string;
}

export interface NewsPairSignalsReport {
  mode: 'ACTUAL_RELEASED' | 'FORECAST_LEAN' | 'SCENARIO_ONLY';
  headlineSummary: string;
  activeSignals: NewsPairSignal[];
  ifHigherThanForecast: NewsPairSignal[];
  ifLowerThanForecast: NewsPairSignal[];
}

function mapCurrencyImpulseToPairs(
  currency: string,
  currencyBias: 'BULLISH_CCY' | 'BEARISH_CCY',
  category: EconomicEventCategory,
  impact: EconomicImpactLevel,
  causeNote: string
): NewsPairSignal[] {
  const ccy = (currency || '').toUpperCase();
  const strength: NewsPairSignal['strength'] =
    impact === 'high' ? 'STRONG' : impact === 'medium' ? 'MODERATE' : 'MILD';
  const bull = currencyBias === 'BULLISH_CCY';
  const out: NewsPairSignal[] = [];

  if (ccy === 'USD') {
    const opp = bull ? 'DOWN' : 'UP';
    const isYieldShock =
      category === 'inflation' || category === 'interest_rates' || category === 'central_bank';
    out.push(
      {
        symbol: 'XAUUSD',
        direction: opp,
        strength,
        reason: bull ? `${causeNote} strengthens USD -> Gold pressured DOWN` : `${causeNote} softens USD -> Gold pushed UP`,
      },
      {
        symbol: 'EURUSD',
        direction: opp,
        strength,
        reason: bull ? `Stronger USD weighs on EUR/USD` : `Softer USD lifts EUR/USD`,
      },
      {
        symbol: 'GBPUSD',
        direction: opp,
        strength,
        reason: bull ? `Stronger USD weighs on GBP/USD` : `Softer USD lifts GBP/USD`,
      },
      {
        symbol: 'NAS100',
        direction: isYieldShock ? opp : bull ? 'UP' : 'DOWN',
        strength: impact === 'high' ? 'MODERATE' : 'MILD',
        reason: isYieldShock
          ? bull
            ? `Hawkish rate/inflation print lifts yields -> Nasdaq pressured DOWN`
            : `Cooler print eases yields -> Nasdaq supported UP`
          : bull
            ? `Stronger US growth lifts risk equities`
            : `Softer US growth weighs on equities`,
      },
      {
        symbol: 'BTCUSDT',
        direction: isYieldShock ? opp : bull ? 'UP' : 'DOWN',
        strength: 'MILD',
        reason: isYieldShock
          ? bull
            ? `Tighter USD liquidity weighs on Crypto`
            : `Easier USD liquidity supports Crypto`
          : bull
            ? `Risk-on macro tone supports Crypto`
            : `Risk-off macro tone softens Crypto`,
      }
    );
  } else if (ccy === 'EUR') {
    out.push(
      {
        symbol: 'EURUSD',
        direction: bull ? 'UP' : 'DOWN',
        strength,
        reason: bull ? `${causeNote} supports EUR -> EUR/USD UP` : `${causeNote} weakens EUR -> EUR/USD DOWN`,
      },
      {
        symbol: 'GBPUSD',
        direction: bull ? 'UP' : 'DOWN',
        strength: 'MILD',
        reason: `European FX cross spillover`,
      },
      {
        symbol: 'XAUUSD',
        direction: bull ? 'UP' : 'DOWN',
        strength: 'MILD',
        reason: `EUR ~57.6% DXY weight creates secondary inverse USD ripple`,
      }
    );
  } else if (ccy === 'GBP') {
    out.push(
      {
        symbol: 'GBPUSD',
        direction: bull ? 'UP' : 'DOWN',
        strength,
        reason: bull ? `${causeNote} supports GBP -> GBP/USD UP` : `${causeNote} weakens GBP -> GBP/USD DOWN`,
      },
      {
        symbol: 'EURUSD',
        direction: bull ? 'UP' : 'DOWN',
        strength: 'MILD',
        reason: `UK-Euro cross FX spillover`,
      }
    );
  } else if (ccy === 'JPY') {
    out.push(
      {
        symbol: 'NAS100',
        direction: bull ? 'DOWN' : 'UP',
        strength: 'MODERATE',
        reason: bull ? `Hawkish JPY / carry unwind risk weighs on Nasdaq` : `Dovish JPY supports carry & risk equities`,
      },
      {
        symbol: 'XAUUSD',
        direction: bull ? 'UP' : 'DOWN',
        strength: 'MILD',
        reason: `Softer DXY / safe-haven bullion correlation`,
      }
    );
  } else if (ccy === 'CNY' || ccy === 'AUD' || ccy === 'CAD' || ccy === 'NZD' || ccy === 'CHF') {
    out.push(
      {
        symbol: 'XAUUSD',
        direction: bull ? 'UP' : 'DOWN',
        strength: 'MILD',
        reason:
          ccy === 'CNY' || ccy === 'AUD'
            ? `${ccy} macro demand correlates mildly with Gold & commodities`
            : `G10 currency cross spillover on Gold`,
      },
      {
        symbol: 'EURUSD',
        direction: bull ? 'UP' : 'DOWN',
        strength: 'MILD',
        reason: `Broad G10 USD-counter risk sentiment`,
      }
    );
  } else {
    // Emerging / local currencies (INR, ILS, PLN, TRY, etc.) -> minimal direct effect on USD/Gold/Crypto
    out.push({
      symbol: ccy,
      direction: bull ? 'UP' : 'DOWN',
      strength: 'MILD',
      reason: `Local ${ccy} impact only; minimal direct effect on XAUUSD / EURUSD / NAS100 / BTC.`,
    });
  }

  return out;
}

/**
 * Generates clear, honest UP / DOWN pair directional signals based on Economic Polarity,
 * Actual Surprise (when released), or Forecast Consensus vs Previous + Two-Way Trigger Scenarios.
 */
export function deriveNewsPairSignals(
  ev: Pick<EconomicEvent, 'title' | 'currency' | 'category' | 'impact' | 'actual' | 'forecast' | 'previous' | 'revisedPrevious'>
): NewsPairSignalsReport {
  const polarity = determineEconomicPolarity(ev.title, ev.category);
  const ccy = (ev.currency || 'USD').toUpperCase();

  if (polarity === 'neutral_event' || ev.category === 'holidays') {
    return {
      mode: 'SCENARIO_ONLY',
      headlineSummary:
        ev.category === 'holidays'
          ? `${ccy} holiday -> lower liquidity & wider spreads (no directional bias)`
          : `${ev.title} -> two-sided headline & speech volatility risk`,
      activeSignals: [
        {
          symbol: ccy === 'EUR' ? 'EURUSD' : ccy === 'GBP' ? 'GBPUSD' : 'XAUUSD',
          direction: 'VOLATILE',
          strength: ev.impact === 'high' ? 'STRONG' : 'MILD',
          reason: 'Qualitative central-bank commentary or auction — direction depends on live tone/bid-to-cover.',
        },
      ],
      ifHigherThanForecast: [],
      ifLowerThanForecast: [],
    };
  }

  const higherBias: 'BULLISH_CCY' | 'BEARISH_CCY' =
    polarity === 'inverse_unemployment' ? 'BEARISH_CCY' : 'BULLISH_CCY';
  const lowerBias: 'BULLISH_CCY' | 'BEARISH_CCY' =
    higherBias === 'BULLISH_CCY' ? 'BEARISH_CCY' : 'BULLISH_CCY';

  const ifHigher = mapCurrencyImpulseToPairs(
    ccy,
    higherBias,
    ev.category,
    ev.impact,
    polarity === 'inverse_unemployment'
      ? `Higher ${ccy} unemployment/claims`
      : polarity === 'pro_hawkish_inflation'
        ? `Hotter ${ccy} inflation`
        : `Stronger ${ccy} data`
  );
  const ifLower = mapCurrencyImpulseToPairs(
    ccy,
    lowerBias,
    ev.category,
    ev.impact,
    polarity === 'inverse_unemployment'
      ? `Lower ${ccy} unemployment/claims`
      : polarity === 'pro_hawkish_inflation'
        ? `Cooler ${ccy} inflation`
        : `Weaker ${ccy} data`
  );

  // 1. If Actual is released -> definitive beat / miss directional signal!
  const refVal = ev.forecast !== null ? ev.forecast : ev.revisedPrevious ?? ev.previous;
  if (ev.actual !== null && refVal !== null) {
    if (Math.abs(ev.actual - refVal) > 1e-6) {
      const isHigher = ev.actual > refVal;
      const activeSignals = isHigher ? ifHigher : ifLower;
      return {
        mode: 'ACTUAL_RELEASED',
        headlineSummary: `Actual (${ev.actual}) ${isHigher ? '>' : '<'} ${ev.forecast !== null ? `Fc (${refVal})` : `Prev (${refVal})`}`,
        activeSignals,
        ifHigherThanForecast: ifHigher,
        ifLowerThanForecast: ifLower,
      };
    }
    return {
      mode: 'ACTUAL_RELEASED',
      headlineSummary: `Actual (${ev.actual}) matched consensus (${refVal}) -> muted directional surprise`,
      activeSignals: [],
      ifHigherThanForecast: ifHigher,
      ifLowerThanForecast: ifLower,
    };
  }

  // 2. If Pending -> check Consensus Forecast vs Previous lean
  const basePrev = ev.revisedPrevious ?? ev.previous;
  if (ev.forecast !== null && basePrev !== null && Math.abs(ev.forecast - basePrev) > 1e-6) {
    const fcHigher = ev.forecast > basePrev;
    const activeSignals = fcHigher ? ifHigher : ifLower;
    return {
      mode: 'FORECAST_LEAN',
      headlineSummary: `Consensus Forecast (${ev.forecast}) ${fcHigher ? '>' : '<'} Prev (${basePrev})`,
      activeSignals,
      ifHigherThanForecast: ifHigher,
      ifLowerThanForecast: ifLower,
    };
  }

  return {
    mode: 'SCENARIO_ONLY',
    headlineSummary: `Pending release — direction triggers on Actual vs Forecast`,
    activeSignals: [],
    ifHigherThanForecast: ifHigher,
    ifLowerThanForecast: ifLower,
  };
}
