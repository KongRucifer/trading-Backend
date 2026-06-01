import { HttpModule } from '@nestjs/axios';
import { Module } from '@nestjs/common';
import { BinanceController } from './binance.controller';
import { BinanceRepository } from './binance.repository';
import { BinanceService } from './binance.service';
import { BinanceStreamService } from './binance.stream.service';
import { CandleAggregator } from './candle.aggregator';
import { MarketGateway } from './market.gateway';

@Module({
  imports: [HttpModule.register({ timeout: 10_000 })],
  controllers: [BinanceController],
  providers: [
    BinanceRepository,
    BinanceService,
    BinanceStreamService,
    CandleAggregator,
    MarketGateway,
  ],
  exports: [BinanceService, BinanceStreamService, CandleAggregator],
})
export class BinanceModule {}
