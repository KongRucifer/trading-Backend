import { Injectable, NotFoundException } from '@nestjs/common';
import { OrderStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  async getProfile(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException();
    const { password: _pw, ...safe } = user;
    return safe;
  }

  async getRecentOrders(userId: string, limit = 20) {
    return this.prisma.order.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
  }

  // Paginated order history with optional status + date filters plus a
  // summary aggregation (counts by status, total stake, total payout, net P/L).
  // The summary uses only the date filter, not the status filter — so the
  // numbers stay stable as the user toggles between WON / LOST / ALL views.
  async getHistory(
    userId: string,
    opts: {
      status?: OrderStatus;
      from?: Date;
      to?: Date;
      page?: number;
      limit?: number;
    },
  ) {
    const page = opts.page ?? 1;
    const limit = Math.min(100, opts.limit ?? 20);

    const baseWhere: Prisma.OrderWhereInput = { userId };
    if (opts.from || opts.to) {
      baseWhere.createdAt = {};
      if (opts.from) baseWhere.createdAt.gte = opts.from;
      if (opts.to) baseWhere.createdAt.lte = opts.to;
    }
    const listWhere: Prisma.OrderWhereInput = opts.status
      ? { ...baseWhere, status: opts.status }
      : baseWhere;

    const [items, total, grouped] = await Promise.all([
      this.prisma.order.findMany({
        where: listWhere,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.order.count({ where: listWhere }),
      this.prisma.order.groupBy({
        by: ['status'],
        where: baseWhere,
        _count: { _all: true },
        _sum: { amount: true, payout: true },
      }),
    ]);

    let won = 0;
    let lost = 0;
    let doji = 0;
    let pending = 0;
    let totalAmount = 0;
    let totalPayout = 0;
    for (const row of grouped) {
      const count = row._count._all;
      const amt = Number(row._sum.amount ?? 0);
      const pay = Number(row._sum.payout ?? 0);
      if (row.status === OrderStatus.WON) won = count;
      else if (row.status === OrderStatus.LOST) lost = count;
      else if (row.status === OrderStatus.DOJI) doji = count;
      else if (row.status === OrderStatus.PENDING) pending = count;
      totalAmount += amt;
      totalPayout += pay;
    }
    const totalOrders = won + lost + doji + pending;
    const settledCount = won + lost; // for win-rate (excludes doji refunds + pending)

    return {
      items: items.map((o) => ({
        id: o.id,
        symbol: o.symbol,
        side: o.side,
        amount: Number(o.amount),
        entryPrice: o.entryPrice === null ? null : Number(o.entryPrice),
        closePrice: o.closePrice === null ? null : Number(o.closePrice),
        payout: o.payout === null ? null : Number(o.payout),
        status: o.status,
        createdAt: o.createdAt.toISOString(),
        settledAt: o.settledAt ? o.settledAt.toISOString() : null,
        roundId: o.roundId,
      })),
      total,
      page,
      limit,
      summary: {
        totalOrders,
        won,
        lost,
        doji,
        pending,
        totalAmount,
        totalPayout,
        netProfit: totalPayout - totalAmount,
        winRate: settledCount === 0 ? 0 : Math.round((won / settledCount) * 1000) / 10,
      },
    };
  }
}
