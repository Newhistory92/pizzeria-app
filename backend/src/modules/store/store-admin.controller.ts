import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Patch,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { Roles } from '../../common/roles.decorator';
import { RolesGuard } from '../../common/roles.guard';
import { UserRole } from '../auth/entities/user.entity';
import { StoreSettings } from './entities/store-settings.entity';
import { STORE_SETTINGS_ID } from './store-hours.service';

interface UpdateStoreSettingsRequest {
  acceptingOrders?: boolean;
  minOrderAmountCents?: number;
  reportDayCutoffHour?: number;
  timezone?: string;
}

interface BusinessHoursEntry {
  dayOfWeek: number;
  openTime: string;
  closeTime: string;
}

interface ReplaceBusinessHoursRequest {
  hours: BusinessHoursEntry[];
}

interface AdminBusinessHoursDto {
  id: string;
  dayOfWeek: number;
  openTime: string;
  closeTime: string;
}

/** Forma de una fila cruda de `business_hours` tal como la devuelve la SQL. */
interface BusinessHoursRow {
  id: string;
  day_of_week: number;
  open_time: string;
  close_time: string;
}

/** Acepta "HH:MM" o "HH:MM:SS", igual que la columna `time` de Postgres. */
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;

/**
 * Configuración del local y pausa de pedidos para admin.
 *
 * `POST /admin/orders/pause` y `POST /admin/orders/resume` son la única
 * excepción admin+staff de este controller (matriz de permisos del diseño:
 * la pausa es una decisión operativa de cocina cuando se saturó, no una
 * configuración de negocio). Todo lo demás —settings y horarios— es
 * admin-only vía `@Roles(UserRole.ADMIN)` a nivel de clase.
 */
@Controller('admin')
@UseGuards(RolesGuard)
@Roles(UserRole.ADMIN)
export class StoreAdminController {
  constructor(
    @InjectRepository(StoreSettings)
    private readonly storeSettingsRepo: Repository<StoreSettings>,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  @Get('store-settings')
  async getSettings(): Promise<StoreSettings> {
    // Fila singleton sembrada por la migración (ver entidad): siempre existe.
    return (await this.storeSettingsRepo.findOneBy({
      id: STORE_SETTINGS_ID,
    })) as StoreSettings;
  }

  @Patch('store-settings')
  async updateSettings(
    @Body() body: UpdateStoreSettingsRequest,
  ): Promise<StoreSettings> {
    // Se construye el patch a mano (en vez de reenviar `body` tal cual a
    // `repo.update`) para no permitir que el request escriba columnas que
    // no sean las cuatro soportadas acá (ej. `id`, el singleton).
    const patch: Partial<StoreSettings> = {};

    if (body.acceptingOrders !== undefined) {
      if (typeof body.acceptingOrders !== 'boolean') {
        throw new BadRequestException('acceptingOrders debe ser boolean');
      }
      patch.acceptingOrders = body.acceptingOrders;
    }
    if (body.minOrderAmountCents !== undefined) {
      this.assertCents(body.minOrderAmountCents, 'minOrderAmountCents');
      patch.minOrderAmountCents = body.minOrderAmountCents;
    }
    if (body.reportDayCutoffHour !== undefined) {
      this.assertHour(body.reportDayCutoffHour);
      patch.reportDayCutoffHour = body.reportDayCutoffHour;
    }
    if (body.timezone !== undefined) {
      if (typeof body.timezone !== 'string' || body.timezone.trim().length === 0) {
        throw new BadRequestException('timezone debe ser un string no vacío');
      }
      patch.timezone = body.timezone;
    }

    if (Object.keys(patch).length > 0) {
      await this.storeSettingsRepo.update(STORE_SETTINGS_ID, patch);
    }
    return (await this.storeSettingsRepo.findOneBy({
      id: STORE_SETTINGS_ID,
    })) as StoreSettings;
  }

  /** Lee el set de horarios vigente, ordenado por día. */
  @Get('business-hours')
  async getBusinessHours(): Promise<AdminBusinessHoursDto[]> {
    const rows: BusinessHoursRow[] = await this.dataSource.query(
      `select id, day_of_week, open_time, close_time
       from business_hours
       order by day_of_week asc`,
    );
    return rows.map((row) => ({
      id: row.id,
      dayOfWeek: row.day_of_week,
      openTime: row.open_time,
      closeTime: row.close_time,
    }));
  }

  /**
   * Reemplaza el set completo de horarios (borra todas las filas de
   * `business_hours` e inserta las recibidas), en una transacción para que
   * un horario inválido en el medio del array no deje la tabla vacía.
   */
  @Put('business-hours')
  async replaceBusinessHours(
    @Body() body: ReplaceBusinessHoursRequest,
  ): Promise<AdminBusinessHoursDto[]> {
    if (!Array.isArray(body?.hours)) {
      throw new BadRequestException('hours debe ser un array');
    }

    const seenDays = new Set<number>();
    for (const entry of body.hours) {
      this.assertHoursEntry(entry);
      if (seenDays.has(entry.dayOfWeek)) {
        throw new BadRequestException(
          `dayOfWeek duplicado en el set de horarios: ${entry.dayOfWeek}`,
        );
      }
      seenDays.add(entry.dayOfWeek);
    }

    return this.dataSource.transaction(async (manager) => {
      await manager.query('delete from business_hours');
      const inserted: AdminBusinessHoursDto[] = [];
      for (const entry of body.hours) {
        const [row] = await manager.query(
          `insert into business_hours (day_of_week, open_time, close_time)
           values ($1, $2, $3)
           returning id, day_of_week, open_time, close_time`,
          [entry.dayOfWeek, entry.openTime, entry.closeTime],
        );
        inserted.push({
          id: row.id,
          dayOfWeek: row.day_of_week,
          openTime: row.open_time,
          closeTime: row.close_time,
        });
      }
      return inserted;
    });
  }

  @Post('orders/pause')
  @HttpCode(200)
  @Roles(UserRole.ADMIN, UserRole.STAFF)
  async pause(): Promise<{ ok: true }> {
    await this.storeSettingsRepo.update(STORE_SETTINGS_ID, {
      acceptingOrders: false,
    });
    return { ok: true };
  }

  @Post('orders/resume')
  @HttpCode(200)
  @Roles(UserRole.ADMIN, UserRole.STAFF)
  async resume(): Promise<{ ok: true }> {
    await this.storeSettingsRepo.update(STORE_SETTINGS_ID, {
      acceptingOrders: true,
    });
    return { ok: true };
  }

  private assertCents(value: unknown, field: string): void {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
      throw new BadRequestException(
        `${field} debe ser un entero en centavos`,
      );
    }
  }

  private assertHour(value: unknown): void {
    if (
      typeof value !== 'number' ||
      !Number.isInteger(value) ||
      value < 0 ||
      value > 23
    ) {
      throw new BadRequestException(
        'reportDayCutoffHour debe ser un entero entre 0 y 23',
      );
    }
  }

  private assertHoursEntry(entry: BusinessHoursEntry): void {
    if (
      typeof entry?.dayOfWeek !== 'number' ||
      !Number.isInteger(entry.dayOfWeek) ||
      entry.dayOfWeek < 0 ||
      entry.dayOfWeek > 6
    ) {
      throw new BadRequestException(
        `dayOfWeek debe ser un entero entre 0 y 6 (recibido: ${JSON.stringify(entry?.dayOfWeek)})`,
      );
    }
    if (typeof entry.openTime !== 'string' || !TIME_PATTERN.test(entry.openTime)) {
      throw new BadRequestException(`openTime inválido: "${entry.openTime}"`);
    }
    if (typeof entry.closeTime !== 'string' || !TIME_PATTERN.test(entry.closeTime)) {
      throw new BadRequestException(`closeTime inválido: "${entry.closeTime}"`);
    }
  }
}
