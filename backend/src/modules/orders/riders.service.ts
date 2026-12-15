import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { UserRole } from '../auth/entities/user.entity';

export interface RiderDto {
  userId: string;
  name: string;
  email: string;
  vehicleType: string;
  available: boolean;
}

export interface CreateRiderInput {
  userId: string;
  vehicleType: string;
}

export interface UpdateRiderInput {
  vehicleType?: string;
  available?: boolean;
}

interface RiderRow {
  user_id: string;
  name: string;
  email: string;
  vehicle_type: string;
  available: boolean;
}

/** Columnas/join compartidos por `list`/`findByIdOrThrow`: siempre con `users` para nombre/email. */
const RIDER_SELECT_SQL = `r.user_id, u.name, u.email, r.vehicle_type, r.available`;
const RIDER_FROM_SQL = `riders r join users u on u.id = r.user_id`;

/**
 * ABM de repartidores (Task 2 del plan de fundaciones del dashboard).
 *
 * Hasta esta tarea no había una sola línea de código que insertara en
 * `riders`: la tabla existe desde Task 7 (migración `Logistics1795914135003`)
 * y `OrdersService.assignRider` ya valida una fila ahí, pero nada la
 * llenaba — así que esa acción fallaba siempre, para cualquier id.
 *
 * `create` exige que el `User` de `userId` tenga su email activo en
 * `staff_allowed_emails` con rol `rider` — misma fuente de verdad que
 * `StaffWhitelistService.resolveRole` usa para el login/`RolesGuard` (Task
 * 4): un usuario cuyo rol de personal fue revocado (fila desactivada, o
 * reasignada a otro rol) no puede darse de alta como repartidor. No
 * reusamos `StaffWhitelistService.resolveRole` porque acá hace falta
 * comparar contra el rol exacto (`rider`), no sólo "¿hay alguno vigente?" —
 * con SQL directo sale en una sola consulta, sin una segunda vuelta a la
 * base para comparar roles.
 *
 * El alta es idempotente por `user_id` (`ON CONFLICT DO UPDATE`): volver a
 * dar de alta al mismo usuario actualiza su `vehicle_type` en vez de
 * explotar con una violación de unique constraint.
 */
@Injectable()
export class RidersService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /**
   * Revisión final (Important, finding 4): un repartidor dado de baja de la
   * lista blanca (`staff_allowed_emails.active = false`, o reasignado a otro
   * rol) ya no puede loguearse — `RolesGuard` lo rechaza con 403 en su
   * próximo request — pero hasta este fix `list()` no lo sabía: sólo miraba
   * `riders.available`, así que seguía apareciendo disponible para elegir en
   * el kanban aunque no pudiera volver a actuar sobre el pedido nunca más.
   * El join exige la misma condición que `assertWhitelistedAsRider` usa en
   * `create`: email activo en la lista blanca, con rol exactamente `rider`.
   * Se excluye directamente del listado (la opción más simple, y la única
   * consistente con cómo `list()` ya se comportaba: no hay hoy ningún campo
   * "revocado" que mostrar).
   */
  async list(): Promise<RiderDto[]> {
    const rows: RiderRow[] = await this.dataSource.query(
      `select ${RIDER_SELECT_SQL} from ${RIDER_FROM_SQL}
       join staff_allowed_emails w on w.email = u.email and w.active = true and w.role = $1
       order by u.name asc`,
      [UserRole.RIDER],
    );
    return rows.map((row) => this.toDto(row));
  }

  async create(input: CreateRiderInput): Promise<RiderDto> {
    const [user]: Array<{ id: string; email: string }> = await this.dataSource.query(
      `select id, email from users where id = $1`,
      [input.userId],
    );
    if (!user) {
      throw new BadRequestException(`El usuario ${input.userId} no existe`);
    }
    await this.assertWhitelistedAsRider(user.email, input.userId);

    // INSERT ... ON CONFLICT DO UPDATE: el "command tag" que Postgres
    // contesta sigue siendo INSERT (incluso cuando en los hechos pisó una
    // fila existente), así que TypeORM devuelve el array de filas pelado,
    // igual que cualquier otro INSERT ... RETURNING — no es el caso
    // UPDATE/DELETE que hay que desempacar como tupla (ver `update` abajo).
    await this.dataSource.query(
      `insert into riders (user_id, vehicle_type, available)
       values ($1, $2, true)
       on conflict (user_id) do update
         set vehicle_type = excluded.vehicle_type
       returning user_id`,
      [input.userId, input.vehicleType],
    );

    return this.findByIdOrThrow(input.userId);
  }

  async update(userId: string, input: UpdateRiderInput): Promise<RiderDto> {
    const sets: string[] = [];
    const params: unknown[] = [];
    if (input.vehicleType !== undefined) {
      params.push(input.vehicleType);
      sets.push(`vehicle_type = $${params.length}`);
    }
    if (input.available !== undefined) {
      params.push(input.available);
      sets.push(`available = $${params.length}`);
    }
    if (sets.length === 0) {
      return this.findByIdOrThrow(userId);
    }

    params.push(userId);
    // UPDATE ... RETURNING: a diferencia de INSERT, TypeORM devuelve acá
    // la tupla [rows, rowCount] (ver el comentario de `create`) — hay que
    // desempacarla, no destructurar la fila directo del resultado.
    const [rows]: [Array<{ user_id: string }>, number] = await this.dataSource.query(
      `update riders set ${sets.join(', ')} where user_id = $${params.length}
       returning user_id`,
      params,
    );
    if (rows.length === 0) {
      throw new NotFoundException(`Repartidor ${userId} no encontrado`);
    }
    return this.findByIdOrThrow(userId);
  }

  private async findByIdOrThrow(userId: string): Promise<RiderDto> {
    const rows: RiderRow[] = await this.dataSource.query(
      `select ${RIDER_SELECT_SQL} from ${RIDER_FROM_SQL} where r.user_id = $1`,
      [userId],
    );
    if (!rows[0]) {
      throw new NotFoundException(`Repartidor ${userId} no encontrado`);
    }
    return this.toDto(rows[0]);
  }

  /**
   * Única fuente de verdad de "¿este usuario puede ser repartidor?": su
   * email tiene que estar en `staff_allowed_emails`, activo, con rol
   * exactamente `rider` — mismo criterio case-insensitive (`citext`) que el
   * resto de la lista blanca.
   */
  private async assertWhitelistedAsRider(email: string, userId: string): Promise<void> {
    const [whitelisted]: Array<{ role: UserRole }> = await this.dataSource.query(
      `select role from staff_allowed_emails where email = $1 and active = true`,
      [email],
    );
    if (!whitelisted || whitelisted.role !== UserRole.RIDER) {
      throw new BadRequestException(
        `El usuario ${userId} no está habilitado como repartidor en la lista blanca`,
      );
    }
  }

  private toDto(row: RiderRow): RiderDto {
    return {
      userId: row.user_id,
      name: row.name,
      email: row.email,
      vehicleType: row.vehicle_type,
      available: row.available,
    };
  }
}
