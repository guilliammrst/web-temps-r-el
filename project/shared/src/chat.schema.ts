import { z } from 'zod';

export const chatMessageCreateSchema = z.object({
  type: z.literal('chat:message:create'),
  clientMessageId: z.string().min(1),
  channelId: z.string().min(1),
  content: z.string().trim().min(1).max(500),
});
export type ChatMessageCreate = z.infer<typeof chatMessageCreateSchema>;

export const chatMessageCreatedSchema = z.object({
  type: z.literal('chat:message:created'),
  eventId: z.number().int(),
  messageId: z.string(),
  channelId: z.string(),
  clientMessageId: z.string().optional(),
  author: z.string(),
  content: z.string(),
  createdAt: z.coerce.date(),
});
export type ChatMessageCreated = z.infer<typeof chatMessageCreatedSchema>;

export const chatMessageAckSchema = z.object({
  type: z.literal('chat:message:ack'),
  clientMessageId: z.string(),
  accepted: z.boolean(),
  messageId: z.string().optional(),
  errorCode: z.string().optional(),
});
export type ChatMessageAck = z.infer<typeof chatMessageAckSchema>;

export const chatConnectedSchema = z.object({
  type: z.literal('chat:connected'),
  author: z.string(),
});
export type ChatConnected = z.infer<typeof chatConnectedSchema>;

export const chatServerMessageSchema = z.discriminatedUnion('type', [
  chatMessageCreatedSchema,
  chatMessageAckSchema,
  chatConnectedSchema,
]);
export type ChatServerMessage = z.infer<typeof chatServerMessageSchema>;

export const chatHistorySchema = z.object({
  type: z.literal('chat:history'),
  channelId: z.string(),
  messages: z.array(chatMessageCreatedSchema),
});
export type ChatHistory = z.infer<typeof chatHistorySchema>;

export const CHAT_HISTORY_LIMIT = 50;
