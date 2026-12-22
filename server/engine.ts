export { FootballDataService } from '../../football-parlay-engine/src/providers/aggregate.ts';
export { parseFootballDataCsv } from '../../football-parlay-engine/src/providers/footballDataCoUk.ts';
export { MatchPredictor, marketProb } from '../../football-parlay-engine/src/core/predictor.ts';
export { quoteMarkets, quoteFor } from '../../football-parlay-engine/src/core/markets.ts';
export { priceFor, buildLegs } from '../../football-parlay-engine/src/core/parlay/legs.ts';
export { generateParlays, DEFAULT_STYLES } from '../../football-parlay-engine/src/core/parlay/optimizer.ts';
export { settleParlay } from '../../football-parlay-engine/src/core/parlay/joint.ts';
export { recommend, DISCLAIMER } from '../../football-parlay-engine/src/core/parlay/recommender.ts';
export { brierScore, logLoss } from '../../football-parlay-engine/src/core/math.ts';
export {
  describeOdds,
  parseOdds,
  removeVig,
  expectedValue,
  kellyStake,
  breakEvenProbability,
  parlayOdds,
  parlayProbability,
} from '../../football-parlay-engine/src/core/odds.ts';

export type {
  MatchResult,
  UpcomingMatch,
  MatchPrediction,
  OddsSet,
  Prob1x2,
  LegCandidate,
  ScoredParlay,
  Selection,
  MarketKey,
} from '../../football-parlay-engine/src/core/types.ts';
export type { FitReport } from '../../football-parlay-engine/src/core/predictor.ts';
export type { PredictionIndex } from '../../football-parlay-engine/src/core/parlay/joint.ts';
export type { OddsFormat, VigMethod } from '../../football-parlay-engine/src/core/odds.ts';
