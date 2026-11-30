import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { OrdersModule } from '../orders/orders.module';
import { ChatService } from './chat.service';
import { NativeChatServer } from './native-chat.server';
import { RealtimeGateway } from './realtime.gateway';

@Module({
  imports: [OrdersModule, AuthModule],
  providers: [RealtimeGateway, NativeChatServer, ChatService],
})
export class RealtimeModule {}
