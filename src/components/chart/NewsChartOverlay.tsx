/**
 * JARVIS On-Chart Economic Event Timeline Markers & Highlight Windows
 * Aligns 1:1 with Lightweight Charts timeScale() without touching OHLC candlesticks.
 */

import React, { useEffect, useRef, useState, useCallback } from 'react';
import { IChartApi } from 'lightweight-charts';
import { EconomicEvent } from '../../types/news';
import {
  doesEventAffectInstrument,
  formatEconomicValue,
  formatTimestampInTimezone,
} from '../../services/news/EconomicKnowledgeBase';
import { newsClientService } from '../../services/news/NewsClientService';

interface NewsChartOverlayProps {
  chart: IChartApi | null;
  symbol: string;
  subscribeChartRender?: (cb: () => void) => () => void;
  width: number;
  height: number;
  onOpenNewsTerminal?: (eventId?: string) => void;
}

interface ProjectedMarker {
  event: EconomicEvent;
  x: number;
  xStart: number;
  xEnd: number;
  color: string;
}

export const NewsChartOverlay: React.FC<NewsChartOverlayProps> = ({
  chart,
  symbol,
  subscribeChartRender,
  width,
  height,
  onOpenNewsTerminal,
}) => {
  const [state, setState] = useState(() => newsClientService.getState());
  const [markers, setMarkers] = useState<ProjectedMarker[]>([]);
  const [hovered, setHovered] = useState<{ marker: ProjectedMarker; clientX: number; clientY: number } | null>(null);
  const projectRef = useRef<() => void>(() => {});

  useEffect(() => {
    newsClientService.startLiveStream();
    const unsub = newsClientService.subscribe(() => {
      setState({ ...newsClientService.getState() });
    });
    return () => { unsub(); };
  }, []);

  const recompute = useCallback(() => {
    const cfg = state.settings.chartOverlay;
    if (!chart || !cfg.enabled || width <= 0 || height <= 0) {
      setMarkers([]);
      return;
    }

    const ts = chart.timeScale();
    const visibleRange = ts.getVisibleRange();
    if (!visibleRange) {
      setMarkers([]);
      return;
    }
    const fromSec =
      typeof visibleRange.from === 'number'
        ? visibleRange.from
        : (visibleRange.from as any)?.timestamp || 0;
    const toSec =
      typeof visibleRange.to === 'number'
        ? visibleRange.to
        : (visibleRange.to as any)?.timestamp || 0;
    if (!fromSec || !toSec) return;

    const preMs = Math.max(0, cfg.preEventHighlightMinutes) * 60_000;
    const postMs = Math.max(0, cfg.postEventHighlightMinutes) * 60_000;

    const relevant = state.events.filter((ev) => {
      if (ev.impact === 'holiday') return false;
      if (ev.impact === 'high' && !cfg.showHighImpact) return false;
      if (ev.impact === 'medium' && !cfg.showMediumImpact) return false;
      if (ev.impact === 'low' && !cfg.showLowImpact) return false;
      if (doesEventAffectInstrument(ev, symbol) < 35) return false;
      const evSec = Math.floor(ev.utcTimestampMs / 1000);
      return evSec >= fromSec - 1800 && evSec <= toSec + 7200;
    });

    const out: ProjectedMarker[] = [];
    for (const ev of relevant.slice(0, 18)) {
      const evSec = Math.floor(ev.utcTimestampMs / 1000);
      const x = ts.timeToCoordinate(evSec as any);
      if (x === null || x < -40 || x > width + 40) continue;

      const xStartRaw = ts.timeToCoordinate(Math.floor((ev.utcTimestampMs - preMs) / 1000) as any);
      const xEndRaw = ts.timeToCoordinate(Math.floor((ev.utcTimestampMs + postMs) / 1000) as any);
      const xStart = xStartRaw !== null ? xStartRaw : x - 12;
      const xEnd = xEndRaw !== null ? xEndRaw : x + 12;

      const color =
        ev.impact === 'high'
          ? '#ef4444'
          : ev.impact === 'medium'
            ? '#f59e0b'
            : '#9ca3af';

      out.push({ event: ev, x, xStart, xEnd, color });
    }
    setMarkers(out);
  }, [chart, state, symbol, width, height]);

  projectRef.current = recompute;

  useEffect(() => {
    recompute();
    const unsub = subscribeChartRender ? subscribeChartRender(() => projectRef.current()) : undefined;
    const interval = setInterval(() => projectRef.current(), 5000);
    return () => {
      if (unsub) unsub();
      clearInterval(interval);
    };
  }, [recompute, subscribeChartRender]);

  if (!state.settings.chartOverlay.enabled || markers.length === 0) return null;

  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        zIndex: 8,
        pointerEvents: 'none',
        overflow: 'hidden',
      }}
    >
      {markers.map((m) => {
        const spanW = Math.max(6, Math.abs(m.xEnd - m.xStart));
        return (
          <React.Fragment key={m.event.id}>
            {/* Pre/Post Event Shaded Band */}
            <div
              style={{
                position: 'absolute',
                top: 0,
                bottom: 26,
                left: Math.min(m.xStart, m.xEnd),
                width: spanW,
                background: `${m.color}12`,
                borderLeft: `1px dashed ${m.color}55`,
                pointerEvents: 'none',
              }}
            />

            {/* Clickable Bottom Timeline News Pill */}
            <div
              onMouseEnter={(e) => setHovered({ marker: m, clientX: e.clientX, clientY: e.clientY })}
              onMouseLeave={() => setHovered(null)}
              onClick={() => onOpenNewsTerminal?.(m.event.id)}
              style={{
                position: 'absolute',
                bottom: 30,
                left: m.x - 16,
                width: 32,
                height: 18,
                borderRadius: 4,
                background: '#0c0d10',
                border: `1px solid ${m.color}`,
                color: m.color,
                fontSize: 9,
                fontWeight: 800,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
                pointerEvents: 'auto',
                boxShadow: `0 2px 8px rgba(0,0,0,0.6)`,
              }}
            >
              {m.event.currency}
            </div>
          </React.Fragment>
        );
      })}

      {/* Hover Tooltip with Countdown & Forecast/Actual */}
      {hovered && (
        <div
          style={{
            position: 'fixed',
            left: Math.max(12, Math.min((typeof window !== 'undefined' ? window.innerWidth : 1200) - 270, hovered.clientX + 12)),
            top: Math.max(52, hovered.clientY - 120),
            width: 255,
            zIndex: 99,
            background: 'rgba(14, 15, 18, 0.97)',
            border: `1px solid ${hovered.marker.color}`,
            borderRadius: 6,
            padding: '8px 10px',
            fontSize: 11,
            color: '#d4d4d8',
            pointerEvents: 'none',
            boxShadow: '0 10px 28px rgba(0,0,0,0.75)',
          }}
        >
          <div style={{ fontWeight: 800, color: hovered.marker.color, marginBottom: 3 }}>
            {hovered.marker.event.impact.toUpperCase()} • {hovered.marker.event.currency}
          </div>
          <div style={{ fontWeight: 700, color: '#f4f4f5', marginBottom: 4 }}>{hovered.marker.event.title}</div>
          <div style={{ fontSize: 10, color: '#9ca3af', marginBottom: 4 }}>
            {formatTimestampInTimezone(hovered.marker.event.utcTimestampMs, state.settings.timezone).fullLabel}
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10.5 }}>
            <span>
              Act: <strong style={{ color: '#34d399' }}>
                {hovered.marker.event.actual !== null
                  ? formatEconomicValue(hovered.marker.event.actual, hovered.marker.event.unit, hovered.marker.event.multiplier, hovered.marker.event.digits)
                  : 'PENDING'}
              </strong>
            </span>
            <span>
              Fc: <strong>{formatEconomicValue(hovered.marker.event.forecast, hovered.marker.event.unit, hovered.marker.event.multiplier, hovered.marker.event.digits)}</strong>
            </span>
            <span>
              Prv: <span>{formatEconomicValue(hovered.marker.event.previous, hovered.marker.event.unit, hovered.marker.event.multiplier, hovered.marker.event.digits)}</span>
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
