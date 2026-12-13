/**
 * Institutional Big Trades & Volume Dot Detail Popup (Phase 7)
 * Supports both hover inspection and click-to-pin detail breakdown.
 * Never shows unavailable fields as zero.
 */

import React from 'react';
import { X } from 'lucide-react';
import { BigTradeEvent, VolumeDotBucket } from '../../types/bigTrades';
import { formatNotional, formatPrice, formatQuantity, formatTimePrecise } from '../../utils/formatters';

interface BigTradesPopupProps {
  event: BigTradeEvent | null;
  volumeDot: VolumeDotBucket | null;
  unitLabel: string;
  priceDecimals?: number;
  cursorX: number;
  cursorY: number;
  pinned?: boolean;
  onClose?: () => void;
}

function Row({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, fontSize: 11, lineHeight: 1.5 }}>
      <span style={{ color: '#94a3b8' }}>{label}</span>
      <span style={{ color: color || '#e2e8f0', fontWeight: 600, textAlign: 'right' }}>{value}</span>
    </div>
  );
}

export const BigTradesPopup: React.FC<BigTradesPopupProps> = ({
  event,
  volumeDot,
  unitLabel,
  priceDecimals = 2,
  cursorX,
  cursorY,
  pinned = false,
  onClose,
}) => {
  if (!event && !volumeDot) return null;

  const left = Math.max(12, Math.min(typeof window !== 'undefined' ? window.innerWidth - 330 : 800, cursorX + 16));
  const top = Math.max(12, Math.min(typeof window !== 'undefined' ? window.innerHeight - 380 : 600, cursorY - 90));

  if (volumeDot && !event) {
    const sideColor =
      volumeDot.dominantSide === 'buy'
        ? '#00e5c8'
        : volumeDot.dominantSide === 'sell'
          ? '#ff4d6d'
          : '#94a3b8';

    return (
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          position: 'fixed',
          left,
          top,
          width: 280,
          zIndex: 60,
          background: 'rgba(10, 15, 28, 0.96)',
          border: `1px solid ${sideColor}55`,
          borderLeft: `3px solid ${sideColor}`,
          borderRadius: 7,
          padding: '10px 12px',
          boxShadow: '0 10px 30px rgba(0, 0, 0, 0.65)',
          backdropFilter: 'blur(8px)',
          pointerEvents: pinned ? 'auto' : 'none',
          color: '#f1f5f9',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
          <span style={{ fontSize: 11, fontWeight: 800, color: sideColor, letterSpacing: '0.04em' }}>
            VOLUME DOT AGGREGATE
          </span>
          {pinned && onClose && (
            <button onClick={onClose} style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer', padding: 0 }}>
              <X size={13} />
            </button>
          )}
        </div>
        <Row label="Bucket Price" value={formatPrice(volumeDot.price, priceDecimals)} />
        <Row label="Total Volume" value={`${formatQuantity(volumeDot.totalQty, 2)} ${unitLabel}`} color="#38bdf8" />
        <Row label="Notional" value={formatNotional(volumeDot.notional)} />
        <Row
          label="Aggressor Buy"
          value={`${formatQuantity(volumeDot.buyQty, 2)} (${(volumeDot.buyRatio * 100).toFixed(0)}%)`}
          color="#00e5c8"
        />
        <Row
          label="Aggressor Sell"
          value={`${formatQuantity(volumeDot.sellQty, 2)} (${(volumeDot.sellRatio * 100).toFixed(0)}%)`}
          color="#ff4d6d"
        />
        {volumeDot.unknownQty > 0 && (
          <Row label="Unknown Side" value={`${formatQuantity(volumeDot.unknownQty, 2)} ${unitLabel}`} color="#94a3b8" />
        )}
        <Row label="Executions" value={String(volumeDot.tradeCount)} />
        <Row label="Window" value={formatTimePrecise(volumeDot.timestamp)} />
      </div>
    );
  }

  if (!event) return null;

  const sideColor =
    event.side === 'buy' ? '#00e5c8' : event.side === 'sell' ? '#ff4d6d' : '#94a3b8';
  const sideLabel =
    event.side === 'buy'
      ? 'BUY (Aggressive Ask)'
      : event.side === 'sell'
        ? 'SELL (Aggressive Bid)'
        : 'UNKNOWN SIDE';
  const qualityLabel =
    event.dataQuality === 'verified_exchange_trade'
      ? 'Verified Execution Tape'
      : event.dataQuality === 'mbo_order_level'
        ? 'MBO Order-Level'
        : event.dataQuality === 'estimated_aggressor'
          ? 'Estimated Aggressor'
          : event.dataQuality;

  const bidAskText =
    event.nearbyBid !== null && event.nearbyAsk !== null
      ? `${formatPrice(event.nearbyBid, priceDecimals)} / ${formatPrice(event.nearbyAsk, priceDecimals)}`
      : null;

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      style={{
        position: 'fixed',
        left,
        top,
        width: 312,
        zIndex: 60,
        background: 'rgba(10, 15, 28, 0.97)',
        border: `1px solid ${sideColor}55`,
        borderLeft: `3px solid ${sideColor}`,
        borderRadius: 7,
        padding: '10px 12px',
        boxShadow: '0 12px 32px rgba(0, 0, 0, 0.7)',
        backdropFilter: 'blur(8px)',
        pointerEvents: pinned ? 'auto' : 'none',
        color: '#f1f5f9',
      }}
    >
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6, paddingBottom: 6, borderBottom: '1px solid rgba(255,255,255,0.08)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span style={{ fontSize: 11.5, fontWeight: 800, color: sideColor }}>
            {event.instrument} • {sideLabel}
          </span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span
            style={{
              fontSize: 9.5,
              fontWeight: 700,
              padding: '1px 5px',
              borderRadius: 3,
              background: event.isHistorical ? 'rgba(148,163,184,0.18)' : 'rgba(16,185,129,0.2)',
              color: event.isHistorical ? '#cbd5e1' : '#34d399',
            }}
          >
            {event.isHistorical ? 'HISTORICAL' : 'LIVE'}
          </span>
          {pinned && onClose && (
            <button onClick={onClose} style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer', padding: 0 }}>
              <X size={14} />
            </button>
          )}
        </div>
      </div>

      {/* Core Execution Metrics */}
      <Row label="Provider" value={event.provider} color="#38bdf8" />
      <Row label="Timestamp" value={formatTimePrecise(event.timestamp)} />
      <Row label="Execution Price" value={formatPrice(event.price, priceDecimals)} color="#f8fafc" />
      <Row label="Trade Volume" value={`${formatQuantity(event.quantity, 3)} ${unitLabel}`} color={sideColor} />
      <Row label="Est. Notional" value={formatNotional(event.notional)} />
      <Row
        label="Aggressor Class"
        value={
          event.aggressorMethod === 'EXCHANGE_REPORTED'
            ? 'Exchange Flag'
            : event.aggressorMethod === 'ESTIMATED_QUOTE_RULE'
              ? 'ESTIMATED (Quote Rule)'
              : 'UNKNOWN'
        }
        color={event.aggressorMethod === 'ESTIMATED_QUOTE_RULE' ? '#fbbf24' : '#e2e8f0'}
      />
      <Row label="Trade Mode" value={`${event.mode} (${event.executionCount} fill${event.executionCount > 1 ? 's' : ''})`} />
      <Row label="Threshold Used" value={`${formatQuantity(event.thresholdUsed, 2)} ${unitLabel}`} />
      {event.relativeSizeVsAvg !== null && (
        <Row label="Size vs Recent Avg" value={`${event.relativeSizeVsAvg.toFixed(2)}×`} color="#a78bfa" />
      )}
      {event.sessionVolumePct !== null && event.sessionVolumePct > 0 && (
        <Row
          label="% Session Volume"
          value={event.sessionVolumePct < 0.001 ? '<0.001%' : `${event.sessionVolumePct.toFixed(3)}%`}
        />
      )}
      {bidAskText && <Row label="Nearby Bid / Ask" value={bidAskText} />}
      {event.mode === 'MBO' && event.mboOrderType && (
        <Row label="MBO Order Type" value={event.mboOrderType.replace('_', ' ').toUpperCase()} color="#38bdf8" />
      )}
      {event.mboOrderId && <Row label="MBO Order ID" value={event.mboOrderId} />}
      {event.tradeCondition && <Row label="Trade Condition" value={event.tradeCondition} />}
      <div style={{ marginTop: 6, paddingTop: 5, borderTop: '1px solid rgba(255,255,255,0.07)' }}>
        <Row label="Data Source" value={event.dataSource} color="#94a3b8" />
        <Row label="Data Quality" value={qualityLabel} color="#34d399" />
      </div>
    </div>
  );
};
