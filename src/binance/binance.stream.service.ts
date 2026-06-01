import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import WebSocket from 'ws';

// Public DTOs (stable contract the UI consumes).
export interface PriceTick {
  symbol: string;
  price: number;
  timestamp: number;
}

export interface KlineTick {
  symbol: string;
  openTime: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  closeTime: number;
  isClosed: boolean; // true when the 1m candle has just finalized
}

// Binance combined-stream envelope: { stream: "solusdt@ticker", data: {...} }
interface CombinedMsg {
  stream: string;
  data: BinanceTickerData | BinanceKlineData;
}
interface BinanceTickerData {
  e: '24hrTicker';
  E: number;
  s: string;
  c: string;
}
interface BinanceKlineData {
  e: 'kline';
  E: number;
  s: string;
  k: {
    t: number; o: string; h: string; l: string; c: string; v: string; T: number; x: boolean;
  };
}

interface Upstream {
  socket: WebSocket;
  refCount: number;
  closing: boolean;
}

// Why a single combined upstream per symbol:
// - One Binance connection carries BOTH @ticker (last price) and @kline_1m (candles).
// - Reduces Binance connection count vs. opening two sockets per symbol.
// - Ref-counted: many UI tabs share one upstream; closed when refCount hits 0.
@Injectable()
export class BinanceStreamService implements OnModuleDestroy {
  private readonly logger = new Logger(BinanceStreamService.name);
  private readonly upstreams = new Map<string, Upstream>();
  private readonly wsBase: string;

  constructor(
    private readonly config: ConfigService,
    private readonly events: EventEmitter2,
  ) {
    // Combined-stream base: wss://stream.binance.com:9443/stream
    this.wsBase =
      this.config.get<string>('BINANCE_WS_BASE') ?? 'wss://stream.binance.com:9443';
  }

  subscribe(symbol: string): void {
    const key = symbol.toLowerCase();
    const existing = this.upstreams.get(key);
    if (existing) {
      existing.refCount++;
      return;
    }
    this.openUpstream(key, 0);
  }

  unsubscribe(symbol: string): void {
    const key = symbol.toLowerCase();
    const up = this.upstreams.get(key);
    if (!up) return;
    up.refCount = Math.max(0, up.refCount - 1);
    if (up.refCount === 0) {
      up.closing = true;
      up.socket.close();
      this.upstreams.delete(key);
      this.logger.log(`Upstream ${key} closed (no subscribers).`);
    }
  }

  onModuleDestroy(): void {
    for (const [, up] of this.upstreams) {
      up.closing = true;
      up.socket.close();
    }
    this.upstreams.clear();
  }

  private openUpstream(symbol: string, attempt: number): void {
    const url = `${this.wsBase}/stream?streams=${symbol}@ticker/${symbol}@kline_1m`;
    const socket = new WebSocket(url);
    const upstream: Upstream = { socket, refCount: 1, closing: false };
    this.upstreams.set(symbol, upstream);

    socket.on('open', () => this.logger.log(`Upstream ${symbol} connected.`));

    socket.on('message', (raw: WebSocket.RawData) => {
      try {
        const msg = JSON.parse(raw.toString()) as CombinedMsg;
        if (msg.stream.endsWith('@ticker')) {
          const d = msg.data as BinanceTickerData;
          const tick: PriceTick = { symbol: d.s, price: Number(d.c), timestamp: d.E };
          this.events.emit(`price.${symbol}`, tick);
        } else if (msg.stream.endsWith('@kline_1m')) {
          const d = msg.data as BinanceKlineData;
          const k = d.k;
          const kline: KlineTick = {
            symbol: d.s,
            openTime: k.t,
            open: Number(k.o),
            high: Number(k.h),
            low: Number(k.l),
            close: Number(k.c),
            volume: Number(k.v),
            closeTime: k.T,
            isClosed: k.x,
          };
          this.events.emit(`kline.${symbol}`, kline);
        }
      } catch (err) {
        this.logger.warn(`Parse failure on ${symbol}: ${(err as Error).message}`);
      }
    });

    socket.on('error', (err) => {
      this.logger.error(`Upstream ${symbol} error: ${err.message}`);
    });

    socket.on('close', () => {
      if (upstream.closing) return;
      const stillNeeded = this.upstreams.get(symbol);
      if (!stillNeeded || stillNeeded.refCount === 0) return;
      const next = Math.min(30_000, 1000 * 2 ** attempt);
      this.logger.warn(`Upstream ${symbol} closed, reconnecting in ${next}ms.`);
      setTimeout(() => {
        this.upstreams.delete(symbol);
        this.openUpstream(symbol, attempt + 1);
        const fresh = this.upstreams.get(symbol);
        if (fresh) fresh.refCount = stillNeeded.refCount;
      }, next);
    });
  }
}
