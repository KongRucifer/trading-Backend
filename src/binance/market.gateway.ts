import { Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { BinanceStreamService } from './binance.stream.service';
import type { KlineTick, PriceTick } from './binance.stream.service';
import { type Candle } from './candle.aggregator';

@WebSocketGateway({
  cors: { origin: process.env.FRONTEND_ORIGIN ?? 'http://localhost:3000', credentials: true },
})
export class MarketGateway implements OnGatewayDisconnect {
  private readonly logger = new Logger(MarketGateway.name);
  private readonly clientSubs = new Map<string, Set<string>>();

  @WebSocketServer()
  server!: Server;

  constructor(private readonly stream: BinanceStreamService) {}

  @SubscribeMessage('subscribe')
  handleSubscribe(
    @MessageBody() symbol: string,
    @ConnectedSocket() client: Socket,
  ): { ok: true; symbol: string } {
    const sym = symbol.toLowerCase();
    void client.join(`sym:${sym}`);
    const set = this.clientSubs.get(client.id) ?? new Set();
    if (!set.has(sym)) {
      set.add(sym);
      this.stream.subscribe(sym);
    }
    this.clientSubs.set(client.id, set);
    this.logger.log(`Client ${client.id} subscribed to ${sym}`);
    return { ok: true, symbol: sym };
  }

  @SubscribeMessage('unsubscribe')
  handleUnsubscribe(
    @MessageBody() symbol: string,
    @ConnectedSocket() client: Socket,
  ): { ok: true; symbol: string } {
    const sym = symbol.toLowerCase();
    void client.leave(`sym:${sym}`);
    const set = this.clientSubs.get(client.id);
    if (set?.delete(sym)) this.stream.unsubscribe(sym);
    return { ok: true, symbol: sym };
  }

  handleDisconnect(client: Socket): void {
    const set = this.clientSubs.get(client.id);
    if (!set) return;
    for (const sym of set) this.stream.unsubscribe(sym);
    this.clientSubs.delete(client.id);
  }

  @OnEvent('price.*')
  forwardTick(payload: PriceTick): void {
    this.server.to(`sym:${payload.symbol.toLowerCase()}`).emit('price', payload);
  }

  @OnEvent('kline.*')
  forwardKline(payload: KlineTick): void {
    this.server.to(`sym:${payload.symbol.toLowerCase()}`).emit('kline', payload);
  }

  @OnEvent('candle.*')
  forwardCandle(payload: Candle): void {
    this.server.to(`sym:${payload.symbol.toLowerCase()}`).emit('candle', payload);
  }
}
