import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Roles } from '../../common/roles.decorator';
import { RolesGuard } from '../../common/roles.guard';
import { UserRole } from '../auth/entities/user.entity';
import { isIsoDate, ReportPeriod } from './business-day';
import { EXPENSE_CATEGORIES, ExpenseCategory } from './expense-categories';
import {
  CreateExpenseInput,
  ExpenseDto,
  ExpensesService,
  UpdateExpenseInput,
} from './expenses.service';
import { FinanceReport, FinanceSeries, FinanceService } from './finance.service';

interface ExpenseRequestBody {
  category?: unknown;
  amountCents?: unknown;
  description?: unknown;
  date?: unknown;
}

/** Campos que `PATCH` reconoce — usado tanto para construir el `UpdateExpenseInput` como para rechazar un body que no traiga ninguno. */
const UPDATE_FIELDS = ['category', 'amountCents', 'description', 'date'] as const;

/** Catálogo cerrado de `period` para `GET report` (Task 6), igual que `ReportPeriod` de `business-day.ts`. */
const REPORT_PERIODS: readonly ReportPeriod[] = ['daily', 'weekly', 'monthly'];

/** Tope de días de `GET series` (Task 1 del plan de Finanzas en el dashboard): un rango mayor es 400, nunca una consulta sin límite. */
const MAX_SERIES_DAYS = 92;

/**
 * Task 5 del plan de reportes financieros: ABM de gastos. A diferencia de
 * `InventoryAdminController`/`OrdersAdminController` (`@Roles(UserRole.ADMIN,
 * UserRole.STAFF)`), este controller es ADMIN-ONLY — el único del proyecto
 * que excluye a staff: costos y márgenes quedan fuera de lo que el mostrador
 * puede ver.
 *
 * Validación a mano (sin `class-validator`), mismo estilo que
 * `InventoryAdminController`: un método `parseX` privado por campo, cada uno
 * tira `BadRequestException` con un mensaje claro ante un valor inválido,
 * ANTES de llegar al service.
 */
@Controller('admin/finance')
@UseGuards(RolesGuard)
@Roles(UserRole.ADMIN)
export class FinanceAdminController {
  constructor(
    private readonly expensesService: ExpensesService,
    private readonly financeService: FinanceService,
  ) {}

  /**
   * Reporte financiero por período (Task 6, última del plan). `period` es
   * obligatorio (sin default: un valor ausente o fuera del catálogo cerrado
   * es 400); `date` es opcional — ausente significa el día comercial EN
   * CURSO (`FinanceService.report` lo resuelve con `currentBusinessDate`,
   * Task 4), pero si vino tiene que ser un `YYYY-MM-DD` válido, nunca cae al
   * default en silencio ante un string vacío o mal formado.
   */
  @Get('report')
  async report(
    @Query('period') period?: string,
    @Query('date') date?: string,
  ): Promise<FinanceReport> {
    return this.financeService.report(
      this.parsePeriod(period),
      this.parseReportDate(date),
    );
  }

  /**
   * Task 1 del plan de Finanzas en el dashboard: serie diaria para el
   * gráfico de tendencia (consumida recién en las Tasks 9-11). `from`/`to`
   * son obligatorios (a diferencia de `parseOptionalDate` de `GET expenses`,
   * acá un extremo ausente es 400, no "sin filtrar por ese lado") y se
   * validan con el mismo `isIsoDate` que el resto del controller. El tope de
   * `MAX_SERIES_DAYS` se chequea ACÁ, antes de tocar el service: un rango
   * fuera de catálogo nunca debería disparar la consulta agrupada.
   */
  @Get('series')
  async series(
    @Query('from') from?: string,
    @Query('to') to?: string,
  ): Promise<FinanceSeries> {
    const parsedFrom = this.parseSeriesDate(from, 'from');
    const parsedTo = this.parseSeriesDate(to, 'to');
    if (parsedFrom > parsedTo) {
      throw new BadRequestException('from no puede ser posterior a to');
    }
    if (this.seriesDayCount(parsedFrom, parsedTo) > MAX_SERIES_DAYS) {
      throw new BadRequestException(
        `El rango entre from y to no puede exceder ${MAX_SERIES_DAYS} días`,
      );
    }
    return this.financeService.series(parsedFrom, parsedTo);
  }

  @Post('expenses')
  @HttpCode(201)
  async create(@Body() body: ExpenseRequestBody): Promise<ExpenseDto> {
    const input: CreateExpenseInput = {
      category: this.parseCategory(body.category),
      amountCents: this.parseAmountCents(body.amountCents),
      description: this.parseDescription(body.description),
      date: this.parseDate(body.date),
    };
    return this.expensesService.create(input);
  }

  @Get('expenses')
  async list(
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('category') category?: string,
  ): Promise<ExpenseDto[]> {
    return this.expensesService.list({
      from: this.parseOptionalDate(from, 'from'),
      to: this.parseOptionalDate(to, 'to'),
      category: category ? this.parseCategory(category) : undefined,
    });
  }

  @Patch('expenses/:id')
  async update(
    @Param('id') id: string,
    @Body() body: ExpenseRequestBody,
  ): Promise<ExpenseDto> {
    return this.expensesService.update(id, this.parseUpdateInput(body));
  }

  @Delete('expenses/:id')
  @HttpCode(200)
  async remove(@Param('id') id: string): Promise<{ ok: true }> {
    await this.expensesService.remove(id);
    return { ok: true };
  }

  private parsePeriod(raw: unknown): ReportPeriod {
    if (
      typeof raw !== 'string' ||
      !REPORT_PERIODS.includes(raw as ReportPeriod)
    ) {
      throw new BadRequestException(
        `period debe ser una de: ${REPORT_PERIODS.join(', ')}`,
      );
    }
    return raw as ReportPeriod;
  }

  /**
   * `date` de `GET report`: ausente (`undefined`, el query param ni vino) es
   * válido y significa el día comercial en curso — pero un string PRESENTE
   * (vacío incluido) que no sea un `YYYY-MM-DD` válido es 400, nunca cae al
   * default en silencio.
   */
  private parseReportDate(raw: string | undefined): string | undefined {
    if (raw === undefined) {
      return undefined;
    }
    if (!isIsoDate(raw)) {
      throw new BadRequestException(
        'date debe tener el formato YYYY-MM-DD y ser una fecha calendario válida',
      );
    }
    return raw;
  }

  /** `from`/`to` de `GET series`: a diferencia de `parseOptionalDate`, acá un extremo ausente (o vacío, o mal formado) es 400 — nunca "sin filtrar por ese lado". */
  private parseSeriesDate(raw: string | undefined, field: 'from' | 'to'): string {
    if (typeof raw !== 'string' || !isIsoDate(raw)) {
      throw new BadRequestException(
        `${field} debe tener el formato YYYY-MM-DD y ser una fecha calendario válida`,
      );
    }
    return raw;
  }

  /** Cantidad de días del rango `[from, to]`, inclusive — ambos ya validados como `YYYY-MM-DD` por `parseSeriesDate`, así que `Date.parse` sobre el ISO a medianoche UTC no tiene ambigüedad de huso horario. */
  private seriesDayCount(from: string, to: string): number {
    const msPerDay = 24 * 60 * 60 * 1000;
    const fromMs = Date.parse(`${from}T00:00:00Z`);
    const toMs = Date.parse(`${to}T00:00:00Z`);
    return Math.round((toMs - fromMs) / msPerDay) + 1;
  }

  private parseCategory(raw: unknown): ExpenseCategory {
    if (
      typeof raw !== 'string' ||
      !EXPENSE_CATEGORIES.includes(raw as ExpenseCategory)
    ) {
      throw new BadRequestException(
        `category debe ser una de: ${EXPENSE_CATEGORIES.join(', ')}`,
      );
    }
    return raw as ExpenseCategory;
  }

  /** Entero mayor a cero: un gasto de `0` no es un gasto, y la plata siempre es entera (centavos), nunca float. */
  private parseAmountCents(raw: unknown): number {
    if (typeof raw !== 'number' || !Number.isInteger(raw) || raw <= 0) {
      throw new BadRequestException(
        'amountCents debe ser un entero mayor a cero',
      );
    }
    return raw;
  }

  private parseDescription(raw: unknown): string {
    if (typeof raw !== 'string' || raw.trim().length === 0) {
      throw new BadRequestException('description debe ser un string no vacío');
    }
    return raw;
  }

  /** `date` del gasto: un día calendario puro (`isIsoDate`, Task 4), no una fecha de negocio desplazada por `cutoffHour` — ver el comentario de `isIsoDate`. */
  private parseDate(raw: unknown): string {
    if (typeof raw !== 'string' || !isIsoDate(raw)) {
      throw new BadRequestException(
        'date debe tener el formato YYYY-MM-DD y ser una fecha calendario válida',
      );
    }
    return raw;
  }

  /** Mismos criterios que `parseDate`, pero para `from`/`to` de `GET`: ausente/vacío es válido (sin filtrar por ese extremo). */
  private parseOptionalDate(
    raw: string | undefined,
    field: 'from' | 'to',
  ): string | undefined {
    if (raw === undefined || raw === '') {
      return undefined;
    }
    if (!isIsoDate(raw)) {
      throw new BadRequestException(
        `${field} debe tener el formato YYYY-MM-DD y ser una fecha calendario válida`,
      );
    }
    return raw;
  }

  /**
   * `PATCH` acepta un subconjunto de `UPDATE_FIELDS`, pero no ninguno: un
   * body sin ningún campo conocido (vacío, o sólo con claves que esta API no
   * reconoce) es un 400, no un "no-op" silencioso que devuelva el gasto sin
   * tocar nada.
   */
  private parseUpdateInput(body: ExpenseRequestBody): UpdateExpenseInput {
    const presentFields = UPDATE_FIELDS.filter(
      (field) => body[field] !== undefined,
    );
    if (presentFields.length === 0) {
      throw new BadRequestException(
        `El body debe incluir al menos uno de: ${UPDATE_FIELDS.join(', ')}`,
      );
    }

    const input: UpdateExpenseInput = {};
    if (body.category !== undefined) {
      input.category = this.parseCategory(body.category);
    }
    if (body.amountCents !== undefined) {
      input.amountCents = this.parseAmountCents(body.amountCents);
    }
    if (body.description !== undefined) {
      input.description = this.parseDescription(body.description);
    }
    if (body.date !== undefined) {
      input.date = this.parseDate(body.date);
    }
    return input;
  }
}
