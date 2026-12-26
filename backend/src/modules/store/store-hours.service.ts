import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DateTime } from 'luxon';
import { Repository } from 'typeorm';
import { BusinessHours } from './entities/business-hours.entity';
import { StoreSettings } from './entities/store-settings.entity';

/** `store_settings` es un singleton (ver entidad): siempre id = 1. */
export const STORE_SETTINGS_ID = 1;

/** Convierte una columna `time` de Postgres ("HH:MM" o "HH:MM:SS") a segundos desde medianoche. */
function timeToSeconds(time: string): number {
  const [hours, minutes, seconds] = time.split(':').map(Number);
  return hours * 3600 + minutes * 60 + (seconds || 0);
}

/** Trunca una columna `time` de Postgres ("HH:MM" o "HH:MM:SS") a `'HH:MM'`. */
function toHHMM(time: string): string {
  return time.slice(0, 5);
}

/** Resultado de resolver la franja vigente (o la próxima) en un instante dado. */
export interface StoreWindowStatus {
  open: boolean;
  /** `'HH:MM'` local de cierre de la franja vigente; `null` si está cerrado. */
  closesAt: string | null;
  /** `'HH:MM'` local de la próxima apertura; `null` si está abierto, o si no hay ningún horario cargado. */
  opensAt: string | null;
}

/**
 * Resuelve si el local está dentro de su horario de atención en un instante
 * dado, en la zona horaria configurada en `store_settings` (no hardcodeada:
 * se lee de la fila singleton en cada llamada, para no asumir que siempre va
 * a ser `America/Argentina/Buenos_Aires`).
 *
 * Nota sobre ventanas que cruzan medianoche: una fila de `business_hours`
 * con `close_time <= open_time` (ej. `open_time=20:00, close_time=01:00`)
 * significa "abre a las 20:00 de ese día y cierra a la 01:00 del día
 * siguiente". Por eso, para decidir si un instante dado está dentro de
 * horario hay que evaluar DOS filas:
 *  - la del día actual: si es una ventana normal (close > open), aporta el
 *    tramo [open, close) de hoy; si cruza medianoche, aporta el tramo
 *    [open, 24:00) de hoy (el cierre cae en el día siguiente).
 *  - la del día anterior: solo aporta algo si esa fila cruza medianoche,
 *    en cuyo caso aporta el tramo [00:00, close) de hoy (el remanente de la
 *    ventana que abrió ayer). Si no se revisara esta fila, un horario
 *    viernes 20:00–01:00 dejaría el sábado 00:30 marcado como cerrado.
 */
@Injectable()
export class StoreHoursService {
  constructor(
    @InjectRepository(StoreSettings)
    private readonly storeSettingsRepo: Repository<StoreSettings>,
    @InjectRepository(BusinessHours)
    private readonly businessHoursRepo: Repository<BusinessHours>,
  ) {}

  async isOpenAt(when: Date): Promise<boolean> {
    const settings = await this.storeSettingsRepo.findOneBy({
      id: STORE_SETTINGS_ID,
    });
    const timezone = settings?.timezone ?? 'UTC';

    const local = DateTime.fromJSDate(when, { zone: timezone });
    // Convención de Postgres extract(dow): 0 = domingo ... 6 = sábado.
    // Luxon.weekday es ISO: 1 = lunes ... 7 = domingo. `% 7` lleva domingo
    // (7) a 0 y deja el resto igual.
    const todayDow = local.weekday % 7;
    const yesterdayDow = (todayDow + 6) % 7;
    const nowSeconds = local.hour * 3600 + local.minute * 60 + local.second;

    const [todayRow, yesterdayRow] = await Promise.all([
      this.businessHoursRepo.findOneBy({ dayOfWeek: todayDow }),
      this.businessHoursRepo.findOneBy({ dayOfWeek: yesterdayDow }),
    ]);

    if (todayRow) {
      const open = timeToSeconds(todayRow.openTime);
      const close = timeToSeconds(todayRow.closeTime);
      const crossesMidnight = close <= open;
      if (crossesMidnight) {
        if (nowSeconds >= open) {
          return true;
        }
      } else if (nowSeconds >= open && nowSeconds < close) {
        return true;
      }
    }

    if (yesterdayRow) {
      const open = timeToSeconds(yesterdayRow.openTime);
      const close = timeToSeconds(yesterdayRow.closeTime);
      const crossesMidnight = close <= open;
      if (crossesMidnight && nowSeconds < close) {
        return true;
      }
    }

    return false;
  }

  /**
   * Igual que `isOpenAt`, pero además devuelve el borde de la franja: la
   * hora de cierre de la franja vigente si está abierto, o la hora de la
   * próxima apertura si está cerrado. Reusa la misma resolución de
   * medianoche/zona horaria que `isOpenAt` (ver el comentario de la clase);
   * `isOpenAt` queda intacto para no tocar los mocks de `overrideProvider`
   * que ya dependen de su firma (ver `orders-create.e2e-spec.ts`).
   */
  async resolveStatusAt(when: Date): Promise<StoreWindowStatus> {
    const settings = await this.storeSettingsRepo.findOneBy({
      id: STORE_SETTINGS_ID,
    });
    const timezone = settings?.timezone ?? 'UTC';

    const local = DateTime.fromJSDate(when, { zone: timezone });
    const todayDow = local.weekday % 7;
    const yesterdayDow = (todayDow + 6) % 7;
    const nowSeconds = local.hour * 3600 + local.minute * 60 + local.second;

    const [todayRow, yesterdayRow] = await Promise.all([
      this.businessHoursRepo.findOneBy({ dayOfWeek: todayDow }),
      this.businessHoursRepo.findOneBy({ dayOfWeek: yesterdayDow }),
    ]);

    if (todayRow) {
      const open = timeToSeconds(todayRow.openTime);
      const close = timeToSeconds(todayRow.closeTime);
      const crossesMidnight = close <= open;
      if (crossesMidnight) {
        if (nowSeconds >= open) {
          return { open: true, closesAt: toHHMM(todayRow.closeTime), opensAt: null };
        }
      } else if (nowSeconds >= open && nowSeconds < close) {
        return { open: true, closesAt: toHHMM(todayRow.closeTime), opensAt: null };
      }
    }

    if (yesterdayRow) {
      const open = timeToSeconds(yesterdayRow.openTime);
      const close = timeToSeconds(yesterdayRow.closeTime);
      const crossesMidnight = close <= open;
      if (crossesMidnight && nowSeconds < close) {
        return { open: true, closesAt: toHHMM(yesterdayRow.closeTime), opensAt: null };
      }
    }

    // Cerrado: buscar la próxima apertura. Si hoy todavía tiene una
    // apertura pendiente (no cruzó medianoche desde ayer, y la hora de
    // apertura de hoy todavía no llegó), esa es la próxima. Si no, se busca
    // día por día hacia adelante (hasta dar la vuelta completa a la
    // semana); el primer día con fila cargada gana, sea cual sea su hora
    // de apertura (como es un día futuro, cualquier hora todavía no pasó).
    if (todayRow && nowSeconds < timeToSeconds(todayRow.openTime)) {
      return { open: false, closesAt: null, opensAt: toHHMM(todayRow.openTime) };
    }
    for (let offset = 1; offset <= 6; offset++) {
      const dow = (todayDow + offset) % 7;
      const row = await this.businessHoursRepo.findOneBy({ dayOfWeek: dow });
      if (row) {
        return { open: false, closesAt: null, opensAt: toHHMM(row.openTime) };
      }
    }

    return { open: false, closesAt: null, opensAt: null };
  }
}
