import { Injectable } from '@nestjs/common';
import { ChatMessage } from '@prisma/client';
import { CHAT_HISTORY_LIMIT, ChatMessageCreated } from '@restaurant/shared';
import { PrismaService } from '../prisma/prisma.service';

function toCreatedEvent(message: ChatMessage): ChatMessageCreated {
  return {
    type: 'chat:message:created',
    eventId: message.id,
    messageId: String(message.id),
    channelId: message.channelId,
    clientMessageId: message.clientMessageId ?? undefined,
    author: message.author,
    content: message.content,
    createdAt: message.createdAt,
  };
}

/** Chat messages survive restarts; the DB id doubles as the chat eventId. */
@Injectable()
export class ChatService {
  constructor(private readonly prisma: PrismaService) {}

  async save(input: {
    restaurantId: string;
    channelId: string;
    author: string;
    content: string;
    clientMessageId: string;
  }): Promise<ChatMessageCreated> {
    const message = await this.prisma.chatMessage.create({ data: input });
    return toCreatedEvent(message);
  }

  async history(channelId: string): Promise<ChatMessageCreated[]> {
    const rows = await this.prisma.chatMessage.findMany({
      where: { channelId },
      orderBy: { id: 'desc' },
      take: CHAT_HISTORY_LIMIT,
    });
    return rows.reverse().map(toCreatedEvent);
  }
}
