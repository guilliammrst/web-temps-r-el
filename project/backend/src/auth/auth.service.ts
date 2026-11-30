import { Inject, Injectable, UnauthorizedException, forwardRef } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { AuthIdentity, LoginResponse } from '@restaurant/shared';
import * as bcrypt from 'bcrypt';
import { UsersService } from '../users/users.service';

export interface JwtPayload extends AuthIdentity {
  sub: string;
}

@Injectable()
export class AuthService {
  constructor(
    @Inject(forwardRef(() => UsersService)) private readonly usersService: UsersService,
    private readonly jwtService: JwtService,
  ) {}

  async login(name: string, password: string): Promise<LoginResponse> {
    const user = await this.usersService.findByNameWithPassword(name);
    if (!user || !(await bcrypt.compare(password, user.password))) {
      throw new UnauthorizedException('invalid_credentials');
    }

    const identity: AuthIdentity = {
      name: user.name,
      role: user.role as unknown as AuthIdentity['role'],
      restaurantId: user.restaurantId,
    };
    const payload: JwtPayload = { sub: user.id, ...identity };
    const accessToken = await this.jwtService.signAsync(payload);
    return { accessToken, identity };
  }

  /**
   * Verifies a token handed by a Socket.IO handshake or REST Authorization
   * header and returns the identity carried in it. The signature check is
   * what turns this from a client-asserted claim back into a server-issued
   * proof: nothing here is re-read from the socket/request itself.
   */
  async verify(token: string): Promise<AuthIdentity> {
    const payload = await this.jwtService.verifyAsync<JwtPayload>(token);
    return { name: payload.name, role: payload.role, restaurantId: payload.restaurantId };
  }
}
