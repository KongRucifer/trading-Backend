import { Module } from '@nestjs/common';
import { BinanceModule } from '../binance/binance.module';
import { TradingController } from './trading.controller';
import { TradingService } from './trading.service';

// Imports BinanceModule -> gains BinanceService via DI without touching HTTP plumbing.
@Module({
  imports: [BinanceModule],
  controllers: [TradingController],
  providers: [TradingService],
  exports: [TradingService],
})
export class TradingModule {}
