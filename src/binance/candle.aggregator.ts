import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { BinanceRepository } from './binance.repository';
import type { PriceTick } from './binance.stream.service';

export interface Candle {
  symbol: string;
  openTime: number;  // ms, aligned to bucketSec boundary
  closeTime: number; // ms, openTime + bucketSec*1000
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  isClosed: boolean;
}

// Raw 1s kline shape from Binance:
// [openTime, open, high, low, close, volume, closeTime, ...]
type RawKline = [number, string, string, string, string, string, number, ...unknown[]];

const BUCKET_SEC = 30;

// Builds 30s candles aligned to wall-clock seconds (:00 and :30 of each minute),
// so the chart bars line up cleanly with the round boundaries (which use the
// same 30s grid in practice). Fed by the price ticker; emits `candle.<symbol>`
// events with isClosed=false on each update and isClosed=true at boundary.
@Injectable()
export class CandleAggregator implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CandleAggregator.name);
  private readonly current = new Map<string, Candle>();
  private readonly priceListener: (tick: PriceTick) => void;

  constructor(
    private readonly events: EventEmitter2,
    private readonly repo: BinanceRepository,
  ) {
    this.priceListener = (tick: PriceTick) => this.onPrice(tick);
  }

  onModuleInit(): void {
    this.events.on('price.*', this.priceListener);
  }

  onModuleDestroy(): void {
    this.events.off('price.*', this.priceListener);
  }

  private bucketOpen(timestampMs: number): number {
    const sec = Math.floor(timestampMs / 1000);
    return Math.floor(sec / BUCKET_SEC) * BUCKET_SEC * 1000;
  }

  private onPrice(tick: PriceTick): void {
    const SYM = tick.symbol.toUpperCase();
    const openTime = this.bucketOpen(tick.timestamp);
    const closeTime = openTime + BUCKET_SEC * 1000;

    const existing = this.current.get(SYM);

    if (existing && existing.openTime === openTime) {
      // Same bucket → update high/low/close. Volume isn't available from the
      // @ticker stream; it's filled in by the historical aggregation from
      // 1s klines, so the in-progress bar's volume stays at its last value.
      existing.high = Math.max(existing.high, tick.price);
      existing.low = Math.min(existing.low, tick.price);
      existing.close = tick.price;
      this.events.emit(`candle.${SYM.toLowerCase()}`, { ...existing });
      return;
    }

    // Bucket changed: close the previous candle (if any) before opening new.
    if (existing && existing.openTime < openTime) {
      const closed: Candle = { ...existing, isClosed: true };
      this.events.emit(`candle.${SYM.toLowerCase()}`, closed);
    }

    const fresh: Candle = {
      symbol: SYM,
      openTime,
      closeTime,
      open: tick.price,
      high: tick.price,
      low: tick.price,
      close: tick.price,
      volume: 0, // filled when history rolls in, or stays 0 for the live in-progress bucket
      isClosed: false,
    };
    this.current.set(SYM, fresh);
    this.events.emit(`candle.${SYM.toLowerCase()}`, fresh);
  }

  // Historical: fetch 1s klines from Binance and bucket them into 30s candles.
  // Binance's klines endpoint caps at 1500 per call (= 25 min of 1s data =
  // 50 30s candles). For more history we fire several batches in parallel,
  // each anchored to a different endTime that walks back through the past.
  // Capped at ~2 hours so we don't hammer Binance during page load.
  async getHistory(symbol: string, count = 60): Promise<Candle[]> {
    const SYM = symbol.toUpperCase();
    const MAX_CANDLES = 240; // ~2 hours of 30s bars
    const RAW_PER_BATCH = 1500;
    const targetCandles = Math.max(BUCKET_SEC, Math.min(MAX_CANDLES, count));
    const batchCount = Math.max(1, Math.ceil((targetCandles * BUCKET_SEC) / RAW_PER_BATCH));
    const now = Date.now();

    // Fire all batches at once; each covers a different time slice.
    const requests = Array.from({ length: batchCount }, (_, i) =>
      this.repo.getPublic<RawKline[]>('/api/v3/klines', {
        symbol: SYM,
        interval: '1s',
        limit: RAW_PER_BATCH,
        endTime: now - i * RAW_PER_BATCH * 1000,
      }),
    );

    const batches = await Promise.all(requests);
    const allRaw = batches.flat();
    if (allRaw.length === 0) return [];

    // Dedupe overlapping timestamps from adjacent batches.
    const seen = new Set<number>();
    const uniqueRaw: RawKline[] = [];
    for (const r of allRaw) {
      if (seen.has(r[0])) continue;
      seen.add(r[0]);
      uniqueRaw.push(r);
    }

    const buckets = new Map<number, Candle>();
    for (const r of uniqueRaw) {
      const openTime = this.bucketOpen(r[0]);
      const open = Number(r[1]);
      const high = Number(r[2]);
      const low = Number(r[3]);
      const close = Number(r[4]);
      const volume = Number(r[5]); // Binance kline row index 5 = base-asset volume
      const existing = buckets.get(openTime);
      if (!existing) {
        buckets.set(openTime, {
          symbol: SYM,
          openTime,
          closeTime: openTime + BUCKET_SEC * 1000,
          open,
          high,
          low,
          close,
          volume,
          isClosed: true,
        });
      } else {
        existing.high = Math.max(existing.high, high);
        existing.low = Math.min(existing.low, low);
        existing.close = close;
        existing.volume += volume;
      }
    }

    const ordered = Array.from(buckets.values()).sort((a, b) => a.openTime - b.openTime);
    // Drop the in-progress bucket from history; the live stream provides it.
    const nowBucket = this.bucketOpen(Date.now());
    return ordered.filter((c) => c.openTime < nowBucket).slice(-targetCandles);
  }
}
