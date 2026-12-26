import {
  BadRequestException,
  Controller,
  Get,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Roles } from '../../common/roles.decorator';
import { RolesGuard } from '../../common/roles.guard';
import { UserRole } from '../auth/entities/user.entity';
import { isIsoDate, ReportPeriod } from '../finance/business-day';
import {
  MarketingSummary,
  MarketingSummaryService,
} from './marketing-summary.service';

/** Catálogo cerrado de `period` para `GET summary`, igual que `REPORT_PERIODS` de `finance-admin.controller.ts`. */
const REPORT_PERIODS: readonly ReportPeriod[] = ['daily', 'weekly', 'monthly'];

/**
 * Task 5 del plan de dashboard de marketing: el endpoint HTTP fino sobre
 * `MarketingSummaryService.summary`. ADMIN-ONLY, igual que
 * `FinanceAdminController`: el resumen expone plata resignada por promo y
 * cupón, que no le corresponde al mostrador.
 *
 * Validación a mano, mismo criterio que `FinanceAdminController.report`:
 * `period` obligatorio y de catálogo cerrado (ausente o fuera del catálogo
 * es 400); `date` opcional, pero si vino tiene que ser un `YYYY-MM-DD`
 * válido, nunca cae al default en silencio.
 */
@Controller('admin/marketing')
@UseGuards(RolesGuard)
@Roles(UserRole.ADMIN)
export class MarketingAdminController {
  constructor(private readonly marketingSummaryService: MarketingSummaryService) {}

  @Get('summary')
  async summary(
    @Query('period') period?: string,
    @Query('date') date?: string,
  ): Promise<MarketingSummary> {
    return this.marketingSummaryService.summary(
      this.parsePeriod(period),
      this.parseSummaryDate(date),
    );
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
   * `date` ausente (`undefined`) es válido y significa el día comercial en
   * curso (`null` para el servicio); un string PRESENTE (vacío incluido) que
   * no sea un `YYYY-MM-DD` válido es 400, nunca cae al default en silencio.
   */
  private parseSummaryDate(raw: string | undefined): string | null {
    if (raw === undefined) {
      return null;
    }
    if (!isIsoDate(raw)) {
      throw new BadRequestException(
        'date debe tener el formato YYYY-MM-DD y ser una fecha calendario válida',
      );
    }
    return raw;
  }
}
