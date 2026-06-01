import { Controller, Get, Param, Query } from '@nestjs/common';
import { BinanceService } from './binance.service';
import { CandleAggregator } from './candle.aggregator';

// Why controller-only HTTP concerns: the controller validates input shape and
// maps URL -> service call. NO Binance HTTP, NO HMAC, NO business logic here.
@Controller('binance')
export class BinanceController {
  constructor(
    private readonly binance: BinanceService,
    private readonly candles: CandleAggregator,
  ) {}

  @Get('price/:symbol')
  getPrice(@Param('symbol') symbol: string) {
    return this.binance.getPrice(symbol);
  }

  @Get('klines/:symbol')
  getKlines(
    @Param('symbol') symbol: string,
    @Query('interval') interval = '1h',
    @Query('limit') limit = '100',
  ) {
    return this.binance.getKlines(symbol, interval, Number(limit));
  }

  // 30s aggregated candles for the chart; aligned to wall-clock 30s boundaries.
  @Get('candles/:symbol')
  getCandles(@Param('symbol') symbol: string, @Query('count') count = '60') {
    return this.candles.getHistory(symbol, Number(count));
  }

  // 24h rolling stats for the market list (% change next to each symbol).
  @Get('ticker24h/:symbol')
  getTicker24h(@Param('symbol') symbol: string) {
    return this.binance.getTicker24h(symbol);
  }
}
