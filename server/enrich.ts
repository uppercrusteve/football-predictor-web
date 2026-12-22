import {
  priceFor,
  quoteMarkets,
  type MatchPrediction,
  type MatchResult,
  type OddsSet,
} from './engine.ts';

export const LEAGUE_NAMES: Record<string, string> = {
  E0: '英超',
  E1: '英冠',
  E2: '英甲',
  E3: '英乙',
  EC: '英议联',
  SP1: '西甲',
  SP2: '西乙',
  D1: '德甲',
  D2: '德乙',
  I1: '意甲',
  I2: '意乙',
  F1: '法甲',
  F2: '法乙',
  N1: '荷甲',
  N0: '荷甲',
  P1: '葡超',
  T1: '土超',
  B1: '比甲',
  G1: '希腊超',
  SC0: '苏超',
  SC1: '苏冠',
  SC2: '苏甲',
  SC3: '苏乙',
};

export function leagueName(code: string): string {
  return LEAGUE_NAMES[code] ?? code;
}

export interface EnrichedMarket {
  market: string;
  selection: string;
  line?: number;
  label: string;
  win: number;
  push: number;
  lose: number;
  fairPrice: number;
  price: number | null;
  ev: number | null;
}

export interface EnrichedPrediction {
  matchId: string;
  league: string;
  leagueName: string;
  date: string;
  kickoff?: string;
  home: string;
  away: string;
  lam: number;
  mu: number;
  p: MatchPrediction['p'];
  components: MatchPrediction['components'];
  confidence: number;
  known: MatchPrediction['known'];
  topScores: MatchPrediction['topScores'];
  explanation: string[];
  odds?: OddsSet;
  heatmap: number[][];
  markets: EnrichedMarket[];
}

export function enrich(
  pred: MatchPrediction,
  odds?: OddsSet,
  kickoff?: string,
): EnrichedPrediction {
  const heatmap = pred.matrix.p.slice(0, 6).map((row) => row.slice(0, 6));
  const rawMarkets = quoteMarkets(
    pred.matrix,
    ['1x2', 'double_chance', 'ou', 'btts'],
    [1.5, 2.5, 3.5],
  );
  const markets: EnrichedMarket[] = rawMarkets.map((q) => {
    const price = priceFor(odds, q.selection);
    const ev = price != null ? q.win * price + q.push - 1 : null;
    return {
      market: q.selection.market,
      selection: q.selection.selection,
      line: q.selection.line,
      label: q.label,
      win: q.win,
      push: q.push,
      lose: q.lose,
      fairPrice: q.fairPrice,
      price,
      ev,
    };
  });

  return {
    matchId: pred.matchId,
    league: pred.league,
    leagueName: leagueName(pred.league),
    date: pred.date,
    kickoff,
    home: pred.home,
    away: pred.away,
    lam: pred.lam,
    mu: pred.mu,
    p: pred.p,
    components: pred.components,
    confidence: pred.confidence,
    known: pred.known,
    topScores: pred.topScores,
    explanation: pred.explanation,
    odds,
    heatmap,
    markets,
  };
}

export function teamsForLeague(
  history: MatchResult[],
  league: string,
  referenceDate: string,
): string[] {
  const [yStr, mStr] = referenceDate.split('-');
  const y = Number(yStr) || new Date().getUTCFullYear();
  const m = Number(mStr) || 1;
  const startYear = m >= 7 ? y : y - 1;
  const seasonStart = `${startYear}-07-01`;

  const inLeague = history.filter((x) => x.league === league);
  const recentSet = new Set<string>();
  for (const x of inLeague) {
    if (x.date >= seasonStart) {
      recentSet.add(x.home);
      recentSet.add(x.away);
    }
  }
  if (recentSet.size >= 10) {
    return [...recentSet].sort((a, b) => a.localeCompare(b));
  }

  const allSet = new Set<string>();
  for (const x of inLeague) {
    allSet.add(x.home);
    allSet.add(x.away);
  }
  return [...allSet].sort((a, b) => a.localeCompare(b));
}

export interface FormMatch {
  date: string;
  opponent: string;
  venue: '主' | '客';
  score: string;
  result: 'W' | 'D' | 'L';
}

export function recentForm(history: MatchResult[], team: string, n = 5): FormMatch[] {
  const matches = history
    .filter((m) => m.home === team || m.away === team)
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, n);

  return matches.map((m) => {
    const isHome = m.home === team;
    const gf = isHome ? m.homeGoals : m.awayGoals;
    const ga = isHome ? m.awayGoals : m.homeGoals;
    const result: 'W' | 'D' | 'L' = gf > ga ? 'W' : gf === ga ? 'D' : 'L';
    return {
      date: m.date,
      opponent: isHome ? m.away : m.home,
      venue: isHome ? '主' : '客',
      score: `${gf}-${ga}`,
      result,
    };
  });
}

export interface MeetingRecord {
  date: string;
  league: string;
  home: string;
  away: string;
  homeGoals: number;
  awayGoals: number;
}

export function pastMeetings(
  history: MatchResult[],
  teamA: string,
  teamB: string,
  n = 5,
): MeetingRecord[] {
  return history
    .filter(
      (m) =>
        (m.home === teamA && m.away === teamB) ||
        (m.home === teamB && m.away === teamA),
    )
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, n)
    .map((m) => ({
      date: m.date,
      league: leagueName(m.league),
      home: m.home,
      away: m.away,
      homeGoals: m.homeGoals,
      awayGoals: m.awayGoals,
    }));
}
