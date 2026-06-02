import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { OrderStatus, RoundColor, RoundStatus } from '@prisma/client';
import { BinanceService } from '../binance/binance.service';
import { BinanceStreamService } from '../binance/binance.stream.service';
import type { PriceTick } from '../binance/binance.stream.service';
import { PrismaService } from '../prisma/prisma.service';
import { SYMBOLS } from './symbols';

export type RoundPhase = 'BETTING' | 'RESULT';

export interface RoundSnapshot {
  id: string;
  symbol: string;
  phase: RoundPhase;
  bettingStartedAt: number;
  bettingEndsAt: number;
  resultEndsAt: number;
  entryPrice: number | null; // set when RESULT phase begins
  phaseDurationSeconds: number; // 30
  // Server's wall-clock time at the moment this snapshot was sent. The client
  // uses (clientNow + (serverNow - clientNow)) to compute the countdown so
  // a desynced OS clock doesn't make the sidebar lag the chart candle.
  serverNow: number;
}

export interface RoundSentiment {
  symbol: string;
  roundId: string;
  buy: number;
  sell: number;
  serverNow: number;
}

export interface RoundSettledEvent {
  id: string;
  symbol: string;
  entryPrice: number;
  closePrice: number;
  color: 'GREEN' | 'RED' | 'DOJI';
  bettingStartedAt: number;
  bettingEndsAt: number;
  resultEndsAt: number;
  serverNow: number;
}

// Two-phase round engine, per symbol:
//   BETTING (30s, buttons enabled)  → users place BUY (predict green) / SELL (predict red)
//   RESULT  (30s, buttons disabled) → the prediction candle forms
// Settlement compares entryPrice (captured at BETTING→RESULT transition) to
// closePrice (captured at RESULT end). BUY wins on GREEN, SELL wins on RED.
@Injectable()
export class RoundsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RoundsService.name);
  private readonly current = new Map<string, RoundSnapshot>();
  private readonly latestPrice = new Map<string, number>();
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly phaseDurationSec: number;
  private readonly payoutRate: number;
  private readonly priceListener: (tick: PriceTick) => void;
  // Latest Binance tick we've seen, so we can derive "Binance now" rather than
  // trust Date.now(). Critical when the host clock drifts from real wall-clock:
  // the chart candles are bucketed by Binance time, so rounds must use the same
  // clock or they'll be off by the drift amount.
  private latestTickEpoch: { tickTime: number; receivedAt: number } | null = null;
  // Per-symbol BUY/SELL counters for the currently-open round. Cleared each
  // time a fresh BETTING phase opens. Drives the trader-sentiments bar.
  private readonly sentiments = new Map<string, { buy: number; sell: number }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly stream: BinanceStreamService,
    private readonly binance: BinanceService,
    private readonly events: EventEmitter2,
    config: ConfigService,
  ) {
    this.phaseDurationSec = Number(config.get<number>('ROUND_DURATION_SECONDS') ?? 30);
    this.payoutRate = Number(config.get<number>('PAYOUT_RATE') ?? 0.95);
    this.priceListener = (tick: PriceTick) => {
      this.latestPrice.set(tick.symbol.toUpperCase(), tick.price);
      this.latestTickEpoch = { tickTime: tick.timestamp, receivedAt: Date.now() };
    };
  }

  // Current Binance-time estimate. Extrapolates from the latest tick's
  // timestamp + elapsed local time since it arrived. Falls back to Date.now()
  // before the first tick is received.
  private serverTime(): number {
    if (!this.latestTickEpoch) return Date.now();
    return this.latestTickEpoch.tickTime + (Date.now() - this.latestTickEpoch.receivedAt);
  }

  async onModuleInit(): Promise<void> {
    this.events.on('price.*', this.priceListener);
    for (const sym of SYMBOLS) {
      this.stream.subscribe(sym);
      try {
        const t = await this.binance.getPrice(sym);
        this.latestPrice.set(sym.toUpperCase(), t.price);
      } catch (err) {
        this.logger.warn(`Seed price failed for ${sym}: ${(err as Error).message}`);
      }
      await this.openRound(sym);
    }
  }

  onModuleDestroy(): void {
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
    this.events.off('price.*', this.priceListener);
  }

  // Stamp serverNow at retrieval/emit using Binance-derived time so client
  // skew correction aligns the sidebar with the chart candle boundary.
  private stamp(r: RoundSnapshot): RoundSnapshot {
    return { ...r, serverNow: this.serverTime() };
  }

  getSnapshot(symbol: string): RoundSnapshot | undefined {
    const r = this.current.get(symbol.toUpperCase());
    return r ? this.stamp(r) : undefined;
  }

  getAllSnapshots(): RoundSnapshot[] {
    return Array.from(this.current.values()).map((r) => this.stamp(r));
  }

  // Snapshot of every symbol's current sentiment counters — sent to fresh
  // socket connections so the bar is populated immediately.
  getAllSentiments(): RoundSentiment[] {
    const now = this.serverTime();
    const out: RoundSentiment[] = [];
    for (const r of this.current.values()) {
      const s = this.sentiments.get(r.symbol) ?? { buy: 0, sell: 0 };
      out.push({ symbol: r.symbol, roundId: r.id, buy: s.buy, sell: s.sell, serverNow: now });
    }
    return out;
  }

  // Called by OrdersService right after an order is persisted. Increments
  // the counter for the round's symbol and broadcasts the new ratio so all
  // connected clients see the sentiment bar move in real time.
  recordOrder(symbol: string, side: 'BUY' | 'SELL'): void {
    const SYM = symbol.toUpperCase();
    const round = this.current.get(SYM);
    if (!round) return;
    const curr = this.sentiments.get(SYM) ?? { buy: 0, sell: 0 };
    if (side === 'BUY') curr.buy++;
    else curr.sell++;
    this.sentiments.set(SYM, curr);
    this.events.emit('round.sentiment', {
      symbol: SYM,
      roundId: round.id,
      buy: curr.buy,
      sell: curr.sell,
      serverNow: this.serverTime(),
    } satisfies RoundSentiment);
  }

  // Order placement guard: only accept while the round is in BETTING and at
  // least 1s remains, so we don't race the phase transition.
  acquireOpenRound(symbol: string): RoundSnapshot | null {
    const round = this.current.get(symbol.toUpperCase());
    if (!round) return null;
    if (round.phase !== 'BETTING') return null;
    const remaining = round.bettingEndsAt - this.serverTime();
    if (remaining <= 1000) return null;
    return round;
  }

  private async openRound(symbol: string): Promise<void> {
    const SYM = symbol.toUpperCase();
    if (this.latestPrice.get(SYM) === undefined || !this.latestTickEpoch) {
      // No price/tick yet; retry shortly to avoid creating rounds with stale data
      // or a wrong time anchor.
      this.timers.set(SYM, setTimeout(() => void this.openRound(symbol), 500));
      return;
    }
    // Align round boundaries to the same 30s wall-clock grid the chart's
    // candles use (Binance-time, because the aggregator buckets by tick
    // timestamp). Use serverTime() instead of Date.now() so this works even
    // when the host clock drifts from Binance.
    const bucketMs = this.phaseDurationSec * 1000;
    const nowMs = this.serverTime();
    let alignedStart = Math.floor(nowMs / bucketMs) * bucketMs;
    if (nowMs - alignedStart > 1000) alignedStart += bucketMs;
    const startDelay = alignedStart - nowMs;
    if (startDelay > 100) {
      this.timers.set(SYM, setTimeout(() => void this.openRound(symbol), startDelay));
      return;
    }
    const now = new Date(alignedStart);
    const bettingEnds = new Date(alignedStart + bucketMs);
    const resultEnds = new Date(alignedStart + bucketMs * 2);

    const row = await this.prisma.round.create({
      data: {
        symbol: SYM,
        bettingStartedAt: now,
        bettingEndsAt: bettingEnds,
        resultEndsAt: resultEnds,
        status: RoundStatus.BETTING,
      },
    });
    const snapshot: RoundSnapshot = {
      id: row.id,
      symbol: SYM,
      phase: 'BETTING',
      bettingStartedAt: now.getTime(),
      bettingEndsAt: bettingEnds.getTime(),
      resultEndsAt: resultEnds.getTime(),
      entryPrice: null,
      phaseDurationSeconds: this.phaseDurationSec,
      serverNow: this.serverTime(),
    };
    this.current.set(SYM, snapshot);
    // Fresh round → reset sentiment counters and broadcast the zeroed state
    // so the sidebar bar resets to the neutral 0/0 split.
    this.sentiments.set(SYM, { buy: 0, sell: 0 });
    this.events.emit('round.sentiment', {
      symbol: SYM,
      roundId: row.id,
      buy: 0,
      sell: 0,
      serverNow: this.serverTime(),
    } satisfies RoundSentiment);
    this.events.emit('round.betting', this.stamp(snapshot));
    this.logger.log(`Round BETTING ${SYM} id=${row.id}`);

    // Schedule the transition for the exact Binance-time boundary. Delay
    // measured against serverTime() so it lands at the right wall-clock moment.
    const transitionDelay = Math.max(0, bettingEnds.getTime() - this.serverTime());
    this.timers.set(
      SYM,
      setTimeout(() => void this.transitionToResult(symbol), transitionDelay),
    );
  }

  private async transitionToResult(symbol: string): Promise<void> {
    const SYM = symbol.toUpperCase();
    const open = this.current.get(SYM);
    if (!open) return;
    const entryPrice = this.latestPrice.get(SYM) ?? 0;

    await this.prisma.$transaction([
      this.prisma.round.update({
        where: { id: open.id },
        data: { entryPrice, status: RoundStatus.RESULT },
      }),
      // Stamp entryPrice on all pending orders so they have a fair reference
      // even if a settlement-time anomaly happens.
      this.prisma.order.updateMany({
        where: { roundId: open.id, status: OrderStatus.PENDING },
        data: { entryPrice },
      }),
    ]);

    const next: RoundSnapshot = { ...open, phase: 'RESULT', entryPrice };
    this.current.set(SYM, next);
    this.events.emit('round.result', this.stamp(next));
    this.logger.log(`Round RESULT ${SYM} id=${open.id} entry=${entryPrice}`);

    const settleDelay = Math.max(0, open.resultEndsAt - this.serverTime());
    this.timers.set(
      SYM,
      setTimeout(() => void this.settleAndStartNext(symbol), settleDelay),
    );
  }

  private async settleAndStartNext(symbol: string): Promise<void> {
    const SYM = symbol.toUpperCase();
    const open = this.current.get(SYM);
    if (!open || open.entryPrice === null) return;
    const entry = open.entryPrice;
    const closePrice = this.latestPrice.get(SYM) ?? entry;
    let color: RoundColor;
    if (closePrice > entry) color = RoundColor.GREEN;
    else if (closePrice < entry) color = RoundColor.RED;
    else color = RoundColor.DOJI;

    await this.prisma.$transaction(async (tx) => {
      await tx.round.update({
        where: { id: open.id },
        data: { closePrice, color, status: RoundStatus.SETTLED, settledAt: new Date() },
      });
      const orders = await tx.order.findMany({
        where: { roundId: open.id, status: OrderStatus.PENDING },
      });
      for (const o of orders) {
        const amount = Number(o.amount);
        let status: OrderStatus;
        let payout = 0;
        if (color === RoundColor.DOJI) {
          status = OrderStatus.DOJI;
          payout = amount; // refund stake on doji
        } else {
          const userColor = o.side === 'BUY' ? RoundColor.GREEN : RoundColor.RED;
          if (userColor === color) {
            status = OrderStatus.WON;
            payout = amount + amount * this.payoutRate;
          } else {
            status = OrderStatus.LOST;
            payout = 0;
          }
        }
        await tx.order.update({
          where: { id: o.id },
          data: { status, closePrice, payout, settledAt: new Date() },
        });
        if (payout > 0) {
          await tx.user.update({
            where: { id: o.userId },
            data: { balance: { increment: payout } },
          });
        }
      }
    });

    const event: RoundSettledEvent = {
      id: open.id,
      symbol: SYM,
      entryPrice: entry,
      closePrice,
      color: color as 'GREEN' | 'RED' | 'DOJI',
      bettingStartedAt: open.bettingStartedAt,
      bettingEndsAt: open.bettingEndsAt,
      resultEndsAt: open.resultEndsAt,
      serverNow: this.serverTime(),
    };
    this.events.emit('round.settled', event);
    this.logger.log(
      `Round SETTLED ${SYM} id=${open.id} entry=${entry} close=${closePrice} ${color}`,
    );

    await this.openRound(symbol);
  }
}
