import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.FPW_OFFLINE = '1';

const { handle } = await import('../server/api.ts');
const { getState } = await import('../server/state.ts');

test('API end-to-end (offline local data)', async (t) => {
  await getState();

  await t.test('/api/status reports local ready state', async () => {
    const res = await handle('/api/status', new URLSearchParams());
    assert.equal(res.status, 200);
    const body = res.body as { ready: boolean; mode: string; historyMatches: number };
    assert.equal(body.ready, true);
    assert.equal(body.mode, 'local');
    assert.ok(body.historyMatches > 2000);
  });

  let e0Teams: string[] = [];
  await t.test('/api/teams?league=E0 returns >= 18 teams', async () => {
    const res = await handle('/api/teams', new URLSearchParams({ league: 'E0' }));
    assert.equal(res.status, 200);
    const body = res.body as { teams: string[] };
    assert.ok(body.teams.length >= 18);
    e0Teams = body.teams;
  });

  await t.test('/api/h2h returns normalized probabilities, markets, and 6x6 heatmap', async () => {
    const res = await handle(
      '/api/h2h',
      new URLSearchParams({ league: 'E0', home: e0Teams[0], away: e0Teams[1] }),
    );
    assert.equal(res.status, 200);
    const body = res.body as {
      prediction: {
        p: { H: number; D: number; A: number };
        markets: unknown[];
        heatmap: number[][];
      };
    };
    const sum = body.prediction.p.H + body.prediction.p.D + body.prediction.p.A;
    assert.ok(Math.abs(sum - 1) < 1e-6);
    assert.ok(body.prediction.markets.length > 0);
    assert.equal(body.prediction.heatmap.length, 6);
    assert.equal(body.prediction.heatmap[0].length, 6);
  });

  await t.test('/api/h2h rejects identical teams with 400', async () => {
    const res = await handle(
      '/api/h2h',
      new URLSearchParams({ league: 'E0', home: e0Teams[0], away: e0Teams[0] }),
    );
    assert.equal(res.status, 400);
  });

  await t.test('/api/fixtures returns 503 when offline', async () => {
    const res = await handle('/api/fixtures', new URLSearchParams({ date: '2026-12-07' }));
    assert.equal(res.status, 503);
  });

  await t.test('/api/odds converts 2.5 to 0.4 implied probability', async () => {
    const res = await handle('/api/odds', new URLSearchParams({ value: '2.5' }));
    assert.equal(res.status, 200);
    const body = res.body as { impliedProbability: number };
    assert.ok(Math.abs(body.impliedProbability - 0.4) < 1e-9);
  });

  await t.test('/api/implied removes vig and sums to 1', async () => {
    const res = await handle('/api/implied', new URLSearchParams({ odds: '2,3.5,4' }));
    assert.equal(res.status, 200);
    const body = res.body as { probabilities: number[] };
    const sum = body.probabilities.reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(sum - 1) < 1e-6);
  });

  await t.test('/api/ev computes expected value ~ 0.1', async () => {
    const res = await handle('/api/ev', new URLSearchParams({ prob: '0.55', odds: '2' }));
    assert.equal(res.status, 200);
    const body = res.body as { ev: number };
    assert.ok(Math.abs(body.ev - 0.1) < 1e-9);
  });

  await t.test('/api/parlay computes combinedOdds = 4 for 2,2', async () => {
    const res = await handle('/api/parlay', new URLSearchParams({ odds: '2,2' }));
    assert.equal(res.status, 200);
    const body = res.body as { combinedOdds: number };
    assert.equal(body.combinedOdds, 4);
  });

  await t.test('/api/backtest runs and returns quality and parlaySim', async () => {
    const res = await handle('/api/backtest', new URLSearchParams());
    assert.equal(res.status, 200);
    const body = res.body as {
      testMatches: number;
      quality: unknown[];
      parlaySim: unknown[];
    };
    assert.ok(body.testMatches > 0);
    assert.equal(body.quality.length, 3);
    assert.equal(body.parlaySim.length, 3);
  });

  await t.test('unknown endpoint returns 404', async () => {
    const res = await handle('/api/nope', new URLSearchParams());
    assert.equal(res.status, 404);
  });
});
