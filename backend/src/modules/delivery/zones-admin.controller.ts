import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { Roles } from '../../common/roles.decorator';
import { RolesGuard } from '../../common/roles.guard';
import { UserRole } from '../auth/entities/user.entity';

export interface AdminZoneDto {
  id: string;
  name: string;
  /** WKT (`ST_AsText`), misma convención `lng lat` que `ZoneResolverService`. */
  polygon: string;
  deliveryFeeCents: number;
  etaMinMinutes: number;
  etaMaxMinutes: number;
  active: boolean;
}

interface ZoneRow {
  id: string;
  name: string;
  polygon: string;
  delivery_fee_cents: number;
  eta_min_minutes: number;
  eta_max_minutes: number;
  active: boolean;
}

const toDto = (row: ZoneRow): AdminZoneDto => ({
  id: row.id,
  name: row.name,
  polygon: row.polygon,
  deliveryFeeCents: Number(row.delivery_fee_cents),
  etaMinMinutes: Number(row.eta_min_minutes),
  etaMaxMinutes: Number(row.eta_max_minutes),
  active: row.active,
});

const ZONE_RETURNING_SQL = `id, name, ST_AsText(polygon) as polygon, delivery_fee_cents,
       eta_min_minutes, eta_max_minutes, active`;

interface CreateZoneRequest {
  name: string;
  polygon: string;
  deliveryFeeCents: number;
  etaMinMinutes: number;
  etaMaxMinutes: number;
  active?: boolean;
}

interface UpdateZoneRequest {
  name?: string;
  polygon?: string;
  deliveryFeeCents?: number;
  etaMinMinutes?: number;
  etaMaxMinutes?: number;
  active?: boolean;
}

/**
 * ABM de zonas de entrega para admin (`@Roles(UserRole.ADMIN)` a nivel de
 * clase: a diferencia del store-admin, acá no hay excepción para staff).
 *
 * El polígono se recibe y persiste como WKT (igual convención que
 * `ZoneResolverService`/los seeds de test: `POLYGON((lng lat, ...))`, orden
 * `lng lat`, anillo cerrado). Se valida ANTES de insertar/actualizar porque
 * una zona rota no es un problema aislado: `ZoneResolverService.resolveZoneForPoint`
 * corre `ST_Covers` contra todas las zonas activas en cada resolución, así
 * que un polígono inválido en una sola fila puede tirar abajo (o devolver
 * basura en) la resolución de zona para TODOS los clientes, no sólo los que
 * caigan en esa zona.
 *
 * `ST_GeomFromText` ya rechaza un anillo que no cierra con un error de
 * Postgres ("geometry contains non-closed rings"); `assertValidPolygon`
 * atrapa eso y lo convierte en 400 en vez de dejarlo escapar como 500.
 * `ST_IsValid` cubre el resto (ej. autointersecciones) sobre geometría que sí
 * parseó.
 */
@Controller('admin/zones')
@UseGuards(RolesGuard)
@Roles(UserRole.ADMIN)
export class ZonesAdminController {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  @Get()
  async list(): Promise<AdminZoneDto[]> {
    const rows: ZoneRow[] = await this.dataSource.query(
      `select ${ZONE_RETURNING_SQL} from delivery_zones order by name asc`,
    );
    return rows.map(toDto);
  }

  @Post()
  async create(@Body() body: CreateZoneRequest): Promise<AdminZoneDto> {
    this.assertName(body?.name);
    this.assertCents(body?.deliveryFeeCents, 'deliveryFeeCents');
    const etaMin = this.assertEtaMinutes(body?.etaMinMinutes, 'etaMinMinutes');
    const etaMax = this.assertEtaMinutes(body?.etaMaxMinutes, 'etaMaxMinutes');
    this.assertEtaOrder(etaMin, etaMax);
    await this.assertValidPolygon(body?.polygon);

    const rows: ZoneRow[] = await this.dataSource.query(
      `insert into delivery_zones
        (name, polygon, delivery_fee_cents, eta_min_minutes, eta_max_minutes, active)
       values
        ($1, ST_SetSRID(ST_GeomFromText($2), 4326), $3, $4, $5, $6)
       returning ${ZONE_RETURNING_SQL}`,
      [body.name, body.polygon, body.deliveryFeeCents, etaMin, etaMax, body.active ?? true],
    );
    return toDto(rows[0]);
  }

  @Patch(':id')
  async update(
    @Param('id') id: string,
    @Body() body: UpdateZoneRequest,
  ): Promise<AdminZoneDto> {
    const current = await this.findOrFail(id);

    const name = body.name ?? current.name;
    const polygon = body.polygon ?? current.polygon;
    const deliveryFeeCents = body.deliveryFeeCents ?? current.deliveryFeeCents;
    const etaMinMinutesRaw = body.etaMinMinutes ?? current.etaMinMinutes;
    const etaMaxMinutesRaw = body.etaMaxMinutes ?? current.etaMaxMinutes;
    const active = body.active ?? current.active;

    this.assertName(name);
    this.assertCents(deliveryFeeCents, 'deliveryFeeCents');
    const etaMin = this.assertEtaMinutes(etaMinMinutesRaw, 'etaMinMinutes');
    const etaMax = this.assertEtaMinutes(etaMaxMinutesRaw, 'etaMaxMinutes');
    this.assertEtaOrder(etaMin, etaMax);
    if (typeof active !== 'boolean') {
      throw new BadRequestException('active debe ser boolean');
    }
    // El polígono ya es válido en la base (se validó al crearlo/actualizarlo
    // la última vez); sólo hace falta re-validar si este request lo cambia.
    if (body.polygon !== undefined) {
      await this.assertValidPolygon(body.polygon);
    }

    // IMPORTANTE: a diferencia de `INSERT ... RETURNING` (que devuelve las
    // filas directamente), el driver de Postgres de TypeORM envuelve el
    // resultado de `UPDATE`/`DELETE` en una tupla `[rows, rowCount]` cuando
    // se llama `dataSource.query()` crudo (ver
    // `PostgresQueryRunner.query()`: `case "UPDATE": result.raw = [raw.rows, raw.rowCount]`).
    // Hay que desestructurar esa tupla; tomar `rows[0]` directamente da la
    // sub-lista de filas en vez de la primera fila.
    const [rows]: [ZoneRow[], number] = await this.dataSource.query(
      `update delivery_zones
       set name = $1,
           polygon = ST_SetSRID(ST_GeomFromText($2), 4326),
           delivery_fee_cents = $3,
           eta_min_minutes = $4,
           eta_max_minutes = $5,
           active = $6
       where id = $7
       returning ${ZONE_RETURNING_SQL}`,
      [name, polygon, deliveryFeeCents, etaMin, etaMax, active, id],
    );
    return toDto(rows[0]);
  }

  /**
   * Baja lógica (`active = false`), no `DELETE` real: `addresses.delivery_zone_id`
   * referencia zonas con `ON DELETE RESTRICT`, así que una zona ya usada por
   * direcciones existentes no podría borrarse sin romper esas filas.
   * Desactivarla alcanza: `ZoneResolverService` ya ignora zonas inactivas.
   */
  @Delete(':id')
  @HttpCode(200)
  async remove(@Param('id') id: string): Promise<{ ok: true }> {
    await this.findOrFail(id);
    await this.dataSource.query(
      `update delivery_zones set active = false where id = $1`,
      [id],
    );
    return { ok: true };
  }

  private async findOrFail(id: string): Promise<AdminZoneDto> {
    const rows: ZoneRow[] = await this.dataSource.query(
      `select ${ZONE_RETURNING_SQL} from delivery_zones where id = $1`,
      [id],
    );
    if (rows.length === 0) {
      throw new NotFoundException('Zona no encontrada');
    }
    return toDto(rows[0]);
  }

  private assertName(name: unknown): void {
    if (typeof name !== 'string' || name.trim().length === 0) {
      throw new BadRequestException('name es requerido');
    }
  }

  private assertCents(value: unknown, field: string): void {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
      throw new BadRequestException(
        `${field} debe ser un entero en centavos`,
      );
    }
  }

  private assertEtaMinutes(value: unknown, field: string): number {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
      throw new BadRequestException(
        `${field} debe ser un entero de minutos (>= 0)`,
      );
    }
    return value;
  }

  private assertEtaOrder(etaMinMinutes: number, etaMaxMinutes: number): void {
    if (etaMinMinutes > etaMaxMinutes) {
      throw new BadRequestException(
        'etaMinMinutes no puede ser mayor que etaMaxMinutes',
      );
    }
  }

  private async assertValidPolygon(polygon: unknown): Promise<void> {
    if (typeof polygon !== 'string' || polygon.trim().length === 0) {
      throw new BadRequestException('polygon es requerido (WKT)');
    }

    let rows: Array<{ is_valid: boolean }>;
    try {
      rows = await this.dataSource.query(
        `select ST_IsValid(ST_SetSRID(ST_GeomFromText($1), 4326)) as is_valid`,
        [polygon],
      );
    } catch {
      // `ST_GeomFromText` tira un error de Postgres (no devuelve null) ante
      // WKT malformado o un anillo que no cierra — se atrapa acá y se
      // traduce a 400 en vez de dejarlo escapar como 500.
      throw new BadRequestException(
        'El polígono es inválido: el WKT es incorrecto o el anillo no cierra',
      );
    }
    if (!rows[0]?.is_valid) {
      throw new BadRequestException(
        'El polígono es inválido (ej. se autointersecta)',
      );
    }
  }
}
