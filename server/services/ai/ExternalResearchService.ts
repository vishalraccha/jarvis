/**
 * JARVIS External Research & Macro Intelligence Service
 * Retrieves verified economic calendar releases and official central-bank headlines
 * backed by NewsPersistenceStore + CalendarProviders (never hardcoded mock items).
 */

import type { ExternalNewsItem } from '../../../src/types/ai.js';
import { doesEventAffectInstrument } from '../../../src/services/news/EconomicKnowledgeBase.js';
import { newsPersistenceStore } from '../news/NewsPersistenceStore.js';
import { newsSyncOrchestrator } from '../news/NewsSyncOrchestrator.js';

class ExternalResearchService {
  /**
   * Return verified macro releases & central bank headlines relevant to the requested symbol
   */
  public async getMacroIntelligence(symbol: string = 'XAUUSD'): Promise<ExternalNewsItem[]> {
    await newsSyncOrchestrator.init();
    const now = Date.now();
    const events = newsPersistenceStore.getEvents(now - 24 * 3600_000, now + 48 * 3600_000);
    const headlines = newsPersistenceStore.getHeadlines(20);

    const items: ExternalNewsItem[] = [];

    // Upcoming & recently released high/medium impact economic releases
    for (const ev of events) {
      if (ev.impact === 'low' || ev.impact === 'holiday') continue;
      if (doesEventAffectInstrument(ev, symbol) < 40) continue;
      const actStr = ev.actual !== null ? `Actual ${ev.actual}` : 'Pending release';
      const fcStr = ev.forecast !== null ? `Forecast ${ev.forecast}` : 'No forecast';
      items.push({
        id: `ev_${ev.id}`,
        headline: `[${ev.currency} ${ev.impact.toUpperCase()}] ${ev.title}: ${actStr} (${fcStr}, Prev ${ev.previous ?? 'N/A'})`,
        source: ev.officialSource || `${ev.provider.toUpperCase()} Calendar`,
        timestamp: ev.utcTimestampMs,
        impact: ev.impact === 'high' ? 'high' : 'medium',
        category: ev.category === 'central_bank' || ev.category === 'interest_rates' ? 'central_bank' : 'economic_data',
      });
    }

    // Verified RSS / wire central bank headlines
    for (const h of headlines) {
      if (h.isRepublish) continue;
      items.push({
        id: h.id,
        headline: h.title,
        source: h.publisher,
        timestamp: h.publishedAtMs,
        impact: h.credibilityTier === 'TIER_1_OFFICIAL' ? 'high' : 'medium',
        category: h.publisher.includes('Bank') || h.publisher.includes('Federal') || h.publisher.includes('ECB') ? 'central_bank' : 'market_update',
      });
    }

    return items.sort((a, b) => Math.abs(a.timestamp - now) - Math.abs(b.timestamp - now)).slice(0, 15);
  }
}

export const externalResearchService = new ExternalResearchService();
