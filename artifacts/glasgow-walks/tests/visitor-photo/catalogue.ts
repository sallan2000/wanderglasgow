import { fixtureAttractions } from '../walk-browser/map-fixture-state';
export class CatalogueError extends Error {}
export const state = { loads: 0, fail: false, failAfterFirst: false, rows: fixtureAttractions as any[], afterFirstRows: null as any[] | null, defer: false, pending: [] as Array<{ signal?: AbortSignal; resolve: (value: { attractions: any[] }) => void }> };
export async function loadPublicCatalogue(signal?: AbortSignal) {
  state.loads++;
  if (state.fail || (state.failAfterFirst && state.loads > 1)) throw new Error('offline');
  if (state.defer) return new Promise<{ attractions: any[] }>(resolve => state.pending.push({ signal, resolve }));
  return { attractions: state.loads > 1 && state.afterFirstRows !== null ? state.afterFirstRows : state.rows };
}
