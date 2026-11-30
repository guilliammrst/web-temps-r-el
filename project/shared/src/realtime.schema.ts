import { z } from 'zod';
import { Role } from './role.enum';

/**
 * This shape is what the gateway attaches to `socket.data.identity` once the
 * handshake JWT (issued by POST /auth/login) has been verified — never the
 * raw claims a client could send. Kept for the Socket.IO handshake schema of
 * pre-JWT connections and for typing what's exposed to the rest of the app.
 */
export const socketIdentitySchema = z.object({
  name: z.string().min(1),
  role: z.nativeEnum(Role),
  restaurantId: z.string().min(1),
});
export type SocketIdentity = z.infer<typeof socketIdentitySchema>;

export function restaurantRoom(restaurantId: string): string {
  return `restaurant:${restaurantId}`;
}

export function kitchenRoom(restaurantId: string): string {
  return `restaurant:${restaurantId}:kitchen`;
}

export function serviceRoom(restaurantId: string): string {
  return `restaurant:${restaurantId}:service`;
}

export function orderRoom(orderId: string): string {
  return `order:${orderId}`;
}

export const orderJoinCommandSchema = z.object({
  orderId: z.string().min(1),
});
export type OrderJoinCommand = z.infer<typeof orderJoinCommandSchema>;

export const roomAckSchema = z.object({
  accepted: z.boolean(),
  errorCode: z.string().optional(),
});
export type RoomAck = z.infer<typeof roomAckSchema>;

export const presenceMemberSchema = z.object({
  name: z.string(),
  role: z.nativeEnum(Role),
});
export type PresenceMember = z.infer<typeof presenceMemberSchema>;

export const presenceSnapshotSchema = z.object({
  type: z.literal('presence:snapshot'),
  members: z.array(presenceMemberSchema),
});
export type PresenceSnapshot = z.infer<typeof presenceSnapshotSchema>;

export const presenceEventSchema = z.object({
  type: z.enum(['presence:joined', 'presence:left']),
  member: presenceMemberSchema,
});
export type PresenceEvent = z.infer<typeof presenceEventSchema>;
