import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { ExpenseCategory } from './expense-categories';

export interface ExpenseDto {
  id: string;
  category: ExpenseCategory;
  amountCents: number;
  description: string;
  date: string;
}

export interface CreateExpenseInput {
  category: ExpenseCategory;
  amountCents: number;
  description: string;
  date: string;
}

export type UpdateExpenseInput = Partial<CreateExpenseInput>;

/** Fila cruda de `expenses` ya proyectada con `date::text` (ver `EXPENSE_COLUMNS`). */
interface ExpenseRow {
  id: string;
  category: ExpenseCategory;
  amount_cents: number;
  description: string;
  date: string;
}

/**
 * `date::text as date` en vez de seleccionar la columna `date` (tipo
 * Postgres `date`) tal cual: sin este cast, el driver `pg` la parsea con
 * `postgres-date`, que para un `YYYY-MM-DD` sin hora construye el `Date` en
 * la HORA LOCAL DEL PROCESO (ver su propio comentario, "Force YYYY-MM-DD
 * dates to be parsed as local time") — en un server con otra zona horaria
 * eso puede correr el día calendario un día para atrás o adelante al
 * serializar a JSON. `expenses.date` es un día calendario puro (no un
 * instante), así que viaja como string desde la base hasta el DTO, sin
 * pasar nunca por un objeto `Date`.
 */
const EXPENSE_COLUMNS = `id, category, amount_cents, description, date::text as date`;

/**
 * ABM de `expenses` (Task 5 del plan de reportes financieros). SQL
 * parametrizado crudo vía `dataSource.query`, sin repositorio — mismo
 * patrón que `InventoryService`, aunque `Expense` esté declarado como
 * `@Entity` (lo usa la migración/TypeORM para el esquema, no para leer o
 * escribir acá).
 *
 * Sin ningún concepto de "período cerrado": editar o borrar un gasto de
 * una fecha ya reportada queda permitido siempre — un admin corrigiendo su
 * propio error de tipeo no es el sistema cambiando números en silencio.
 */
@Injectable()
export class ExpensesService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async create(input: CreateExpenseInput): Promise<ExpenseDto> {
    // INSERT ... RETURNING: TypeORM devuelve el array de filas pelado (a
    // diferencia de UPDATE/DELETE, ver `update`/`remove` más abajo).
    const rows: ExpenseRow[] = await this.dataSource.query(
      `insert into expenses (category, amount_cents, description, date)
       values ($1, $2, $3, $4)
       returning ${EXPENSE_COLUMNS}`,
      [input.category, input.amountCents, input.description, input.date],
    );
    return this.toDto(rows[0]);
  }

  /** `date desc` (más reciente primero); `id` de desempate para un orden estable entre gastos con la misma fecha. */
  async list(filter: {
    from?: string;
    to?: string;
    category?: ExpenseCategory;
  }): Promise<ExpenseDto[]> {
    const conditions: string[] = [];
    const params: unknown[] = [];
    if (filter.from) {
      params.push(filter.from);
      conditions.push(`date >= $${params.length}`);
    }
    if (filter.to) {
      params.push(filter.to);
      conditions.push(`date <= $${params.length}`);
    }
    if (filter.category) {
      params.push(filter.category);
      conditions.push(`category = $${params.length}`);
    }
    const where = conditions.length > 0 ? `where ${conditions.join(' and ')}` : '';

    const rows: ExpenseRow[] = await this.dataSource.query(
      `select ${EXPENSE_COLUMNS}
       from expenses
       ${where}
       order by date desc, id desc`,
      params,
    );
    return rows.map((row) => this.toDto(row));
  }

  /**
   * Acepta un subconjunto de campos (`UpdateExpenseInput` es un `Partial`):
   * el `set` sólo incluye las columnas que vinieron en `input`, nunca
   * pisa con `null`/`undefined` las que no — `FinanceAdminController` ya
   * garantiza que al menos un campo conocido vino antes de llamar acá.
   *
   * `UPDATE ... RETURNING`: a diferencia de un `INSERT`, TypeORM devuelve
   * para éste una tupla `[rows, rowCount]` (el driver distingue por el
   * "command tag" que Postgres contesta, `UPDATE`/`DELETE` vs `INSERT`,
   * ver el comentario de `remove` para el mismo caso) — hay que
   * desempacarla, no destructurar la fila directo del resultado.
   */
  async update(id: string, input: UpdateExpenseInput): Promise<ExpenseDto> {
    const sets: string[] = [];
    const params: unknown[] = [];
    if (input.category !== undefined) {
      params.push(input.category);
      sets.push(`category = $${params.length}`);
    }
    if (input.amountCents !== undefined) {
      params.push(input.amountCents);
      sets.push(`amount_cents = $${params.length}`);
    }
    if (input.description !== undefined) {
      params.push(input.description);
      sets.push(`description = $${params.length}`);
    }
    if (input.date !== undefined) {
      params.push(input.date);
      sets.push(`date = $${params.length}`);
    }

    params.push(id);
    const [rows]: [ExpenseRow[], number] = await this.dataSource.query(
      `update expenses set ${sets.join(', ')} where id = $${params.length}
       returning ${EXPENSE_COLUMNS}`,
      params,
    );
    if (rows.length === 0) {
      throw new NotFoundException(`Gasto ${id} no encontrado`);
    }
    return this.toDto(rows[0]);
  }

  /** Mismo patrón de tupla `[rows, rowCount]` que `update` (ver su comentario): `DELETE ... RETURNING` también cae en esa rama, no en la de `INSERT`. */
  async remove(id: string): Promise<void> {
    const [rows]: [Array<{ id: string }>, number] = await this.dataSource.query(
      `delete from expenses where id = $1 returning id`,
      [id],
    );
    if (rows.length === 0) {
      throw new NotFoundException(`Gasto ${id} no encontrado`);
    }
  }

  private toDto(row: ExpenseRow): ExpenseDto {
    return {
      id: row.id,
      category: row.category,
      amountCents: Number(row.amount_cents),
      description: row.description,
      date: row.date,
    };
  }
}
