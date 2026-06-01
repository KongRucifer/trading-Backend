import { Controller, Get, Param } from '@nestjs/common';
import { RoundsService } from './rounds.service';

@Controller('rounds')
export class RoundsController {
  constructor(private readonly rounds: RoundsService) {}

  // Snapshot of all symbols' current rounds. Used by the frontend on page load
  // so it can render the timer immediately, before the first WS event.
  @Get()
  list() {
    return this.rounds.getAllSnapshots();
  }

  @Get(':symbol')
  one(@Param('symbol') symbol: string) {
    return this.rounds.getSnapshot(symbol) ?? null;
  }
}
