import { IsEnum, IsIn, IsNumber, IsPositive, Max } from 'class-validator';
import { SYMBOLS, type TradableSymbol } from '../../rounds/symbols';

export class CreateOrderDto {
  @IsIn(SYMBOLS as readonly string[])
  symbol!: TradableSymbol;

  @IsEnum({ BUY: 'BUY', SELL: 'SELL' })
  side!: 'BUY' | 'SELL';

  @IsNumber({ maxDecimalPlaces: 8 })
  @IsPositive()
  @Max(1_000_000)
  amount!: number;
}
