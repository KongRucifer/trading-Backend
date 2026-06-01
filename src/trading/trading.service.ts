import { Injectable, Logger } from '@nestjs/common';
import { BinanceService } from '../binance/binance.service';
import { computeRSI } from './indicators/rsi';
import { RsiSignalDto, Signal } from './dto/signal.dto';

// Why a separate service: trading logic must NOT know how klines arrive
// (HTTP, websocket, replay file). It depends on BinanceService abstraction,
// so we can swap data sources or unit-test with a stub.
@Injectable()
export class TradingService {
  private readonly logger = new Logger(TradingService.name);

  // Classic Wilder RSI crossover thresholds.
  private static readonly OVERSOLD = 30;
  private static readonly OVERBOUGHT = 70;

  constructor(private readonly binance: BinanceService) {}

  async evaluateRsi(symbol: string, interval = '1h', period = 14): Promise<RsiSignalDto> {
    const klines = await this.binance.getKlines(symbol, interval, Math.max(period * 4, 100));
    const closes = klines.map((k) => k.close);
    const rsiSeries = computeRSI(closes, period);
    const latest = rsiSeries[rsiSeries.length - 1];
    const previous = rsiSeries[rsiSeries.length - 2];

    const signal = this.deriveSignal(previous, latest);
    this.logger.log(`RSI(${period}) ${symbol} ${interval} = ${latest.toFixed(2)} -> ${signal}`);

    return {
      symbol: symbol.toUpperCase(),
      interval,
      period,
      rsi: Number(latest.toFixed(2)),
      signal,
      oversold: TradingService.OVERSOLD,
      overbought: TradingService.OVERBOUGHT,
      evaluatedAt: new Date().toISOString(),
    };
  }

  // Crossover rule:
  //   BUY  when RSI crosses UP through 30 (was oversold, now recovering)
  //   SELL when RSI crosses DOWN through 70 (was overbought, now reversing)
  //   HOLD otherwise
  private deriveSignal(prev: number, curr: number): Signal {
    if (Number.isNaN(prev) || Number.isNaN(curr)) return 'HOLD';
    if (prev <= TradingService.OVERSOLD && curr > TradingService.OVERSOLD) return 'BUY';
    if (prev >= TradingService.OVERBOUGHT && curr < TradingService.OVERBOUGHT) return 'SELL';
    return 'HOLD';
  }
}
