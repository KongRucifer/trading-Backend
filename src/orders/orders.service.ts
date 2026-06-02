import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { OrderStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RoundsService } from '../rounds/rounds.service';

export interface PlaceOrderJob {
  userId: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  amount: number;
}

export interface PlaceOrderResult {
  id: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  amount: number;
  entryPrice: number | null;
  roundId: string;
  newBalance: number;
  status: string;
  createdAt: string;
}

// Processes orders synchronously inside a Postgres transaction. The Postgres
// transaction already serializes balance updates correctly, so we don't need
// a Redis queue for this scale. If we ever need to absorb high-throughput
// bursts, we can re-introduce a queue in front of this method.
@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly rounds: RoundsService,
  ) {}

  async place(job: PlaceOrderJob): Promise<PlaceOrderResult> {
    const { userId, symbol, side, amount } = job;
    const round = this.rounds.acquireOpenRound(symbol);
    if (!round) {
      throw new BadRequestException(
        'Betting is closed for this round — wait for the next betting phase',
      );
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({ where: { id: userId } });
      if (!user) throw new BadRequestException('User not found');
      const balance = Number(user.balance);
      if (balance < amount) throw new BadRequestException('Insufficient balance');

      const updatedUser = await tx.user.update({
        where: { id: userId },
        data: { balance: { decrement: amount } },
      });
      const order = await tx.order.create({
        data: {
          userId,
          roundId: round.id,
          symbol,
          side,
          amount,
          // entryPrice is stamped in by RoundsService at the BETTING→RESULT
          // transition (the open of the prediction candle).
          status: OrderStatus.PENDING,
        },
      });
      return { order, newBalance: Number(updatedUser.balance) };
    });

    this.logger.log(
      `Order ${result.order.id} placed user=${userId} ${symbol} ${side} $${amount}`,
    );
    // Bump the round's BUY/SELL counter and broadcast — drives the live
    // trader-sentiments bar on every connected client.
    this.rounds.recordOrder(symbol, side);
    return {
      id: result.order.id,
      symbol: result.order.symbol,
      side: result.order.side as 'BUY' | 'SELL',
      amount: Number(result.order.amount),
      entryPrice:
        result.order.entryPrice === null ? null : Number(result.order.entryPrice),
      roundId: result.order.roundId,
      newBalance: result.newBalance,
      status: result.order.status,
      createdAt: result.order.createdAt.toISOString(),
    };
  }
}
