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
import { FinanceReport, FinanceService } from './finance.service';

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
