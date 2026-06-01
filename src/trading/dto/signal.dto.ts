export type Signal = 'BUY' | 'SELL' | 'HOLD';

export class RsiSignalDto {
  symbol!: string;
  interval!: string;
  period!: number;
  rsi!: number;
  signal!: Signal;
  // Why expose threshold values: the UI can show why a signal was raised
  // without re-implementing the rule on the client.
  oversold!: number;
  overbought!: number;
  evaluatedAt!: string;
}
