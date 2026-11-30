import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { AuthIdentity } from '@restaurant/shared';
import { AuthenticatedRequest } from './jwt-auth.guard';

export const Identity = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AuthIdentity =>
    context.switchToHttp().getRequest<AuthenticatedRequest>().identity,
);
