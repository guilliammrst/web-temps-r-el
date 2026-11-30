import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { AuthIdentity } from '@restaurant/shared';
import { Request } from 'express';
import { AuthService } from './auth.service';

export type AuthenticatedRequest = Request & { identity: AuthIdentity };

/**
 * Accepts the JWT from `Authorization: Bearer` or, because the browser
 * `EventSource` API cannot set headers, from the `access_token` query
 * parameter (used by the SSE stream only).
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(private readonly authService: AuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const header = request.headers.authorization;
    const queryToken = request.query['access_token'];
    const token = header?.startsWith('Bearer ')
      ? header.slice('Bearer '.length)
      : typeof queryToken === 'string'
        ? queryToken
        : '';
    if (!token) {
      throw new UnauthorizedException('missing_token');
    }
    try {
      request.identity = await this.authService.verify(token);
    } catch {
      throw new UnauthorizedException('invalid_token');
    }
    return true;
  }
}
