import { parseJSON } from '../utils';

/**
 * Which of the family's own streaming services a title is on, from its cached
 * TMDB data. `ads` is included so free-with-ads services (Tubi, Pluto) count.
 *
 * @param {string|null} watchProviders the title's `watch_providers` JSON
 * @param {Set<number>} myServiceIds
 */
export function myProviders(watchProviders, myServiceIds) {
  const wp = parseJSON(watchProviders, null);
  if (!wp) return [];
  const all = [...(wp.flatrate || []), ...(wp.free || []), ...(wp.ads || [])];
  const unique = [...new Map(all.map((p) => [p.provider_id, p])).values()];
  return unique.filter((p) => myServiceIds.has(p.provider_id));
}
