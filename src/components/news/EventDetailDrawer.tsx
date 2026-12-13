/**
 * JARVIS Economic Event Deep Inspection & Statistical Prediction Drawer
 * Displays Indicator Definition, Policy Nuances, Historical Surprise Chart,
 * Historical Instrument Reactions, PRE/POST-RELEASE Statistical Models,
 * Out-of-Sample Validation Metrics, and Structured AI Event Intelligence.
 */

import React, { useEffect, useState } from 'react';
import {
  X,
  ExternalLink,
  TrendingUp,
  AlertTriangle,
  Bot,
  Activity,
  BarChart2,
  ShieldCheck,
  Clock,
} from 'lucide-react';
import {
  AIEventExplanationReport,
  EconomicEvent,
  EconomicEventHistoryPoint,
  EventExplanation,
  InstrumentImpactAssessment,
  PredictionHorizon,
  StatisticalPredictionResult,
} from '../../types/news';
import {
  buildEventExplanation,
  computeInstrumentImpacts,
  deriveNewsPairSignals,
  formatEconomicValue,
  formatTimestampInTimezone,
} from '../../services/news/EconomicKnowledgeBase';
import { newsClientService } from '../../services/news/NewsClientService';

interface EventDetailDrawerProps {
  event: EconomicEvent | null;
  timezone: string;
  defaultInstrument: string;
  defaultHorizon: PredictionHorizon;
  onClose: () => void;
}

interface DetailBundle {
  event: EconomicEvent;
  explanation: EventExplanation;
  seriesHistory: EconomicEventHistoryPoint[];
  historicalReactions: Array<{
    utcTimestampMs: number;
    actual: number | null;
    forecast: number | null;
    surprise: number | null;
    returnPct: number | null;
    mfeUpPct: number | null;
    maeDownPct: number | null;
  }>;
  instrumentImpacts: InstrumentImpactAssessment[];
  preReleasePrediction: StatisticalPredictionResult;
  postReleasePrediction: StatisticalPredictionResult;
}

const INSTRUMENTS = ['XAUUSD', 'EURUSD', 'GBPUSD', 'NAS100', 'NQ', 'QQQ', 'BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'GC'];
const HORIZONS: PredictionHorizon[] = ['1m', '5m', '15m', '30m', '1h', '4h', '1d'];

export const EventDetailDrawer: React.FC<EventDetailDrawerProps> = ({
  event,
  timezone,
  defaultInstrument,
  defaultHorizon,
  onClose,
}) => {
  const [instrument, setInstrument] = useState(defaultInstrument || 'XAUUSD');
  const [horizon, setHorizon] = useState<PredictionHorizon>(defaultHorizon || '15m');
  const [bundle, setBundle] = useState<DetailBundle | null>(null);
  const [report, setReport] = useState<AIEventExplanationReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);

  useEffect(() => {
    setInstrument(defaultInstrument || 'XAUUSD');
  }, [defaultInstrument, event?.id]);

  useEffect(() => {
    if (!event) {
      setBundle(null);
      setReport(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    newsClientService
      .fetchEventDetail(event.id, instrument, horizon)
      .then((res) => {
        if (!cancelled) setLoading(false);
        if (!cancelled && res?.event) {
          setBundle(res);
          return newsClientService.fetchEventExplanation(event.id, instrument, false);
        }
        return null;
      })
      .then((rep) => {
        if (!cancelled && rep) setReport(rep);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [event?.id, instrument, horizon]);

  if (!event) return null;

  const ev = bundle?.event || event;
  const tzInfo = formatTimestampInTimezone(ev.utcTimestampMs, timezone);
  const impactColor =
    ev.impact === 'high' ? '#ef4444' : ev.impact === 'medium' ? '#f59e0b' : '#9ca3af';

  const actStr = ev.actual !== null ? formatEconomicValue(ev.actual, ev.unit, ev.multiplier, ev.digits, ev.actualText) : 'PENDING';
  const fcStr = formatEconomicValue(ev.forecast, ev.unit, ev.multiplier, ev.digits, ev.forecastText);
  const prevStr = formatEconomicValue(ev.previous, ev.unit, ev.multiplier, ev.digits, ev.previousText);
  const revStr = ev.revisedPrevious !== null ? formatEconomicValue(ev.revisedPrevious, ev.unit, ev.multiplier, ev.digits) : null;

  const pairSignals = deriveNewsPairSignals(ev);
  const displayExplanation = bundle?.explanation || buildEventExplanation(ev);
  const displayImpacts = bundle?.instrumentImpacts || computeInstrumentImpacts(ev);

  const activePred: StatisticalPredictionResult | undefined =
    ev.actual !== null ? bundle?.postReleasePrediction : bundle?.preReleasePrediction;

  const enhanceWithAi = async () => {
    setAiLoading(true);
    try {
      const enhanced = await newsClientService.fetchEventExplanation(ev.id, instrument, true);
      setReport(enhanced);
    } catch {}
    setAiLoading(false);
  };

  // Historical release sparkline points (actual vs forecast)
  const histReleased = (bundle?.seriesHistory || []).filter((h) => h.actual !== null).slice(-14);

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 99999,
        background: 'rgba(0, 0, 0, 0.78)',
        backdropFilter: 'blur(3px)',
        display: 'flex',
        justifyContent: 'flex-end',
      }}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: 740,
          height: '100%',
          background: '#0b0c0f',
          borderLeft: '1px solid rgba(255, 255, 255, 0.16)',
          display: 'flex',
          flexDirection: 'column',
          color: '#d4d4d8',
          boxShadow: '-16px 0 48px rgba(0,0,0,0.8)',
        }}
      >
        {/* Top Header */}
        <div
          style={{
            padding: '14px 18px',
            borderBottom: '1px solid rgba(255,255,255,0.08)',
            background: '#13151a',
            display: 'flex',
            alignItems: 'flex-start',
            justifyContent: 'space-between',
            gap: 12,
          }}
        >
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 4 }}>
              <span
                style={{
                  fontSize: 10,
                  fontWeight: 800,
                  padding: '2px 7px',
                  borderRadius: 4,
                  background: `${impactColor}22`,
                  color: impactColor,
                  border: `1px solid ${impactColor}55`,
                  textTransform: 'uppercase',
                }}
              >
                {ev.impact} IMPACT
              </span>
              <span style={{ fontSize: 11, fontWeight: 700, color: '#f3f4f6' }}>
                {ev.currency} • {ev.countryName}
              </span>
              <span style={{ fontSize: 10.5, color: '#9ca3af' }}>
                Status: <strong>{ev.eventStatus}</strong> • Provider: {ev.provider.toUpperCase()}
              </span>
            </div>
            <h2 style={{ margin: 0, fontSize: 17, fontWeight: 800, color: '#f4f4f5' }}>{ev.title}</h2>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 4, fontSize: 11.5, color: '#9ca3af' }}>
              <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <Clock size={12} /> {tzInfo.fullLabel} ({ev.timeMode})
              </span>
              {ev.sourceUrl && (
                <a
                  href={ev.sourceUrl}
                  target="_blank"
                  rel="noreferrer"
                  style={{ color: '#f3f4f6', display: 'inline-flex', alignItems: 'center', gap: 3, textDecoration: 'none' }}
                >
                  {ev.officialSource} <ExternalLink size={11} />
                </a>
              )}
            </div>
          </div>
          <button
            onClick={onClose}
            style={{ background: 'none', border: 'none', color: '#9ca3af', cursor: 'pointer', padding: 4 }}
          >
            <X size={18} />
          </button>
        </div>

        {/* Scrollable Content */}
        <div style={{ flex: 1, overflowY: 'auto', padding: 18, display: 'flex', flexDirection: 'column', gap: 16 }}>
          {/* Actual / Forecast / Previous / Revised Cards */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10 }}>
            <div style={{ padding: 10, borderRadius: 6, background: '#13151b', border: '1px solid rgba(255,255,255,0.08)' }}>
              <div style={{ fontSize: 10, color: '#9ca3af', fontWeight: 600 }}>ACTUAL</div>
              <div style={{ fontSize: 16, fontWeight: 800, marginTop: 2, color: ev.actual !== null ? '#34d399' : '#fbbf24' }}>
                {actStr}
              </div>
            </div>
            <div style={{ padding: 10, borderRadius: 6, background: '#13151b', border: '1px solid rgba(255,255,255,0.08)' }}>
              <div style={{ fontSize: 10, color: '#9ca3af', fontWeight: 600 }}>FORECAST</div>
              <div style={{ fontSize: 16, fontWeight: 800, marginTop: 2, color: '#d4d4d8' }}>{fcStr}</div>
            </div>
            <div style={{ padding: 10, borderRadius: 6, background: '#13151b', border: '1px solid rgba(255,255,255,0.08)' }}>
              <div style={{ fontSize: 10, color: '#9ca3af', fontWeight: 600 }}>PREVIOUS</div>
              <div style={{ fontSize: 16, fontWeight: 800, marginTop: 2, color: '#d4d4d8' }}>{prevStr}</div>
            </div>
            <div style={{ padding: 10, borderRadius: 6, background: '#13151b', border: '1px solid rgba(255,255,255,0.08)' }}>
              <div style={{ fontSize: 10, color: '#9ca3af', fontWeight: 600 }}>REVISED PREV</div>
              <div style={{ fontSize: 16, fontWeight: 800, marginTop: 2, color: revStr ? '#fbbf24' : '#71717a' }}>
                {revStr || 'Unrevised'}
              </div>
            </div>
          </div>

          {/* CLEAR PAIR DIRECTION SIGNALS: Which Pairs Go UP / DOWN by This News */}
          <div style={{ padding: 14, borderRadius: 8, background: '#111318', border: '1px solid rgba(255, 255, 255, 0.16)' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8, flexWrap: 'wrap', gap: 6 }}>
              <div style={{ fontWeight: 800, fontSize: 13, color: '#f4f4f5', display: 'flex', alignItems: 'center', gap: 6 }}>
                <TrendingUp size={15} style={{ color: '#34d399' }} />
                Clear Pair Signals (Which Pairs Go UP ▲ / DOWN ▼)
              </div>
              <span style={{ fontSize: 10.5, fontWeight: 700, color: pairSignals.mode === 'ACTUAL_RELEASED' ? '#34d399' : '#fbbf24' }}>
                {pairSignals.headlineSummary}
              </span>
            </div>

            {pairSignals.activeSignals.length > 0 && (
              <div style={{ marginBottom: 10 }}>
                <div style={{ fontSize: 10, color: '#9ca3af', fontWeight: 700, marginBottom: 5 }}>
                  {pairSignals.mode === 'ACTUAL_RELEASED' ? 'CONFIRMED ACTUAL IMPACT SIGNALS:' : 'PRE-RELEASE FORECAST CONSENSUS LEAN:'}
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {pairSignals.activeSignals.map((sig) => {
                    const col = sig.direction === 'UP' ? '#10b981' : sig.direction === 'DOWN' ? '#ef4444' : '#fbbf24';
                    return (
                      <div
                        key={sig.symbol}
                        title={sig.reason}
                        style={{
                          padding: '5px 10px',
                          borderRadius: 5,
                          background: `${col}18`,
                          border: `1px solid ${col}55`,
                          display: 'flex',
                          alignItems: 'center',
                          gap: 6,
                          fontSize: 12,
                          fontWeight: 800,
                          color: col,
                        }}
                      >
                        <span style={{ color: '#f4f4f5' }}>{sig.symbol}</span>
                        <span>{sig.direction === 'UP' ? '▲ UP' : sig.direction === 'DOWN' ? '▼ DOWN' : '◆ VOLATILE'}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {(pairSignals.ifHigherThanForecast.length > 0 || pairSignals.ifLowerThanForecast.length > 0) && (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: 8 }}>
                <div style={{ padding: 9, borderRadius: 6, background: '#0b0c0f', border: '1px solid rgba(255,255,255,0.08)' }}>
                  <div style={{ fontSize: 10.5, fontWeight: 800, color: '#d4d4d8', marginBottom: 6 }}>
                    IF ACTUAL &gt; FORECAST (HIGHER / BEAT)
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                    {pairSignals.ifHigherThanForecast.map((s) => {
                      const col = s.direction === 'UP' ? '#34d399' : '#f87171';
                      return (
                        <span
                          key={s.symbol}
                          title={s.reason}
                          style={{
                            padding: '2px 7px',
                            borderRadius: 4,
                            background: `${col}16`,
                            border: `1px solid ${col}44`,
                            color: col,
                            fontSize: 11,
                            fontWeight: 800,
                          }}
                        >
                          {s.symbol} {s.direction === 'UP' ? '▲ UP' : '▼ DOWN'}
                        </span>
                      );
                    })}
                  </div>
                </div>

                <div style={{ padding: 9, borderRadius: 6, background: '#0b0c0f', border: '1px solid rgba(255,255,255,0.08)' }}>
                  <div style={{ fontSize: 10.5, fontWeight: 800, color: '#d4d4d8', marginBottom: 6 }}>
                    IF ACTUAL &lt; FORECAST (LOWER / MISS)
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                    {pairSignals.ifLowerThanForecast.map((s) => {
                      const col = s.direction === 'UP' ? '#34d399' : '#f87171';
                      return (
                        <span
                          key={s.symbol}
                          title={s.reason}
                          style={{
                            padding: '2px 7px',
                            borderRadius: 4,
                            background: `${col}16`,
                            border: `1px solid ${col}44`,
                            color: col,
                            fontSize: 11,
                            fontWeight: 800,
                          }}
                        >
                          {s.symbol} {s.direction === 'UP' ? '▲ UP' : '▼ DOWN'}
                        </span>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Model Controls: Select Target Instrument & Prediction Horizon */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              padding: '10px 12px',
              borderRadius: 6,
              background: '#13151a',
              border: '1px solid rgba(255, 255, 255, 0.14)',
              flexWrap: 'wrap',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 11, color: '#9ca3af', fontWeight: 700 }}>Target Instrument:</span>
              <select
                value={instrument}
                onChange={(e) => setInstrument(e.target.value)}
                style={{ background: '#181a20', border: '1px solid #2e323c', color: '#f3f4f6', fontWeight: 700, padding: '4px 8px', borderRadius: 4, fontSize: 11.5 }}
              >
                {INSTRUMENTS.map((sym) => (
                  <option key={sym} value={sym}>{sym}</option>
                ))}
              </select>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ fontSize: 11, color: '#9ca3af', fontWeight: 700 }}>Horizon:</span>
              {HORIZONS.map((h) => (
                <button
                  key={h}
                  onClick={() => setHorizon(h)}
                  style={{
                    padding: '3px 7px',
                    fontSize: 10.5,
                    fontWeight: 700,
                    borderRadius: 4,
                    cursor: 'pointer',
                    border: horizon === h ? '1px solid #f3f4f6' : '1px solid rgba(255,255,255,0.1)',
                    background: horizon === h ? 'rgba(255, 255, 255, 0.14)' : 'transparent',
                    color: horizon === h ? '#f3f4f6' : '#9ca3af',
                  }}
                >
                  {h}
                </button>
              ))}
            </div>
          </div>

          {/* Statistical Prediction & Out-of-Sample Accuracy Validation Panel (Phase 7 #18) */}
          <div style={{ padding: 14, borderRadius: 8, background: '#111318', border: '1px solid rgba(255, 255, 255, 0.12)' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 800, fontSize: 13 }}>
                <TrendingUp size={15} style={{ color: '#f3f4f6' }} />
                Statistical Direction Prediction ({ev.actual !== null ? 'POST-RELEASE' : 'PRE-RELEASE'} Model)
              </div>
              <span style={{ fontSize: 10.5, color: '#71717a' }}>
                {loading ? 'Running walk-forward validation...' : activePred?.modelVersion || 'JARVIS-MacroLogit-v1.0'}
              </span>
            </div>

            {activePred && activePred.status === 'VALIDATED' && activePred.validationMetrics ? (
              <>
                {/* Probability Gauges */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10, marginBottom: 12 }}>
                  {[
                    { label: 'UP Probability', val: activePred.probUp, col: '#10b981' },
                    { label: 'DOWN Probability', val: activePred.probDown, col: '#ef4444' },
                    { label: 'NO MATERIAL MOVE', val: activePred.probNoMove, col: '#9ca3af' },
                  ].map((g) => {
                    const pct = Math.round((g.val || 0) * 100);
                    return (
                      <div key={g.label} style={{ padding: 8, borderRadius: 5, background: '#0b0c0f', border: '1px solid rgba(255,255,255,0.06)' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10.5, color: '#9ca3af' }}>
                          <span>{g.label}</span>
                          <strong style={{ color: g.col }}>{pct}%</strong>
                        </div>
                        <div style={{ height: 5, borderRadius: 3, background: 'rgba(255,255,255,0.07)', marginTop: 6, overflow: 'hidden' }}>
                          <div style={{ width: `${pct}%`, height: '100%', background: g.col }} />
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Mandatory Phase 7 #18 Validation Telemetry */}
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(4, 1fr)',
                    gap: 8,
                    padding: 10,
                    borderRadius: 6,
                    background: 'rgba(16, 185, 129, 0.06)',
                    border: '1px solid rgba(16, 185, 129, 0.22)',
                    fontSize: 11,
                  }}
                >
                  <div>
                    <div style={{ color: '#9ca3af', fontSize: 9.5 }}>OOS Accuracy</div>
                    <strong style={{ color: '#34d399', fontSize: 13 }}>
                      {Math.round(activePred.validationMetrics.accuracy * 100)}%
                    </strong>
                  </div>
                  <div>
                    <div style={{ color: '#9ca3af', fontSize: 9.5 }}>Sample Size (N / OOS)</div>
                    <strong>
                      {activePred.validationMetrics.sampleSize} / {activePred.validationMetrics.outOfSampleCount}
                    </strong>
                  </div>
                  <div>
                    <div style={{ color: '#9ca3af', fontSize: 9.5 }}>Precision / Recall</div>
                    <strong>
                      {Math.round(activePred.validationMetrics.precisionMacro * 100)}% /{' '}
                      {Math.round(activePred.validationMetrics.recallMacro * 100)}%
                    </strong>
                  </div>
                  <div>
                    <div style={{ color: '#9ca3af', fontSize: 9.5 }}>Brier / LogLoss</div>
                    <strong>
                      {activePred.validationMetrics.brierScore} / {activePred.validationMetrics.logLoss}
                    </strong>
                  </div>
                </div>
                <div style={{ marginTop: 8, fontSize: 11, color: '#9ca3af', display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
                  <span>
                    <ShieldCheck size={12} style={{ verticalAlign: 'middle', color: '#34d399', marginRight: 4 }} />
                    Validation: {activePred.validationMetrics.calibrationStatus} • Scope: {activePred.validationMetrics.validationScopeLabel}
                  </span>
                  <span>
                    Exp |Move|: {activePred.expectedMoveRangePct ?? '—'}% • Threshold θ: ±{activePred.thresholdReturnPct ?? '—'}%
                  </span>
                </div>
              </>
            ) : (
              <div
                style={{
                  padding: 12,
                  borderRadius: 6,
                  background: 'rgba(245, 158, 11, 0.08)',
                  border: '1px solid rgba(245, 158, 11, 0.3)',
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 10,
                }}
              >
                <AlertTriangle size={18} style={{ color: '#fbbf24', flexShrink: 0, marginTop: 1 }} />
                <div style={{ fontSize: 11.5, lineHeight: 1.45 }}>
                  <strong style={{ color: '#fde68a' }}>
                    {activePred?.status === 'INSUFFICIENT_HISTORICAL_EVIDENCE'
                      ? 'INSUFFICIENT HISTORICAL EVIDENCE'
                      : 'NOT ENOUGH VALIDATED DATA'}
                  </strong>
                  <div style={{ color: '#d4d4d8', marginTop: 3 }}>
                    {activePred?.reasonIfUnavailable ||
                      `Sample size is below the required out-of-sample threshold for ${instrument} • ${ev.title}. JARVIS will not fabricate probability percentages.`}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Indicator Economics & Policy Interpretation (Phase 3 - Instant Client Knowledge Base) */}
          <div style={{ padding: 14, borderRadius: 8, background: '#111318', border: '1px solid rgba(255,255,255,0.08)', fontSize: 12, lineHeight: 1.5 }}>
            <div style={{ fontWeight: 800, fontSize: 13, marginBottom: 8, color: '#f4f4f5', display: 'flex', alignItems: 'center', gap: 6 }}>
              <Activity size={14} style={{ color: '#f3f4f6' }} />
              Economic Indicator Meaning & Monetary Policy Nuance
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div><strong style={{ color: '#9ca3af' }}>What it measures:</strong> {displayExplanation.measures}</div>
              <div><strong style={{ color: '#9ca3af' }}>Why traders care:</strong> {displayExplanation.whyTradersCare}</div>
              <div style={{ color: '#6ee7b7' }}><strong>Higher than forecast:</strong> {displayExplanation.higherThanForecast}</div>
              <div style={{ color: '#fca5a5' }}><strong>Lower than forecast:</strong> {displayExplanation.lowerThanForecast}</div>
              <div style={{ color: '#fde68a', fontSize: 11.5 }}><strong>Policy Context:</strong> {displayExplanation.monetaryPolicyContext}</div>
            </div>
          </div>

          {/* Historical Release Graph & Reactions (SVG Bar Chart + Table) */}
          <div style={{ padding: 14, borderRadius: 8, background: '#111318', border: '1px solid rgba(255,255,255,0.08)' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
              <div style={{ fontWeight: 800, fontSize: 13, display: 'flex', alignItems: 'center', gap: 6 }}>
                <BarChart2 size={14} style={{ color: '#f3f4f6' }} />
                Historical Releases & Surprise Distribution ({histReleased.length} verified prints)
              </div>
            </div>

            {histReleased.length === 0 ? (
              <div style={{ fontSize: 11.5, color: '#9ca3af', padding: '10px 0' }}>
                No historical numerical releases returned yet for series <code>{ev.seriesId}</code> within provider window.
              </div>
            ) : (
              <>
                {/* Crisp inline SVG bar graph of surprises */}
                <svg width="100%" height={90} viewBox="0 0 600 90" style={{ background: '#0a0b0d', borderRadius: 6, marginBottom: 10 }}>
                  <line x1={0} y1={45} x2={600} y2={45} stroke="rgba(148,163,184,0.3)" strokeDasharray="3,3" />
                  {(() => {
                    const vals = histReleased.map((h) => h.surprise ?? h.actual ?? 0);
                    const maxAbs = Math.max(1e-6, ...vals.map((v) => Math.abs(v)));
                    const slotW = 600 / Math.max(1, histReleased.length);
                    return histReleased.map((h, idx) => {
                      const val = h.surprise ?? 0;
                      const barH = Math.max(3, (Math.abs(val) / maxAbs) * 36);
                      const y = val >= 0 ? 45 - barH : 45;
                      const col = val > 0 ? '#10b981' : val < 0 ? '#ef4444' : '#71717a';
                      return (
                        <g key={h.id}>
                          <rect
                            x={idx * slotW + slotW * 0.2}
                            y={y}
                            width={Math.max(4, slotW * 0.6)}
                            height={barH}
                            rx={2}
                            fill={col}
                          />
                          <title>
                            {`${new Date(h.utcTimestampMs).toISOString().slice(0, 10)}: Actual=${h.actual}, Forecast=${h.forecast ?? '—'}, Surprise=${h.surprise ?? '—'}`}
                          </title>
                        </g>
                      );
                    });
                  })()}
                </svg>

                <div style={{ maxHeight: 165, overflowY: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11 }}>
                    <thead>
                      <tr style={{ color: '#9ca3af', borderBottom: '1px solid rgba(255,255,255,0.08)', textAlign: 'left' }}>
                        <th style={{ padding: '4px 6px' }}>Date (UTC)</th>
                        <th style={{ padding: '4px 6px' }}>Actual</th>
                        <th style={{ padding: '4px 6px' }}>Forecast</th>
                        <th style={{ padding: '4px 6px' }}>Surprise</th>
                        <th style={{ padding: '4px 6px' }}>{instrument} ({horizon})</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(bundle?.historicalReactions || []).slice().reverse().slice(0, 12).map((hr, idx) => (
                        <tr key={idx} style={{ borderBottom: '1px solid rgba(255,255,255,0.04)' }}>
                          <td style={{ padding: '4px 6px', color: '#d4d4d8' }}>
                            {new Date(hr.utcTimestampMs).toISOString().slice(0, 10)}
                          </td>
                          <td style={{ padding: '4px 6px', fontWeight: 700 }}>{hr.actual ?? '—'}</td>
                          <td style={{ padding: '4px 6px', color: '#9ca3af' }}>{hr.forecast ?? '—'}</td>
                          <td style={{ padding: '4px 6px', color: (hr.surprise || 0) >= 0 ? '#34d399' : '#f87171', fontWeight: 700 }}>
                            {hr.surprise !== null ? `${hr.surprise > 0 ? '+' : ''}${hr.surprise}` : '—'}
                          </td>
                          <td style={{ padding: '4px 6px', color: hr.returnPct === null ? '#71717a' : hr.returnPct >= 0 ? '#34d399' : '#f87171', fontWeight: 700 }}>
                            {hr.returnPct !== null ? `${hr.returnPct >= 0 ? '+' : ''}${hr.returnPct}%` : 'No overlapping bar'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>

          {/* Instrument Relevance Matrix */}
          <div style={{ padding: 14, borderRadius: 8, background: '#111318', border: '1px solid rgba(255,255,255,0.08)' }}>
            <div style={{ fontWeight: 800, fontSize: 13, marginBottom: 8 }}>Instrument-Specific Sensitivity Map</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {displayImpacts.slice(0, 6).map((m) => (
                  <div
                    key={m.symbol}
                    onClick={() => setInstrument(m.symbol)}
                    style={{
                      padding: '7px 10px',
                      borderRadius: 5,
                      cursor: 'pointer',
                      background: instrument === m.symbol ? '#1c1f26' : '#0b0c0f',
                      border: instrument === m.symbol ? '1px solid rgba(255, 255, 255, 0.25)' : '1px solid rgba(255,255,255,0.06)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 700, fontSize: 11.5, color: '#f4f4f5' }}>
                        {m.symbol} <span style={{ color: '#9ca3af', fontWeight: 500 }}>({m.sensitivityDirection})</span>
                      </div>
                      <div style={{ fontSize: 10.5, color: '#9ca3af' }}>{m.rationale}</div>
                    </div>
                    <div style={{ textAlign: 'right', flexShrink: 0 }}>
                      <strong style={{ color: '#f3f4f6', fontSize: 12 }}>{m.relevanceScore}%</strong>
                      <div style={{ fontSize: 9.5, color: '#71717a' }}>Relevance</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

          {/* JARVIS Structured AI Event Analysis (Phase 8 #20) */}
          {report && (
            <div style={{ padding: 14, borderRadius: 8, background: '#101216', border: '1px solid rgba(255, 255, 255, 0.22)' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 800, fontSize: 13, color: '#f3f4f6' }}>
                  <Bot size={15} />
                  JARVIS AI Event Intelligence ({report.traderActionGuidance})
                </div>
                <button
                  onClick={enhanceWithAi}
                  disabled={aiLoading}
                  style={{
                    background: '#1d2027',
                    border: '1px solid rgba(255, 255, 255, 0.22)',
                    color: '#f3f4f6',
                    padding: '4px 9px',
                    borderRadius: 4,
                    fontSize: 10.5,
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  {aiLoading ? 'Synthesizing...' : 'LLM Summary'}
                </button>
              </div>

              <div style={{ padding: 10, borderRadius: 6, background: '#14161b', border: '1px solid rgba(255, 255, 255, 0.14)', marginBottom: 10, fontSize: 12, fontWeight: 600 }}>
                {report.traderActionSummary}
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 11.5, lineHeight: 1.45 }}>
                <div><strong style={{ color: '#9ca3af' }}>Verified Facts:</strong> {report.verifiedFacts.join(' • ')}</div>
                <div><strong style={{ color: '#f3f4f6' }}>Statistical Output:</strong> {report.statisticalModelOutput}</div>
                <div><strong style={{ color: '#34d399' }}>Validation Evidence:</strong> {report.confidenceAndValidation}</div>
                <div><strong style={{ color: '#f87171' }}>Invalidation:</strong> {report.invalidationConditions}</div>
                <div><strong style={{ color: '#fbbf24' }}>Uncertainties:</strong> {report.uncertaintiesAndSpeculation.join(' ')}</div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
