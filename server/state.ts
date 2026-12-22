import { readdir, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FootballDataService,
  MatchPredictor,
  parseFootballDataCsv,
  type FitReport,
  type MatchResult,
} from './engine.ts';

const here = dirname(fileURLToPath(import.meta.url));
export const DATA_DIR =
  process.env.FPW_DATA_DIR ?? resolve(here, '../../football-parlay-engine/data');
export const OFFLINE = process.env.FPW_OFFLINE === '1';

export interface AppState {
  mode: 'live' | 'local';
  service?: FootballDataService;
  predictor: MatchPredictor;
  history: MatchResult[];
  fitReport: FitReport;
  loadedAt: string;
}

let cachedState: AppState | null = null;

export function todayLocal(): string {
  return new Date().toLocaleDateString('sv-SE');
}

async function loadLocalHistory(dataDir: string): Promise<MatchResult[]> {
  const entries = await readdir(dataDir, { withFileTypes: true }).catch(() => []);
  const seasons = entries
    .filter((e) => e.isDirectory() && /^\d{4}$/.test(e.name))
    .map((e) => e.name)
    .sort();

  const all: MatchResult[] = [];
  for (const season of seasons) {
    const seasonDir = join(dataDir, season);
    const files = await readdir(seasonDir).catch(() => [] as string[]);
    for (const f of files) {
      if (!f.endsWith('.csv')) continue;
      const text = await readFile(join(seasonDir, f), 'utf8');
      all.push(...parseFootballDataCsv(text).results);
    }
  }
  return all.sort((a, b) => a.date.localeCompare(b.date));
}

async function initState(): Promise<AppState> {
  if (!OFFLINE) {
    try {
      const service = new FootballDataService({
        apiFootballKey: process.env.API_FOOTBALL_KEY,
        footballDataOrgKey: process.env.FOOTBALL_DATA_ORG_KEY,
        oddsApiKey: process.env.ODDS_API_KEY,
      });
      const timeout = new Promise<MatchResult[]>((resolveTimeout) => {
        setTimeout(() => resolveTimeout([]), 25_000).unref();
      });
      const history = await Promise.race([service.loadHistory(), timeout]);
      if (history.length >= 500) {
        const predictor = await service.getPredictor();
        const fitReport = service.lastFitReport ?? predictor.fit(history);
        const state: AppState = {
          mode: 'live',
          service,
          predictor,
          history,
          fitReport,
          loadedAt: new Date().toISOString(),
        };
        cachedState = state;
        return state;
      }
    } catch {
      // Fall back to local bundled CSV data
    }
  }

  const history = await loadLocalHistory(DATA_DIR);
  const predictor = new MatchPredictor();
  const fitReport = predictor.fit(history);
  const state: AppState = {
    mode: 'local',
    predictor,
    history,
    fitReport,
    loadedAt: new Date().toISOString(),
  };
  cachedState = state;
  return state;
}

export const ready: Promise<AppState> = initState();

export function isReady(): boolean {
  return cachedState !== null;
}

export async function getState(): Promise<AppState> {
  return cachedState ?? ready;
}
