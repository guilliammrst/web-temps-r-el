import { Body, Controller, Get, Param, Patch, Post, Query, Req, Sse, UseGuards } from '@nestjs/common';
import {
  AuthIdentity,
  CreateOrderDto,
  createOrderSchema,
  OrderUpdatesQuery,
  orderUpdatesQuerySchema,
  UpdateOrderStatusDto,
  updateOrderStatusSchema,
} from '@restaurant/shared';
import { Request } from 'express';
import { Identity } from '../auth/identity.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { OrdersService } from './orders.service';

@Controller('orders')
@UseGuards(JwtAuthGuard)
export class OrdersController {
  constructor(private readonly ordersService: OrdersService) {}

  @Post()
  create(
    @Body(new ZodValidationPipe(createOrderSchema)) dto: CreateOrderDto,
    @Identity() identity: AuthIdentity,
  ) {
    return this.ordersService.create(dto, identity);
  }

  @Get()
  findCurrent(@Identity() identity: AuthIdentity) {
    return this.ordersService.findCurrent(identity);
  }

  @Get('updates')
  waitForUpdates(
    @Query(new ZodValidationPipe(orderUpdatesQuerySchema)) query: OrderUpdatesQuery,
    @Identity() identity: AuthIdentity,
  ) {
    return this.ordersService.waitForUpdates(query.after, identity);
  }

  @Sse('stream')
  stream(@Req() req: Request, @Identity() identity: AuthIdentity) {
    const lastEventId = Number(req.headers['last-event-id'] ?? 0) || 0;
    return this.ordersService.streamEvents(lastEventId, identity);
  }

  @Get(':id')
  findOne(@Param('id') id: string, @Identity() identity: AuthIdentity) {
    return this.ordersService.findOne(id, identity);
  }

  @Patch(':id/status')
  updateStatus(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateOrderStatusSchema)) dto: UpdateOrderStatusDto,
    @Identity() identity: AuthIdentity,
  ) {
    return this.ordersService.updateStatus(id, dto.status, identity);
  }
}
