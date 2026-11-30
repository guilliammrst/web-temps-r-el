import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { OrderEventsEmitter } from './order-events.emitter';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';

@Module({
  imports: [AuthModule],
  controllers: [OrdersController],
  providers: [OrdersService, OrderEventsEmitter],
  exports: [OrdersService],
})
export class OrdersModule {}
