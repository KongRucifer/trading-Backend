import { Injectable } from '@nestjs/common';
import { BinanceRepository } from './binance.repository';
import { KlineDto, TickerPriceDto } from './dto/ticker.dto';

// Raw Binance kline row: [openTime, open, high, low, close, volume, closeTime, ...]
type RawKline = [number, string, string, string, string, string, number, ...unknown[]];

@Injectable()
export class BinanceService {
  constructor(private readonly repo: BinanceRepository) {}

  // Public endpoint - no API key needed, safe to expose.
  async getPrice(symbol: string): Promise<TickerPriceDto> {
    const raw = await this.repo.getPublic<{ symbol: string; price: string }>(
      '/api/v3/ticker/price',
      { symbol: symbol.toUpperCase() },
    );
    return { symbol: raw.symbol, price: Number(raw.price) };
  }

  // Klines (candles) - used by the RSI bot to compute indicators.
  async getKlines(symbol: string, interval = '1h', limit = 100): Promise<KlineDto[]> {
    const raw = await this.repo.getPublic<RawKline[]>('/api/v3/klines', {
      symbol: symbol.toUpperCase(),
      interval,
      limit,
    });
    return raw.map((k) => ({
      openTime: k[0],
      open: Number(k[1]),
      high: Number(k[2]),
      low: Number(k[3]),
      close: Number(k[4]),
      volume: Number(k[5]),
      closeTime: k[6],
    }));
  }

  // Signed endpoint example - account info. Kept on server only.
  async getAccount(): Promise<unknown> {
    return this.repo.getSigned('/api/v3/account');
  }

  // 24h rolling stats — used by the market list to show daily % change.
  async getTicker24h(symbol: string): Promise<{ symbol: string; priceChangePercent: number; lastPrice: number }> {
    const raw = await this.repo.getPublic<{ symbol: string; priceChangePercent: string; lastPrice: string }>(
      '/api/v3/ticker/24hr',
      { symbol: symbol.toUpperCase() },
    );
    return {
      symbol: raw.symbol,
      priceChangePercent: Number(raw.priceChangePercent),
      lastPrice: Number(raw.lastPrice),
    };
  }
}
