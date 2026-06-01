import { Module } from '@nestjs/common';
import { BinanceModule } from '../binance/binance.module';
import { RoundsController } from './rounds.controller';
import { RoundsGateway } from './rounds.gateway';
import { RoundsService } from './rounds.service';

@Module({
  imports: [BinanceModule],
  controllers: [RoundsController],
  providers: [RoundsService, RoundsGateway],
  exports: [RoundsService],
})
export class RoundsModule {}
