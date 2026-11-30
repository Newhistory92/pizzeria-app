import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { AuthenticatedRequest, RolesGuard } from '../../common/roles.guard';
import { DevicePlatform } from '../auth/entities/device-token.entity';

interface RegisterDeviceTokenRequestBody {
  expoPushToken?: unknown;
  platform?: unknown;
}

export interface DeviceTokenDto {
  id: string;
  platform: DevicePlatform;
  active: boolean;
}

/** Prefijo y cierre que Expo usa en sus push tokens. */
const EXPO_TOKEN_PREFIX = 'ExponentPushToken[';
const EXPO_TOKEN_SUFFIX = ']';

/**
 * Registro del push token de Expo de un dispositivo. Cualquier usuario
 * autenticado registra su propio dispositivo (sin `@Roles(...)`): `userId`
 * sale siempre de `request.user.sub`, nunca del body.
 *
 * El upsert va por `expo_push_token` (la columna unique), no por usuario: si
 * el mismo teléfono inicia sesión con otra cuenta, el token se reapunta al
 * usuario actual, y si estaba dado de baja se reactiva. Valida el body a mano
 * (sin class-validator), igual que el resto del proyecto.
 */
@Controller('device-tokens')
@UseGuards(RolesGuard)
export class DeviceTokensController {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  @Post()
  @HttpCode(201)
  async register(
    @Body() body: RegisterDeviceTokenRequestBody,
    @Req() request: AuthenticatedRequest,
  ): Promise<DeviceTokenDto> {
    // Final review, Minor (bundled): `body?.`, no `body.` — un
    // `POST /device-tokens` sin body tira `TypeError` al leer
    // `.expoPushToken` antes de llegar a `assertExpoPushToken`, lo que
    // responde 500 en vez del 400 que ya existe para un token/platform
    // inválido. El optional chaining hace que un body ausente caiga en la
    // misma validación de siempre (`value` llega `undefined`, que ya
    // dispara `BadRequestException`).
    const expoPushToken = this.assertExpoPushToken(body?.expoPushToken);
    const platform = this.assertPlatform(body?.platform);

    const [row] = await this.dataSource.query(
      `insert into device_tokens (user_id, expo_push_token, platform, active)
       values ($1, $2, $3::device_platform, true)
       on conflict (expo_push_token) do update set
         user_id = excluded.user_id,
         platform = excluded.platform,
         active = true
       returning id, platform, active`,
      [request.user.sub, expoPushToken, platform],
    );

    return { id: row.id, platform: row.platform, active: row.active };
  }

  private assertExpoPushToken(value: unknown): string {
    if (
      typeof value !== 'string' ||
      !value.startsWith(EXPO_TOKEN_PREFIX) ||
      !value.endsWith(EXPO_TOKEN_SUFFIX)
    ) {
      throw new BadRequestException(
        'expoPushToken debe tener el formato ExponentPushToken[...]',
      );
    }
    return value;
  }

  private assertPlatform(value: unknown): DevicePlatform {
    const allowed = Object.values(DevicePlatform) as string[];
    if (typeof value !== 'string' || !allowed.includes(value)) {
      throw new BadRequestException('platform debe ser "ios" o "android"');
    }
    return value as DevicePlatform;
  }
}
