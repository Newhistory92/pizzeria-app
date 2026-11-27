import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { OAuth2Client } from 'google-auth-library';
import jwt from 'jsonwebtoken';
import { loadEnv } from '../../config/env';
import { User, UserRole } from './entities/user.entity';

/**
 * Token de inyección del `OAuth2Client` de `google-auth-library`. Se expone
 * como provider separado (en vez de instanciarlo inline en el servicio) para
 * que los tests e2e puedan reemplazarlo con un stub vía
 * `overrideProvider(GOOGLE_OAUTH_CLIENT)` y así controlar `verifyIdToken` sin
 * llamadas reales a Google.
 */
export const GOOGLE_OAUTH_CLIENT = 'GOOGLE_OAUTH_CLIENT';

/** Vigencia del JWT para clientes (Global Constraints del plan: 30 días). */
const CUSTOMER_TOKEN_TTL = '30d';

export interface UserDto {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

export interface LoginResult {
  accessToken: string;
  user: UserDto;
}

interface GoogleIdentity {
  email: string;
  sub: string;
  name: string;
}

@Injectable()
export class AuthService {
  private readonly env = loadEnv();

  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    @Inject(GOOGLE_OAUTH_CLIENT) private readonly googleClient: OAuth2Client,
  ) {}

  /**
   * Valida el `idToken` de Google, y busca o crea al `User` correspondiente.
   * Google es la fuente de verdad del email: nunca se confía en uno que
   * venga del body de la request. Todo usuario creado aquí arranca con rol
   * `customer` — la resolución de roles de personal vía lista blanca es
   * responsabilidad de Task 4, no de este método.
   */
  async loginWithGoogle(idToken: string): Promise<LoginResult> {
    const identity = await this.verifyGoogleToken(idToken);
    const email = identity.email.toLowerCase();

    const user = await this.findOrCreateCustomer(email, identity);
    const accessToken = this.issueAccessToken(user);

    return {
      accessToken,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
      },
    };
  }

  private async findOrCreateCustomer(
    email: string,
    identity: GoogleIdentity,
  ): Promise<User> {
    const existing = await this.users.findOne({ where: { email } });
    if (existing) {
      return existing;
    }

    const created = this.users.create({
      email,
      googleId: identity.sub,
      name: identity.name,
      role: UserRole.CUSTOMER,
    });
    return this.users.save(created);
  }

  private async verifyGoogleToken(idToken: string): Promise<GoogleIdentity> {
    let payload;
    try {
      const ticket = await this.googleClient.verifyIdToken({
        idToken,
        audience: this.env.GOOGLE_CLIENT_IDS,
      });
      payload = ticket.getPayload();
    } catch {
      throw new UnauthorizedException('idToken de Google inválido');
    }

    if (!payload?.email || !payload.sub) {
      throw new UnauthorizedException('idToken de Google inválido');
    }

    return {
      email: payload.email,
      sub: payload.sub,
      name: payload.name ?? payload.email,
    };
  }

  private issueAccessToken(user: User): string {
    return jwt.sign(
      { sub: user.id, email: user.email, role: user.role },
      this.env.JWT_SECRET,
      { expiresIn: CUSTOMER_TOKEN_TTL },
    );
  }
}
