import {
  breakEvenProbability,
  describeOdds,
  expectedValue,
  kellyStake,
  parlayOdds,
  parlayProbability,
  parseOdds,
  recommend,
  removeVig,
  type OddsFormat,
  type OddsSet,
  type VigMethod,
} from './engine.ts';
import { DATA_DIR, getState, isReady, OFFLINE, todayLocal } from './state.ts';
import { enrich, leagueName, pastMeetings, recentForm, teamsForLeague } from './enrich.ts';
import { runBacktest } from './backtest.ts';

export interface ApiResult {
  status: number;
  body: unknown;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const VALID_FORMATS = new Set<OddsFormat>([
  'decimal',
  'fractional',
  'american',
  'hongkong',
  'malay',
  'indonesian',
]);
const VALID_VIG = new Set<VigMethod>([
  'proportional',
  'power',
  'logarithmic',
  'shin',
]);

export async function handle(
  pathname: string,
  q: URLSearchParams,
): Promise<ApiResult> {
  try {
    if (pathname === '/api/status') {
      if (!isReady()) return { status: 200, body: { ready: false } };
      const st = await getState();
      return {
        status: 200,
        body: {
          ready: true,
          mode: st.mode,
          historyMatches: st.history.length,
          leagues: st.fitReport.leagues.map((code) => ({
            code,
            name: leagueName(code),
          })),
          referenceDate: st.fitReport.referenceDate,
          calibration: st.fitReport.calibration?.params ?? st.predictor.params,
          loadedAt: st.loadedAt,
          offline: OFFLINE,
        },
      };
    }

    if (pathname === '/api/odds') {
      const value = q.get('value')?.trim();
      if (!value) return { status: 400, body: { error: '请输入赔率 value' } };
      const fmtParam = q.get('format')?.trim();
      if (fmtParam && fmtParam !== 'auto' && !VALID_FORMATS.has(fmtParam as OddsFormat)) {
        return { status: 400, body: { error: `不支持的赔率格式：${fmtParam}` } };
      }
      const format =
        fmtParam && fmtParam !== 'auto' ? (fmtParam as OddsFormat) : undefined;
      try {
        const parsed = parseOdds(value, format);
        return {
          status: 200,
          body: { input: value, format: parsed.format, ...describeOdds(parsed.format, value) },
        };
      } catch (e) {
        return { status: 400, body: { error: (e as Error).message } };
      }
    }

    if (pathname === '/api/implied') {
      const odds = (q.get('odds') ?? '')
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean)
        .map(Number);
      if (odds.length < 2 || odds.some((x) => !Number.isFinite(x))) {
        return {
          status: 400,
          body: { error: '请提供至少两个有效的十进制赔率（逗号分隔）' },
        };
      }
      const method = (q.get('method')?.trim() || 'shin') as VigMethod;
      if (!VALID_VIG.has(method)) {
        return { status: 400, body: { error: `不支持的去水方法：${method}` } };
      }
      try {
        return {
          status: 200,
          body: {
            odds,
            rawImplied: odds.map((o) => 1 / o),
            ...removeVig(odds, method),
          },
        };
      } catch (e) {
        return { status: 400, body: { error: (e as Error).message } };
      }
    }

    if (pathname === '/api/ev') {
      const prob = Number(q.get('prob'));
      const odds = Number(q.get('odds'));
      if (!Number.isFinite(prob) || prob < 0 || prob > 1 || !Number.isFinite(odds) || odds <= 1) {
        return {
          status: 400,
          body: { error: '概率需在 [0, 1] 之间，十进制赔率需大于 1' },
        };
      }
      const ev = expectedValue(prob, odds);
      const k = kellyStake(prob, odds);
      return {
        status: 200,
        body: {
          prob,
          odds,
          breakEven: breakEvenProbability(odds),
          ev,
          kelly: k,
          shouldBet: k > 0,
        },
      };
    }

    if (pathname === '/api/parlay') {
      const odds = (q.get('odds') ?? '')
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean)
        .map(Number);
      const probsRaw = (q.get('probs') ?? '')
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean)
        .map(Number);
      if (odds.length < 2 || odds.some((x) => !Number.isFinite(x) || x <= 1)) {
        return {
          status: 400,
          body: { error: '请提供至少两个大于 1 的十进制赔率（逗号分隔）' },
        };
      }
      if (
        probsRaw.length > 0 &&
        (probsRaw.length !== odds.length ||
          probsRaw.some((p) => !Number.isFinite(p) || p < 0 || p > 1))
      ) {
        return {
          status: 400,
          body: { error: '概率数量需与赔率一致，且每项在 [0, 1] 之间' },
        };
      }
      try {
        const combined = parlayOdds(odds);
        const p = probsRaw.length === odds.length ? parlayProbability(probsRaw) : null;
        return {
          status: 200,
          body: {
            legs: odds.length,
            combinedOdds: combined,
            probability: p,
            ev: p == null ? null : p * combined - 1,
          },
        };
      } catch (e) {
        return { status: 400, body: { error: (e as Error).message } };
      }
    }

    if (pathname === '/api/backtest') {
      return { status: 200, body: await runBacktest(DATA_DIR) };
    }

    const st = await getState();

    if (pathname === '/api/dates') {
      if (st.mode !== 'live' || !st.service) {
        return {
          status: 503,
          body: { error: '离线模式：无法获取实时赛程，可使用「球队对决」与「模型回测」' },
        };
      }
      const dates = await st.service.fixtureDates(todayLocal());
      return { status: 200, body: { dates } };
    }

    if (pathname === '/api/fixtures') {
      if (st.mode !== 'live' || !st.service) {
        return {
          status: 503,
          body: { error: '离线模式：无法获取实时赛程，可使用「球队对决」与「模型回测」' },
        };
      }
      const date = q.get('date')?.trim() ?? '';
      if (!DATE_RE.test(date)) {
        return { status: 400, body: { error: '请提供有效日期（格式 YYYY-MM-DD）' } };
      }
      const { matches, source } = await st.service.upcoming(date);
      const withOdds = await st.service.attachOdds(matches, 15);
      const enriched = withOdds
        .map((m) => enrich(st.predictor.predict(m), m.odds, m.kickoff))
        .sort((a, b) => {
          const ka = a.kickoff ?? '';
          const kb = b.kickoff ?? '';
          if (ka !== kb) return ka.localeCompare(kb);
          return a.league.localeCompare(b.league);
        });
      return { status: 200, body: { date, source, matches: enriched } };
    }

    if (pathname === '/api/teams') {
      const league = q.get('league')?.trim() ?? '';
      if (!league || !st.fitReport.leagues.includes(league)) {
        return { status: 400, body: { error: `未知联赛代码：${league || '(空)'}` } };
      }
      const teams = teamsForLeague(st.history, league, st.fitReport.referenceDate);
      return { status: 200, body: { league, leagueName: leagueName(league), teams } };
    }

    if (pathname === '/api/h2h') {
      const league = q.get('league')?.trim() ?? '';
      const home = q.get('home')?.trim() ?? '';
      const away = q.get('away')?.trim() ?? '';
      if (!league || !st.fitReport.leagues.includes(league)) {
        return { status: 400, body: { error: `未知联赛代码：${league || '(空)'}` } };
      }
      const validTeams = teamsForLeague(st.history, league, st.fitReport.referenceDate);
      if (!home || !away || !validTeams.includes(home) || !validTeams.includes(away)) {
        return { status: 400, body: { error: '请选择该联赛内的有效主队与客队' } };
      }
      if (home === away) {
        return { status: 400, body: { error: '主队与客队不能为同一支球队' } };
      }
      const oh = Number(q.get('oddsH'));
      const od = Number(q.get('oddsD'));
      const oa = Number(q.get('oddsA'));
      const odds: OddsSet | undefined =
        oh > 1 && od > 1 && oa > 1 && Number.isFinite(oh) && Number.isFinite(od) && Number.isFinite(oa)
          ? { '1x2': { H: oh, D: od, A: oa }, source: 'manual' }
          : undefined;

      const pred = st.predictor.predict({
        id: `h2h|${league}|${home}|${away}`,
        league,
        date: todayLocal(),
        home,
        away,
        odds,
      });
      return {
        status: 200,
        body: {
          prediction: enrich(pred, odds),
          form: {
            home: recentForm(st.history, home, 5),
            away: recentForm(st.history, away, 5),
          },
          meetings: pastMeetings(st.history, home, away, 5),
        },
      };
    }

    if (pathname === '/api/recommend') {
      if (st.mode !== 'live' || !st.service) {
        return {
          status: 503,
          body: { error: '离线模式：无法获取实时赛程，可使用「球队对决」与「模型回测」' },
        };
      }
      const date = q.get('date')?.trim() ?? '';
      if (!DATE_RE.test(date)) {
        return { status: 400, body: { error: '请提供有效日期（格式 YYYY-MM-DD）' } };
      }
      const bankrollRaw = Number(q.get('bankroll') ?? '1000');
      const bankroll =
        Number.isFinite(bankrollRaw) && bankrollRaw > 0 ? bankrollRaw : 1000;
      const onlyPositiveEv =
        q.get('onlyPositiveEv') === '1' || q.get('onlyPositiveEv') === 'true';

      const { matches, source } = await st.service.upcoming(date);
      const withOdds = await st.service.attachOdds(matches, 15);
      const report = recommend(st.predictor, withOdds, {
        bankroll,
        onlyPositiveEv,
      });
      const matchById = new Map(withOdds.map((m) => [m.id, m]));
      const enrichedPredictions = report.predictions.map((p) => {
        const m = matchById.get(p.matchId);
        return enrich(p, m?.odds, m?.kickoff);
      });

      return {
        status: 200,
        body: {
          ...report,
          predictions: enrichedPredictions,
          source,
          bankroll,
        },
      };
    }

    return { status: 404, body: { error: `未知接口：${pathname}` } };
  } catch (e) {
    return { status: 500, body: { error: (e as Error).message || '服务器内部错误' } };
  }
}
