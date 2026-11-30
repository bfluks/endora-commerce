import type { EntityManager } from '@mikro-orm/postgresql';
import type { SearchReindexPort } from '@endora-commerce/contracts';
import type { SearchEventSubscriber } from './search-event-subscriber.js';
import type { SearchIndexer } from './search-indexer.js';

/**
 * `searchReindexPort` over the module's one indexer and subscriber (T143a): a full reindex runs
 * at once, as the `search:reindex` CLI and the admin "Reindex products" button run it; a list of
 * products is **marked** for the index-sync drain like any per-product update (spec 193, research
 * R-22 item 1 — one writer to the index), and is written at once only where the composition has no
 * queue connection.
 */
export function createSearchReindexPort(deps: {
  readonly emFactory: () => EntityManager;
  readonly indexer: Pick<SearchIndexer, 'reindexAllChannels'>;
  readonly subscriber: Pick<SearchEventSubscriber, 'markProducts'>;
}): SearchReindexPort {
  return {
    async reindexAll(): Promise<{ documentCount: number }> {
      const results = await deps.indexer.reindexAllChannels(deps.emFactory());
      return { documentCount: results.reduce((sum, r) => sum + r.documentCount, 0) };
    },
    async reindexProducts(productIds: readonly string[]): Promise<void> {
      await deps.subscriber.markProducts(productIds, 'organization.merge');
    },
  };
}
