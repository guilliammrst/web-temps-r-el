import { randomUUID } from 'crypto';
import { IncomingMessage } from 'http';
import { Duplex } from 'stream';
import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import {
  AuthIdentity,
  ChatConnected,
  ChatMessageAck,
  chatMessageCreateSchema,
  restaurantRoom,
} from '@restaurant/shared';
import { WebSocket, WebSocketServer } from 'ws';
import { AuthService } from '../auth/auth.service';
import { ChatService } from './chat.service';
import { SocketRateLimiter } from './socket-rate-limiter';

export const NATIVE_CHAT_PATH = '/ws/chat';

const MAX_PAYLOAD_BYTES = 2_048;
const MAX_BUFFERED_BYTES = 1_000_000;
const HEARTBEAT_MS = 30_000;
const CHAT_RATE_LIMIT = { limit: 5, windowMs: 5_000 };

interface NativeClient {
  id: string;
  identity: AuthIdentity;
  alive: boolean;
}

/**
 * Séance 2: chat on a native WebSocket (`ws`, no Socket.IO). Clients connect
 * to `/ws/chat?token=<JWT>` (a browser WebSocket cannot set headers). Same
 * contract as the Socket.IO chat: `chat:message:create` command,
 * `chat:message:ack` acknowledgement, `chat:message:created` server event.
 * Only the restaurant general channel is available here.
 */
@Injectable()
export class NativeChatServer implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(NativeChatServer.name);
  private readonly wss = new WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD_BYTES });
  private readonly clients = new Map<WebSocket, NativeClient>();
  private readonly limiter = new SocketRateLimiter(CHAT_RATE_LIMIT.limit, CHAT_RATE_LIMIT.windowMs);
  private heartbeat?: ReturnType<typeof setInterval>;

  constructor(
    private readonly adapterHost: HttpAdapterHost,
    private readonly authService: AuthService,
    private readonly chatService: ChatService,
  ) {}

  onApplicationBootstrap(): void {
    const httpServer = this.adapterHost.httpAdapter.getHttpServer();
    httpServer.on('upgrade', (request: IncomingMessage, socket: Duplex, head: Buffer) => {
      const url = new URL(request.url ?? '/', 'http://localhost');
      if (url.pathname !== NATIVE_CHAT_PATH) {
        return; // leave other upgrades (Socket.IO) to their own listener
      }
      void this.authenticate(url.searchParams.get('token'))
        .then((identity) => {
          this.wss.handleUpgrade(request, socket, head, (ws) => this.onConnection(ws, identity));
        })
        .catch(() => {
          socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
          socket.destroy();
        });
    });

    this.heartbeat = setInterval(() => {
      for (const [ws, client] of this.clients) {
        if (!client.alive) {
          ws.terminate();
          continue;
        }
        client.alive = false;
        ws.ping();
      }
    }, HEARTBEAT_MS);
  }

  onModuleDestroy(): void {
    clearInterval(this.heartbeat);
    this.wss.close();
  }

  private async authenticate(token: string | null): Promise<AuthIdentity> {
    if (!token) {
      throw new Error('missing_token');
    }
    return this.authService.verify(token);
  }

  private onConnection(ws: WebSocket, identity: AuthIdentity): void {
    const client: NativeClient = { id: randomUUID(), identity, alive: true };
    this.clients.set(ws, client);
    this.logger.log(`${identity.name} connected to native chat (${identity.restaurantId})`);

    ws.on('pong', () => {
      client.alive = true;
    });
    ws.on('message', (data) => void this.onMessage(ws, client, data.toString()));
    ws.on('close', () => {
      this.clients.delete(ws);
      this.limiter.clear(client.id);
      this.logger.log(`${identity.name} left native chat`);
    });
    ws.on('error', () => ws.terminate());

    this.send(ws, { type: 'chat:connected', author: identity.name } satisfies ChatConnected);
  }

  private async onMessage(ws: WebSocket, client: NativeClient, raw: string): Promise<void> {
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      this.ack(ws, '', { accepted: false, errorCode: 'invalid_message' });
      return;
    }
    const clientMessageId = extractClientMessageId(body);

    if (!this.limiter.consume(client.id)) {
      this.ack(ws, clientMessageId, { accepted: false, errorCode: 'rate_limited' });
      return;
    }

    const result = chatMessageCreateSchema.safeParse(body);
    if (!result.success) {
      this.ack(ws, clientMessageId, { accepted: false, errorCode: 'invalid_message' });
      return;
    }

    const { channelId, content } = result.data;
    if (channelId !== restaurantRoom(client.identity.restaurantId)) {
      this.ack(ws, clientMessageId, { accepted: false, errorCode: 'forbidden_channel' });
      return;
    }

    const message = await this.chatService.save({
      restaurantId: client.identity.restaurantId,
      channelId,
      author: client.identity.name, // never taken from the payload
      content,
      clientMessageId: result.data.clientMessageId,
    });
    for (const [peer, peerClient] of this.clients) {
      if (peerClient.identity.restaurantId === client.identity.restaurantId) {
        this.send(peer, message);
      }
    }
    this.ack(ws, result.data.clientMessageId, { accepted: true, messageId: message.messageId });
  }

  private ack(
    ws: WebSocket,
    clientMessageId: string,
    outcome: { accepted: boolean; messageId?: string; errorCode?: string },
  ): void {
    this.send(ws, { type: 'chat:message:ack', clientMessageId, ...outcome } satisfies ChatMessageAck);
  }

  private send(ws: WebSocket, payload: unknown): void {
    // A slow client must not make the server buffer without bound.
    if (ws.readyState !== WebSocket.OPEN || ws.bufferedAmount > MAX_BUFFERED_BYTES) {
      return;
    }
    ws.send(JSON.stringify(payload));
  }
}

function extractClientMessageId(body: unknown): string {
  if (typeof body === 'object' && body !== null && 'clientMessageId' in body) {
    const value = (body as Record<string, unknown>)['clientMessageId'];
    return typeof value === 'string' ? value : '';
  }
  return '';
}
