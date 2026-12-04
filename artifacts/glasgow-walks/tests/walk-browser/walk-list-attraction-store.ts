export class CatalogueError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CatalogueError';
  }
}

export type ManagedAttraction = {
  id: string;
  name: string;
  description: string;
  place: string;
  theme: string;
  lat: number;
  lon: number;
  published: boolean;
};

const sources: { deferred: boolean; requests: { resolve: (rows: ManagedAttraction[]) => void; reject: (error: Error) => void }[] } = { deferred: false, requests: [] };
Object.assign(window, { walkSourcesFixture: sources });

export function listAttractionCategories() {
  return Promise.resolve(['History', 'Museums']);
}

export function listManagedAttractions(): Promise<ManagedAttraction[]> {
  return sources.deferred ? new Promise((resolve, reject) => sources.requests.push({ resolve, reject })) : Promise.resolve([]);
}