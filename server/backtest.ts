import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  brierScore,
  buildLegs,
  DEFAULT_STYLES,
  generateParlays,
  logLoss,
  MatchPredictor,
  parseFootballDataCsv,
  settleParlay,
  type LegCandidate,
  type MatchResult,
  type OddsSet,
  type PredictionIndex,
  type Prob1x2,
  type UpcomingMatch,
} from './engine.ts';

const LEAGUES = ['E0', 'E1', 'SP1', 'D1', 'I1', 'F1'];

interface EvalRow {
  id: string;
  league: string;
  date: string;
  p: Prob1x2;
  poisson: Prob1x2;
  market: Prob1x2 | null;
  outcome: 'H' | 'D' | 'A';
}

export interface BacktestReport {
  trainSeason: string;
  testSeason: string;
  trainMatches: number;
  testMatches: number;
  calibration: {
    params: { eloWeight: number; marketWeight: number; temperature: number };
    logLoss: number;
    baselinePoisson: number;
    baselineMarket: number | null;
  } | null;
  quality: {
    model: '集成(最终)' | 'Poisson 单模型' | '市场隐含(基准)';
    logLoss: number;
    brier: number;
    accuracy: number;
  }[];
  calibrationBins: {
    from: number;
    to: number;
    n: number;
    avgPred: number;
    hitRate: number;
  }[];
  valueLegs: {
    label: string;
    n: number;
    hitRate: number;
    roi: number;
  }[];
  parlaySim: {
    key: string;
    label: string;
    n: number;
    predictedHit: number;
    actualHit: number;
    roi: number;
    ci95: number;
    series: { date: string; cum: number }[];
  }[];
  elapsedMs: number;
}

const backtestCache = new Map<string, BacktestReport>();

async function loadSeason(dataDir: string, season: string): Promise<MatchResult[]> {
  const out: MatchResult[] = [];
  for (const league of LEAGUES) {
    const file = join(dataDir, season, `${league}.csv`);
    try {
      const text = await readFile(file, 'utf8');
      out.push(...parseFootballDataCsv(text).results);
    } catch {
      // Skip missing league file
    }
  }
  return out;
}

function ll(rows: EvalRow[], pick: (r: EvalRow) => Prob1x2): number {
  return rows.reduce((a, r) => a + logLoss(pick(r)[r.outcome], true), 0) / rows.length;
}

function bs(rows: EvalRow[], pick: (r: EvalRow) => Prob1x2): number {
  return (
    rows.reduce((a, r) => {
      const p = pick(r);
      return (
        a +
        (brierScore(p.H, r.outcome === 'H') +
          brierScore(p.D, r.outcome === 'D') +
          brierScore(p.A, r.outcome === 'A')) /
          3
      );
    }, 0) / rows.length
  );
}

function acc(rows: EvalRow[], pick: (r: EvalRow) => Prob1x2): number {
  return (
    rows.filter((r) => {
      const p = pick(r);
      return p[r.outcome] >= p.H && p[r.outcome] >= p.D && p[r.outcome] >= p.A;
    }).length / rows.length
  );
}

export async function runBacktest(dataDir: string): Promise<BacktestReport> {
  const cached = backtestCache.get(dataDir);
  if (cached) return cached;

  const t0 = Date.now();
  const entries = await readdir(dataDir, { withFileTypes: true }).catch(() => []);
  const seasons = entries
    .filter((e) => e.isDirectory() && /^\d{4}$/.test(e.name))
    .map((e) => e.name)
    .sort();
  if (seasons.length < 2) {
    throw new Error(`数据目录 ${dataDir} 需要至少两个赛季文件夹（如 2526、2627）`);
  }

  const [trainSeason, testSeason] = [
    seasons[seasons.length - 2],
    seasons[seasons.length - 1],
  ];
  const train = await loadSeason(dataDir, trainSeason);
  const testAll = await loadSeason(dataDir, testSeason);
  if (train.length === 0 || testAll.length === 0) {
    throw new Error('回测数据为空，无法运行回测');
  }

  const base = new MatchPredictor();
  const fitReport = base.fit(train);
  const cal = fitReport.calibration
    ? {
        params: fitReport.calibration.params,
        logLoss: fitReport.calibration.logLoss,
        baselinePoisson: fitReport.calibration.baselinePoisson,
        baselineMarket: fitReport.calibration.baselineMarket ?? null,
      }
    : null;

  const byDate = new Map<string, MatchResult[]>();
  for (const m of testAll) {
    const arr = byDate.get(m.date);
    if (arr) arr.push(m);
    else byDate.set(m.date, [m]);
  }
  const dates = [...byDate.keys()].sort();

  const rows: EvalRow[] = [];
  const scores = new Map<string, { homeGoals: number; awayGoals: number }>();
  const legsByDate = new Map<string, LegCandidate[]>();
  const predsByDate = new Map<string, PredictionIndex>();
  const predictor = new MatchPredictor({ ...base.cfg, autoCalibrate: false });
  predictor.params = base.params;

  for (const date of dates) {
    const before = testAll.filter((m) => m.date < date);
    predictor.fit([...train, ...before]);
    const dayMatches = byDate.get(date)!;
    const matches: UpcomingMatch[] = dayMatches.map((m) => ({
      id: m.id,
      league: m.league,
      date: m.date,
      home: m.home,
      away: m.away,
      odds: m.odds,
    }));
    const preds = predictor.predictAll(matches);
    const index = new Map(preds.map((p) => [p.matchId, p]));
    predsByDate.set(date, index);
    const oddsMap = new Map<string, OddsSet>();
    for (const m of matches) {
      if (m.odds) oddsMap.set(m.id, m.odds);
    }
    legsByDate.set(date, buildLegs(preds, oddsMap, { minProb: 0.42 }));
    for (const p of preds) {
      const m = dayMatches.find((x) => x.id === p.matchId)!;
      scores.set(p.matchId, { homeGoals: m.homeGoals, awayGoals: m.awayGoals });
      rows.push({
        id: p.matchId,
        league: p.league,
        date,
        p: p.p,
        poisson: p.components.poisson,
        market: p.components.market ?? null,
        outcome:
          m.homeGoals > m.awayGoals ? 'H' : m.homeGoals === m.awayGoals ? 'D' : 'A',
      });
    }
  }

  const quality: BacktestReport['quality'] = [
    {
      model: '集成(最终)',
      logLoss: ll(rows, (r) => r.p),
      brier: bs(rows, (r) => r.p),
      accuracy: acc(rows, (r) => r.p),
    },
    {
      model: 'Poisson 单模型',
      logLoss: ll(rows, (r) => r.poisson),
      brier: bs(rows, (r) => r.poisson),
      accuracy: acc(rows, (r) => r.poisson),
    },
  ];
  const marketRows = rows.filter((r) => r.market != null);
  if (marketRows.length > 0) {
    quality.push({
      model: '市场隐含(基准)',
      logLoss: ll(marketRows, (r) => r.market!),
      brier: bs(marketRows, (r) => r.market!),
      accuracy: acc(marketRows, (r) => r.market!),
    });
  }

  const bins = [0, 0.3, 0.4, 0.5, 0.6, 0.7, 0.85, 1.01];
  const calibrationBins: BacktestReport['calibrationBins'] = [];
  for (let i = 0; i < bins.length - 1; i++) {
    const sel = rows
      .flatMap((r) =>
        (['H', 'D', 'A'] as const).map((o) => ({
          p: r.p[o],
          hit: r.outcome === o,
        })),
      )
      .filter((x) => x.p >= bins[i] && x.p < bins[i + 1]);
    if (sel.length === 0) continue;
    calibrationBins.push({
      from: bins[i],
      to: bins[i + 1],
      n: sel.length,
      avgPred: sel.reduce((a, x) => a + x.p, 0) / sel.length,
      hitRate: sel.filter((x) => x.hit).length / sel.length,
    });
  }

  const allLegs = [...legsByDate.values()].flat();
  const groups: Record<string, LegCandidate[]> = {};
  for (const l of allLegs.filter((l) => l.ev != null && l.ev > 0.03)) {
    (groups[l.label] ??= []).push(l);
  }
  const valueLegs: BacktestReport['valueLegs'] = Object.entries(groups)
    .sort((a, b) => b[1].length - a[1].length)
    .map(([label, legs]) => {
      let ret = 0;
      let hits = 0;
      let settled = 0;
      for (const l of legs) {
        const s = settleParlay([l], scores);
        if (s.multiplier == null) continue;
        settled++;
        ret += s.multiplier - 1;
        if (s.won) hits++;
      }
      const denom = settled || legs.length;
      return {
        label,
        n: legs.length,
        hitRate: hits / denom,
        roi: ret / denom,
      };
    });

  const parlaySim: BacktestReport['parlaySim'] = [];
  for (const style of DEFAULT_STYLES) {
    const recs: { date: string; predicted: number; ret: number; hit: boolean }[] = [];
    for (const date of dates) {
      const list = generateParlays(
        legsByDate.get(date)!,
        predsByDate.get(date)!,
        style,
        { limit: 1 },
      );
      if (list.length === 0) continue;
      const s = settleParlay(list[0].legs, scores);
      if (s.multiplier == null) continue;
      recs.push({
        date,
        predicted: list[0].metrics.pSuccess,
        ret: s.multiplier - 1,
        hit: !s.lost,
      });
    }
    const n = recs.length;
    if (n === 0) {
      parlaySim.push({
        key: style.key,
        label: style.label,
        n: 0,
        predictedHit: 0,
        actualHit: 0,
        roi: 0,
        ci95: 0,
        series: [],
      });
      continue;
    }
    const predictedHit = recs.reduce((a, r) => a + r.predicted, 0) / n;
    const actualHit = recs.filter((r) => r.hit).length / n;
    const roi = recs.reduce((a, r) => a + r.ret, 0) / n;
    const se = Math.sqrt(
      recs.reduce((a, r) => a + (r.ret - roi) ** 2, 0) / Math.max(1, n - 1) / n,
    );
    let cum = 0;
    const series = recs.map((r) => {
      cum += r.ret;
      return { date: r.date, cum };
    });
    parlaySim.push({
      key: style.key,
      label: style.label,
      n,
      predictedHit,
      actualHit,
      roi,
      ci95: 1.96 * se,
      series,
    });
  }

  const report: BacktestReport = {
    trainSeason,
    testSeason,
    trainMatches: train.length,
    testMatches: rows.length,
    calibration: cal,
    quality,
    calibrationBins,
    valueLegs,
    parlaySim,
    elapsedMs: Date.now() - t0,
  };
  backtestCache.set(dataDir, report);
  return report;
}
