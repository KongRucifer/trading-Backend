import { OnEvent } from '@nestjs/event-emitter';
import {
  OnGatewayConnection,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { RoundsService } from './rounds.service';
import type { RoundSentiment, RoundSettledEvent, RoundSnapshot } from './rounds.service';

@WebSocketGateway({
  cors: { origin: process.env.FRONTEND_ORIGIN ?? 'http://localhost:3000', credentials: true },
})
export class RoundsGateway implements OnGatewayConnection {
  @WebSocketServer() server!: Server;

  constructor(private readonly rounds: RoundsService) {}

  // Send the current per-symbol state to a new client immediately, so the UI
  // can render timers and disable state before the next event fires.
  handleConnection(client: Socket): void {
    client.emit('round.snapshot', this.rounds.getAllSnapshots());
    client.emit('round.sentiment.snapshot', this.rounds.getAllSentiments());
  }

  @OnEvent('round.betting')
  onBetting(payload: RoundSnapshot): void {
    this.server.emit('round.betting', payload);
  }

  @OnEvent('round.result')
  onResult(payload: RoundSnapshot): void {
    this.server.emit('round.result', payload);
  }

  @OnEvent('round.settled')
  onSettled(payload: RoundSettledEvent): void {
    this.server.emit('round.settled', payload);
  }

  @OnEvent('round.sentiment')
  onSentiment(payload: RoundSentiment): void {
    this.server.emit('round.sentiment', payload);
  }
}
