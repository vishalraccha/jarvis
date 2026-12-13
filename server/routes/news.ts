/**
 * JARVIS Live News & Economic Calendar Backend API Router
 * Mounted at /api/news
 * Supports Calendar retrieval, Event Detail + History + Pre/Post Predictions,
 * Live SSE streaming with missed-event recovery, Prediction Audit History,
 * Risk evaluation for ANALYZE TRADE, and secure backend provider credential storage.
 */

import { Router, Request, Response } from 'express';
import { newsSyncOrchestrator } from '../services/news/NewsSyncOrchestrator.js';
import { newsKeyManager, PaidNewsProviderKeyId } from '../services/news/NewsKeyManager.js';
import { newsPersistenceStore } from '../services/news/NewsPersistenceStore.js';
import { statisticalPredictionEngine } from '../services/news/StatisticalPredictionEngine.js';
import type { CalendarProviderId, PredictionHorizon } from '../../src/types/news.js';
import { aiKeyManager } from '../services/ai/AIKeyManager.js';

export const newsRouter = Router();

/**
 * GET /api/news/calendar
 * Returns economic events in UTC, verified macro headlines, and provider telemetry.
 */
newsRouter.get('/calendar', async (req: Request, res: Response) => {
  try {
    const fromMs = req.query.fromMs ? Number(req.query.fromMs) : undefined;
    const toMs = req.query.toMs ? Number(req.query.toMs) : undefined;
    const data = await newsSyncOrchestrator.getCalendarWindow(fromMs, toMs);
    res.setHeader('Cache-Control', 'no-cache');
    res.json({
      status: 'ok',
      ...data,
      serverTimestampMs: Date.now(),
    });
  } catch (err: any) {
    res.status(500).json({ error: 'Calendar query failed', message: err.message });
  }
});

/**
 * POST /api/news/sync
 * Trigger immediate backend calendar + RSS synchronization
 */
newsRouter.post('/sync', async (_req: Request, res: Response) => {
  try {
    const result = await newsSyncOrchestrator.syncNow('incremental');
    res.json({ status: 'ok', ...result });
  } catch (err: any) {
    res.status(500).json({ error: 'Sync failed', message: err.message });
  }
});

/**
 * GET /api/news/stream
 * Live SSE broadcast for instant actual releases, forecast changes, previous revisions,
 * time changes, and macro headline updates. Supports `sinceMs` recovery on reconnect.
 */
newsRouter.get('/stream', async (req: Request, res: Response) => {
  await newsSyncOrchestrator.init();
  const sinceMs = req.query.sinceMs ? Number(req.query.sinceMs) : 0;

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  // Send immediate snapshot status + initial recent window
  const initData = await newsSyncOrchestrator.getCalendarWindow(
    Date.now() - 45 * 86_400_000,
    Date.now() + 21 * 86_400_000
  );
  res.write(
    `data: ${JSON.stringify({
      type: 'snapshot',
      timestampMs: Date.now(),
      events: initData.events,
      headlines: initData.headlines,
      providerStatus: initData.status,
    })}\n\n`
  );

  const unsubscribe = newsSyncOrchestrator.subscribeSse((ev) => {
    try {
      res.write(`data: ${JSON.stringify(ev)}\n\n`);
    } catch {}
  }, sinceMs);

  const heartbeat = setInterval(() => {
    try {
      res.write(`: heartbeat ${Date.now()}\n\n`);
    } catch {}
  }, 20_000);

  req.on('close', () => {
    clearInterval(heartbeat);
    unsubscribe();
  });
});

/**
 * GET /api/news/event/:id
 * Full event inspection bundle: indicator explanation, history, market reactions,
 * affected instruments, and PRE-RELEASE / POST-RELEASE statistical predictions.
 */
newsRouter.get('/event/:id', async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    const instrument = String(req.query.instrument || 'XAUUSD');
    const horizon = (String(req.query.horizon || '15m') as PredictionHorizon);
    const minSamples = req.query.minSampleSize ? Number(req.query.minSampleSize) : 15;

    const bundle = await newsSyncOrchestrator.getEventDetailBundle(
      id,
      instrument,
      horizon,
      minSamples
    );
    if (!bundle) {
      res.status(404).json({ error: 'Economic event not found' });
      return;
    }
    res.json({ status: 'ok', ...bundle });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to inspect economic event', message: err.message });
  }
});

/**
 * POST /api/news/explain
 * Structured AI explanation layer anchored strictly to statistical model output.
 */
newsRouter.post('/explain', async (req: Request, res: Response) => {
  try {
    const {
      eventId,
      instrument = 'XAUUSD',
      horizon = '15m',
      timezone = 'Asia/Kolkata',
      minSampleSize = 15,
      useLlm = false,
    } = req.body || {};

    if (!eventId) {
      res.status(400).json({ error: 'eventId is required' });
      return;
    }

    const bundle = await newsSyncOrchestrator.getEventDetailBundle(
      String(eventId),
      String(instrument),
      horizon as PredictionHorizon,
      Number(minSampleSize) || 15
    );
    if (!bundle) {
      res.status(404).json({ error: 'Event not found' });
      return;
    }

    const report = newsSyncOrchestrator.buildAIEventExplanation({
      event: bundle.event,
      instrument: String(instrument),
      timezone: String(timezone),
      prePrediction: bundle.preReleasePrediction,
      postPrediction: bundle.postReleasePrediction,
    });

    // Optional LLM narrative polish ONLY if configured on backend & requested (never modifies numeric probabilities)
    if (useLlm) {
      try {
        const statuses = aiKeyManager.getAllStatuses();
        const activeAi = statuses.find((s) => s.hasKey && s.enabled);
        if (activeAi) {
          const prompt = `Summarize this macro release for a trader in 3 concise sentences using ONLY these verified numbers. Do NOT invent any probabilities.\nEvent: ${report.whatIsHappening}\nNumbers: ${report.consensusForecast}\nStatistical Output: ${report.statisticalModelOutput}\nValidation: ${report.confidenceAndValidation}\nGuidance: ${report.traderActionSummary}`;
          const aiRes = await aiKeyManager.executeChat(activeAi.provider, activeAi.model, [
            { role: 'system', content: 'You are JARVIS Macro Intelligence. Never fabricate statistics or forecasts.' },
            { role: 'user', content: prompt },
          ], 0.15);
          if (aiRes?.content) {
            report.traderActionSummary = aiRes.content.slice(0, 500);
            report.generatedBy = 'LLM_AUGMENTED';
          }
        }
      } catch {
        // Fallback silently to statistical template
      }
    }

    res.json({ status: 'ok', report });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to generate explanation', message: err.message });
  }
});

/**
 * GET /api/news/risk
 * News Risk & AI ANALYZE TRADE macro integration endpoint for a given instrument
 */
newsRouter.get('/risk', async (req: Request, res: Response) => {
  try {
    const instrument = String(req.query.instrument || req.query.symbol || 'XAUUSD');
    const horizon = (String(req.query.horizon || '15m') as PredictionHorizon);
    const minSamples = req.query.minSampleSize ? Number(req.query.minSampleSize) : 15;
    const summary = await newsSyncOrchestrator.getNewsRiskSummaryForInstrument(
      instrument,
      horizon,
      minSamples
    );
    res.json({ status: 'ok', risk: summary });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to assess news risk', message: err.message });
  }
});

/**
 * GET /api/news/predictions/history
 * Versioned historical prediction tracking + realized outcome accuracy telemetry
 */
newsRouter.get('/predictions/history', async (req: Request, res: Response) => {
  try {
    await newsSyncOrchestrator.init();
    await statisticalPredictionEngine.reconcileExpiredPredictions().catch(() => 0);
    const limit = req.query.limit ? Number(req.query.limit) : 100;
    const records = newsPersistenceStore.getPredictionHistory(limit);
    res.json({ status: 'ok', records });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to fetch prediction history', message: err.message });
  }
});

/**
 * GET/POST/DELETE /api/news/config
 * Backend-only provider selection & API credential management (never returns plaintext keys!)
 */
newsRouter.get('/config', (_req: Request, res: Response) => {
  res.json({
    status: 'ok',
    config: newsKeyManager.getMaskedStatus(),
    providerStatus: newsSyncOrchestrator.getStatus(),
  });
});

newsRouter.post('/config', async (req: Request, res: Response) => {
  try {
    const { activeProvider, pollIntervalSec, providerKeyId, apiKey } = req.body || {};
    if (
      activeProvider &&
      ['biquote', 'faireconomy', 'finnhub', 'trading_economics', 'fred'].includes(activeProvider)
    ) {
      newsKeyManager.setActiveProvider(activeProvider as CalendarProviderId);
    }
    if (typeof pollIntervalSec === 'number') {
      newsKeyManager.setPollIntervalSec(pollIntervalSec);
      newsSyncOrchestrator.restartPollingLoop();
    }
    if (providerKeyId && typeof apiKey === 'string') {
      if (!['finnhub', 'trading_economics', 'fred'].includes(providerKeyId)) {
        res.status(400).json({ error: 'Invalid providerKeyId' });
        return;
      }
      newsKeyManager.setKey(providerKeyId as PaidNewsProviderKeyId, apiKey);
    }
    const syncRes = await newsSyncOrchestrator.syncNow('incremental');
    res.json({
      status: 'ok',
      config: newsKeyManager.getMaskedStatus(),
      sync: syncRes,
    });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to update news config', message: err.message });
  }
});

newsRouter.delete('/config/key/:provider', (req: Request, res: Response) => {
  const p = String(req.params.provider) as PaidNewsProviderKeyId;
  if (!['finnhub', 'trading_economics', 'fred'].includes(p)) {
    res.status(400).json({ error: 'Invalid provider key ID' });
    return;
  }
  newsKeyManager.removeKey(p);
  res.json({ status: 'ok', config: newsKeyManager.getMaskedStatus() });
});
