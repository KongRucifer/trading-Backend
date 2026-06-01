import { Controller, Get, Param, Query } from '@nestjs/common';
import { TradingService } from './trading.service';

@Controller('trading')
export class TradingController {
  constructor(private readonly trading: TradingService) {}

  @Get('rsi/:symbol')
  evaluateRsi(
    @Param('symbol') symbol: string,
    @Query('interval') interval = '1h',
    @Query('period') period = '14',
  ) {
    return this.trading.evaluateRsi(symbol, interval, Number(period));
  }
}
