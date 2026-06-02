import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { CurrentUser, type AuthUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { HistoryQueryDto } from './dto/history.query.dto';
import { UsersService } from './users.service';

@UseGuards(JwtAuthGuard)
@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get('me')
  me(@CurrentUser() user: AuthUser) {
    return this.users.getProfile(user.id);
  }

  @Get('me/orders')
  myOrders(@CurrentUser() user: AuthUser) {
    return this.users.getRecentOrders(user.id);
  }

  @Get('me/history')
  history(@CurrentUser() user: AuthUser, @Query() query: HistoryQueryDto) {
    return this.users.getHistory(user.id, {
      status: query.status,
      from: query.from ? new Date(query.from) : undefined,
      to: query.to ? new Date(query.to) : undefined,
      page: query.page,
      limit: query.limit,
    });
  }
}
