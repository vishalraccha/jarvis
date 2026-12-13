/**
 * JARVIS Live News & Economic Calendar Intelligence Terminal Types
 * Authoritative domain types covering Calendar Events, Point-in-Time History,
 * Statistical Pre/Post-Release Models, Calibration/Validation Metrics,
 * News Headlines, Risk Management, and Preferences.
 */

export type CalendarProviderId =
  | 'biquote'
  | 'faireconomy'
  | 'finnhub'
  | 'trading_economics'
  | 'fred';

export type EconomicImpactLevel = 'high' | 'medium' | 'low' | 'holiday';

export type EconomicEventCategory =
  | 'central_bank'
  | 'inflation'
  | 'employment'
  | 'gdp'
  | 'interest_rates'
  | 'pmi'
  | 'retail_sales'
  | 'manufacturing'
  | 'consumer_confidence'
  | 'speeches'
  | 'auctions'
  | 'trade'
  | 'housing'
  | 'holidays'
  | 'other';

export type EconomicEventStatus =
  | 'UPCOMING'
  | 'RELEASED'
  | 'DELAYED'
  | 'RESCHEDULED'
  | 'CANCELLED'
  | 'TIME_UNCONFIRMED';

export type EventDataStatus = 'LIVE' | 'SYNCED' | 'CACHED' | 'STALE' | 'UNAVAILABLE';

export type EventTimeMode = 'exact' | 'tentative' | 'unconfirmed' | 'date';

export type PredictionHorizon = '1m' | '5m' | '15m' | '30m' | '1h' | '4h' | '1d';

export type PredictionOutcomeClass = 'UP' | 'DOWN' | 'NO_MOVE';

export type EconomicPolarity =
  | 'pro_currency'               // Stronger reading supports domestic currency (GDP, PMI, Retail Sales, NFP growth)
  | 'pro_hawkish_inflation'      // Stronger inflation increases rate-hike expectations -> USD up, Gold/Nasdaq nuanced
  | 'inverse_unemployment'       // Higher unemployment / jobless claims weakens domestic currency
  | 'central_bank_decision'      // Rate hike hawkish / dovish guidance dependent
  | 'neutral_event';             // Speech / auction / holiday / non-numeric

export interface EconomicEvent {
  id: string;
  seriesId: string; // Recurring indicator series ID across dates (e.g. a:840030001)
  title: string;
  countryCode: string;
  countryName: string;
  currency: string;
  currencyCode: string;
  category: EconomicEventCategory;
  sector: string | null;
  description: string;
  scheduledDate: string; // YYYY-MM-DD in UTC
  scheduledTime: string; // HH:mm in UTC or 'Tentative'
  utcTimestampMs: number;
  originalUtcTimestampMs: number;
  userLocalTimestamp?: string;
  timezone: string; // Storage is always 'UTC'
  timeMode: EventTimeMode;
  impact: EconomicImpactLevel;
  actual: number | null;
  forecast: number | null;
  initialForecast: number | null; // Preserved point-in-time before release for unbiased backtesting
  previous: number | null;
  revisedPrevious: number | null;
  revisionDelta: number | null;
  actualText?: string;
  forecastText?: string;
  previousText?: string;
  unit: string;
  multiplier: string | null;
  digits: number;
  referencePeriod: string | null;
  officialSource: string;
  sourceUrl: string | null;
  provider: CalendarProviderId;
  lastUpdatedMs: number;
  version: number;
  dataStatus: EventDataStatus;
  eventStatus: EconomicEventStatus;
}

export interface EconomicEventHistoryPoint {
  id: string;
  seriesId: string;
  utcTimestampMs: number;
  referencePeriod: string | null;
  actual: number | null;
  forecast: number | null;
  previous: number | null;
  revisedPrevious: number | null;
  surprise: number | null;
  surprisePct: number | null;
  dataStatus: EventDataStatus;
}

export interface EventExplanation {
  measures: string;
  whyTradersCare: string;
  higherThanForecast: string;
  lowerThanForecast: string;
  monetaryPolicyContext: string;
  polarity: EconomicPolarity;
  currencyEffectLabel: string;
}

export interface InstrumentImpactAssessment {
  symbol: string;
  displayName: string;
  relevanceScore: number; // 0 - 100
  sensitivityDirection: 'POSITIVE' | 'INVERSE' | 'VOLATILITY_TWO_SIDED';
  rationale: string;
  historicalSampleCount: number;
  avgAbsMovePct: number | null;
}

export interface PredictionValidationMetrics {
  sampleSize: number;
  outOfSampleCount: number;
  accuracy: number;        // 0 - 1
  precisionMacro: number;  // 0 - 1
  recallMacro: number;     // 0 - 1
  brierScore: number;      // lower is better (0 - 2)
  logLoss: number;         // lower is better
  calibrationStatus: 'CALIBRATED' | 'UNDER_CALIBRATED' | 'INSUFFICIENT_SAMPLE';
  lastValidationMs: number;
  validationScopeLabel: string; // Distinguishes exact-series vs category cluster honestly
}

export interface StatisticalPredictionResult {
  id: string;
  modelVersion: string;
  modelType: 'PRE_RELEASE' | 'POST_RELEASE';
  instrument: string;
  eventId: string;
  eventTitle: string;
  eventSeriesId: string;
  eventCategory: EconomicEventCategory;
  currency: string;
  predictionTimestampMs: number;
  horizon: PredictionHorizon;
  status: 'VALIDATED' | 'INSUFFICIENT_HISTORICAL_EVIDENCE' | 'NOT_ENOUGH_VALIDATED_DATA';
  predictedDirection: PredictionOutcomeClass | 'INSUFFICIENT_DATA';
  probUp: number | null;      // 0 - 1
  probDown: number | null;    // 0 - 1
  probNoMove: number | null;  // 0 - 1
  expectedVolatilityPct: number | null;
  expectedMoveRangePct: number | null;
  thresholdReturnPct: number | null; // Predeclared volatility-adjusted hurdle
  actualSurprise: number | null;
  normalizedSurpriseZ: number | null;
  validationMetrics: PredictionValidationMetrics | null;
  reasonIfUnavailable?: string;
  evidenceSummary: string;
  featuresUsed: Record<string, number | string>;
}

export interface PredictionHistoryRecord {
  id: string;
  modelVersion: string;
  modelType: 'PRE_RELEASE' | 'POST_RELEASE';
  eventId: string;
  eventTitle: string;
  eventUtcTimestampMs: number;
  instrument: string;
  horizon: PredictionHorizon;
  createdAtMs: number;
  expiresAtMs: number;
  priceAtPrediction: number;
  predictedDirection: PredictionOutcomeClass | 'INSUFFICIENT_DATA';
  probUp: number | null;
  probDown: number | null;
  probNoMove: number | null;
  status: 'PENDING_OUTCOME' | 'EVALUATED' | 'UNVERIFIED_LOW_N';
  priceAtOutcome?: number;
  realizedReturnPct?: number;
  realizedVolatilityPct?: number;
  mfePct?: number;
  maePct?: number;
  actualClass?: PredictionOutcomeClass;
  correct?: boolean | null;
}

export interface MacroNewsHeadline {
  id: string;
  dedupKey: string;
  title: string;
  summary: string;
  publisher: string;
  credibilityTier: 'TIER_1_OFFICIAL' | 'TIER_2_INSTITUTIONAL' | 'TIER_3_GENERAL';
  publishedAtMs: number;
  updatedAtMs: number;
  relatedInstruments: string[];
  currencies: string[];
  sentiment: 'bullish' | 'bearish' | 'neutral';
  sentimentScore: number; // -1 to +1
  eventRelevance: string;
  sourceUrl: string;
  isRepublish: boolean;
}

export interface NewsProviderStatus {
  activeProvider: CalendarProviderId;
  providerLabel: string;
  updateMechanism: 'SCHEDULED_POLLING_PLUS_SSE' | 'WEBHOOK_STREAM' | 'POLLING_ONLY';
  pollIntervalSec: number;
  lastSuccessfulSyncMs: number | null;
  lastAttemptMs: number | null;
  estimatedProviderDelaySec: number | null;
  historicalCoverageNote: string;
  rateLimitNote: string;
  isHealthy: boolean;
  lastError: string | null;
  supportedCountriesCount: number;
  sseConnectedClients?: number;
  configuredKeys: Record<'finnhub' | 'trading_economics' | 'fred', boolean>;
}

export interface NewsRiskSummary {
  instrument: string;
  affectedCurrencies: string[];
  nextHighImpactEvent: EconomicEvent | null;
  minutesToNextHighImpact: number | null;
  recentReleasedHighImpact: EconomicEvent | null;
  isElevatedEventRisk: boolean;
  shouldWarnBeforeEntry: boolean;
  shouldBlockPaperSignals: boolean;
  riskLevel: 'LOW' | 'ELEVATED' | 'HIGH_IMMINENT';
  riskReason: string;
  preReleasePrediction: StatisticalPredictionResult | null;
  postReleasePrediction: StatisticalPredictionResult | null;
}

export interface NewsLiveUpdateEvent {
  type:
    | 'snapshot'
    | 'new_event'
    | 'actual_released'
    | 'forecast_changed'
    | 'previous_revised'
    | 'time_changed'
    | 'status_changed'
    | 'headlines_updated'
    | 'provider_status';
  timestampMs: number;
  events?: EconomicEvent[];
  event?: EconomicEvent;
  previousValue?: number | null;
  newValue?: number | null;
  headlines?: MacroNewsHeadline[];
  providerStatus?: NewsProviderStatus;
}

export type CalendarRangePreset =
  | 'today'
  | 'tomorrow'
  | 'this_week'
  | 'next_week'
  | 'this_month'
  | 'previous'
  | 'custom';

export type CalendarGroupBy = 'day' | 'country' | 'currency' | 'impact';

export interface NewsNotificationSettings {
  enabled: boolean;
  notify60mBefore: boolean;
  notify30mBefore: boolean;
  notify15mBefore: boolean;
  notify5mBefore: boolean;
  notifyAtRelease: boolean;
  notifyOnActualPublished: boolean;
  notifyOnTimeChange: boolean;
  includeHighImpact: boolean;
  includeMediumImpact: boolean;
  includeLowImpact: boolean;
  inAppToasts: boolean;
  browserNotifications: boolean;
  soundEnabled: boolean;
  cooldownSec: number;
}

export interface NewsPredictionSettings {
  preferredHorizon: PredictionHorizon;
  minHistoricalSampleSize: number;
  minProbabilityThreshold: number; // e.g. 0.55
  requireCalibratedModel: boolean;
}

export interface NewsChartOverlaySettings {
  enabled: boolean;
  showHighImpact: boolean;
  showMediumImpact: boolean;
  showLowImpact: boolean;
  preEventHighlightMinutes: number;
  postEventHighlightMinutes: number;
}

export interface NewsRiskSettings {
  warnBeforeHighImpactNews: boolean;
  blockPaperSignalsNearRelease: boolean;
  warnOpenPositionsNearRelease: boolean;
  minutesBeforeHighImpact: number;
  minutesAfterHighImpact: number;
}

export interface NewsTerminalSettings {
  timezone: string; // Default 'Asia/Kolkata'
  datePreset: CalendarRangePreset;
  customFromDate: string;
  customToDate: string;
  groupBy: CalendarGroupBy;
  selectedCurrencies: string[]; // Empty array = all currencies
  selectedImpacts: EconomicImpactLevel[];
  selectedCategories: EconomicEventCategory[];
  searchQuery: string;
  mutedEventIds: string[];
  notifications: NewsNotificationSettings;
  prediction: NewsPredictionSettings;
  chartOverlay: NewsChartOverlaySettings;
  riskRules: NewsRiskSettings;
}

export const DEFAULT_NEWS_TERMINAL_SETTINGS: NewsTerminalSettings = {
  timezone: 'Asia/Kolkata',
  datePreset: 'this_week',
  customFromDate: '',
  customToDate: '',
  groupBy: 'day',
  selectedCurrencies: ['USD', 'EUR', 'GBP', 'JPY', 'CAD', 'AUD'],
  selectedImpacts: ['high', 'medium'],
  selectedCategories: [],
  searchQuery: '',
  mutedEventIds: [],
  notifications: {
    enabled: true,
    notify60mBefore: false,
    notify30mBefore: true,
    notify15mBefore: true,
    notify5mBefore: true,
    notifyAtRelease: true,
    notifyOnActualPublished: true,
    notifyOnTimeChange: true,
    includeHighImpact: true,
    includeMediumImpact: true,
    includeLowImpact: false,
    inAppToasts: true,
    browserNotifications: false,
    soundEnabled: true,
    cooldownSec: 120,
  },
  prediction: {
    preferredHorizon: '15m',
    minHistoricalSampleSize: 15,
    minProbabilityThreshold: 0.52,
    requireCalibratedModel: true,
  },
  chartOverlay: {
    enabled: true,
    showHighImpact: true,
    showMediumImpact: false,
    showLowImpact: false,
    preEventHighlightMinutes: 15,
    postEventHighlightMinutes: 15,
  },
  riskRules: {
    warnBeforeHighImpactNews: true,
    blockPaperSignalsNearRelease: false,
    warnOpenPositionsNearRelease: true,
    minutesBeforeHighImpact: 15,
    minutesAfterHighImpact: 10,
  },
};

export interface AIEventExplanationReport {
  eventId: string;
  instrument: string;
  whatIsHappening: string;
  affectedMarkets: string;
  whyImportant: string;
  consensusForecast: string;
  higherOutcomeImplication: string;
  lowerOutcomeImplication: string;
  statisticalModelOutput: string;
  confidenceAndValidation: string;
  invalidationConditions: string;
  traderActionGuidance: 'WAIT' | 'TRADE_WITH_CAUTION' | 'AVOID' | 'EVALUATE_POST_RELEASE';
  traderActionSummary: string;
  verifiedFacts: string[];
  uncertaintiesAndSpeculation: string[];
  generatedBy: 'STATISTICAL_TEMPLATE' | 'LLM_AUGMENTED';
  timestampMs: number;
}
