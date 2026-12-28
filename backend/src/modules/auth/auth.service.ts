import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { OAuth2Client } from 'google-auth-library';
import jwt from 'jsonwebtoken';
import { loadEnv } from '../../config/env';
import { User, UserRole } from './entities/user.entity';
import { StaffWhitelistService } from './staff-whitelist.service';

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

/**
 * Vigencia del JWT para personal (`admin`, `staff`, `rider`): 12 horas
 * (Global Constraints del plan). Más corta que la de `customer` porque,
 * a diferencia del cliente, un token de personal otorga acceso a
 * operaciones sensibles del local — y no hay tabla de refresh tokens que
 * permita revocarlo antes de que expire, así que la ventana de exposición
 * de un token robado o de un acceso que debería haberse revocado se acota
 * reduciendo directamente cuánto dura.
 */
const STAFF_TOKEN_TTL = '12h';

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
    private readonly staffWhitelist: StaffWhitelistService,
  ) {}

  /**
   * Valida el `idToken` de Google, busca o crea al `User` correspondiente, y
   * resuelve su rol. Google es la fuente de verdad del email: nunca se
   * confía en uno que venga del body de la request.
   *
   * El rol sale de `StaffWhitelistService.resolveRole(email)`, con
   * `customer` como default si el email no está en la lista blanca — y se
   * recalcula en cada login, no sólo al crear el usuario. Esto es lo que
   * permite que dar de alta (o de baja) un email en la lista blanca tenga
   * efecto la próxima vez que esa persona inicia sesión, sin necesitar
   * ninguna migración de datos sobre usuarios existentes.
   */
  async loginWithGoogle(idToken: string): Promise<LoginResult> {
    const identity = await this.verifyGoogleToken(idToken);
    const email = identity.email.toLowerCase();
    const role = (await this.staffWhitelist.resolveRole(email)) ?? UserRole.CUSTOMER;

    const user = await this.findOrCreateUser(email, identity, role);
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

  /**
   * SOLO PARA DESARROLLO (Task 2, script `npm run dev:token`). Emite un JWT
   * de cliente real para `email` — mismo secreto, mismo payload y mismo TTL
   * que `loginWithGoogle` — sin pasar por Google. A diferencia de
   * `loginWithGoogle`, nunca consulta `StaffWhitelistService`: el JWT emitido
   * siempre lleva `role: customer`, así que un email de la lista blanca de
   * personal nunca sale con rol de personal acá.
   *
   * Importante: si `email` ya tiene un `User` en la base, este método NUNCA
   * le pisa el rol ahí — a diferencia de `findOrCreateUser` (que si
   * recibiera `UserRole.CUSTOMER` acá degradaría de verdad a un empleado
   * real con sólo correr el script con su email, typo incluido). El `User`
   * existente se lee tal cual está y se firma una copia en memoria con el
   * rol forzado a `customer` sólo para el JWT — `issueAccessToken` únicamente
   * lee esos campos, nunca los persiste. Sólo si el email no existe todavía
   * se crea un `User` nuevo con rol `customer` (ahí no hay nada que
   * degradar). Es una herramienta para probar el checkout del cliente sin
   * client ID de Google, no una puerta de entrada al dashboard ni una forma
   * de revocar el acceso de personal por accidente — por eso tampoco expone
   * ninguna ruta HTTP, sólo el script de `src/scripts/dev-token.ts`.
   */
  async issueDevToken(email: string): Promise<string> {
    const normalized = email.toLowerCase();
    const existing = await this.users.findOne({ where: { email: normalized } });

    if (existing) {
      return this.issueAccessToken({ ...existing, role: UserRole.CUSTOMER });
    }

    const identity: GoogleIdentity = {
      email: normalized,
      sub: `dev-token:${normalized}`,
      name: normalized,
    };
    const created = await this.findOrCreateUser(normalized, identity, UserRole.CUSTOMER);
    return this.issueAccessToken(created);
  }

  private async findOrCreateUser(
    email: string,
    identity: GoogleIdentity,
    role: UserRole,
  ): Promise<User> {
    const existing = await this.users.findOne({ where: { email } });
    if (existing) {
      if (existing.role !== role) {
        existing.role = role;
        return this.users.save(existing);
      }
      return existing;
    }

    const created = this.users.create({
      email,
      googleId: identity.sub,
      name: identity.name,
      role,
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
    const expiresIn =
      user.role === UserRole.CUSTOMER ? CUSTOMER_TOKEN_TTL : STAFF_TOKEN_TTL;
    return jwt.sign(
      { sub: user.id, email: user.email, role: user.role },
      this.env.JWT_SECRET,
      { expiresIn },
    );
  }

  /** Usado por `GET /auth/me`: resuelve el `UserDto` a partir del `sub` del JWT ya validado por `RolesGuard`. */
  async getUserById(id: string): Promise<UserDto | null> {
    const user = await this.users.findOne({ where: { id } });
    if (!user) {
      return null;
    }
    return { id: user.id, email: user.email, name: user.name, role: user.role };
  }
}
