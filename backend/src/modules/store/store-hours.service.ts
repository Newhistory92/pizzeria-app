import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DateTime } from 'luxon';
import { DataSource } from 'typeorm';

/** `store_settings` es un singleton (ver entidad): siempre id = 1. */
export const STORE_SETTINGS_ID = 1;

/** Fila cruda de `business_hours` (columnas snake_case, como las devuelve Postgres). */
interface BusinessHoursRow {
  day_of_week: number;
  open_time: string;
  close_time: string;
}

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
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /** Delegación fina a `resolveStatusAt`: ver ese método para la resolución real. */
  async isOpenAt(when: Date): Promise<boolean> {
    return (await this.resolveStatusAt(when)).open;
  }

  /**
   * Resuelve el estado completo de la franja en un instante dado: si está
   * abierto o cerrado, y el borde de la franja (hora de cierre de la franja
   * vigente si está abierto, hora de la próxima apertura si está cerrado).
   * Única resolución de cruce de medianoche/zona horaria de la clase —
   * `isOpenAt` sólo se queda con el campo `open`.
   *
   * Lee `business_hours`/`store_settings` con SQL parametrizado crudo
   * (`dataSource.query`), nunca con repositorios de TypeORM, por la
   * convención del proyecto para lectura de lógica de negocio. `business_hours`
   * tiene a lo sumo 7 filas (`UNIQUE (day_of_week)`), así que se trae la
   * tabla entera en una sola query y se resuelve todo en memoria, incluida
   * la búsqueda de la próxima apertura (sin un `await` por día dentro de un
   * loop).
   */
  async resolveStatusAt(when: Date): Promise<StoreWindowStatus> {
    const [settingsRows, hoursRows]: [
      { timezone: string }[],
      BusinessHoursRow[],
    ] = await Promise.all([
      this.dataSource.query(
        `select timezone from store_settings where id = $1`,
        [STORE_SETTINGS_ID],
      ),
      this.dataSource.query(
        `select day_of_week, open_time, close_time from business_hours`,
      ),
    ]);

    const timezone = settingsRows[0]?.timezone ?? 'UTC';
    const hoursByDay = new Map<
      number,
      { openTime: string; closeTime: string }
    >();
    for (const row of hoursRows) {
      hoursByDay.set(row.day_of_week, {
        openTime: row.open_time,
        closeTime: row.close_time,
      });
    }

    const local = DateTime.fromJSDate(when, { zone: timezone });
    // Convención de Postgres extract(dow): 0 = domingo ... 6 = sábado.
    // Luxon.weekday es ISO: 1 = lunes ... 7 = domingo. `% 7` lleva domingo
    // (7) a 0 y deja el resto igual.
    const todayDow = local.weekday % 7;
    const yesterdayDow = (todayDow + 6) % 7;
    const nowSeconds = local.hour * 3600 + local.minute * 60 + local.second;

    const todayRow = hoursByDay.get(todayDow);
    const yesterdayRow = hoursByDay.get(yesterdayDow);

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
    // semana, ya resuelta en memoria con `hoursByDay`); el primer día con
    // fila cargada gana, sea cual sea su hora de apertura (como es un día
    // futuro, cualquier hora todavía no pasó). Llega hasta 7, no 6: el
    // offset 7 es hoy mismo la semana que viene, la única próxima apertura
    // posible si hoy es el único día cargado y ya cerró.
    if (todayRow && nowSeconds < timeToSeconds(todayRow.openTime)) {
      return { open: false, closesAt: null, opensAt: toHHMM(todayRow.openTime) };
    }
    for (let offset = 1; offset <= 7; offset++) {
      const dow = (todayDow + offset) % 7;
      const row = hoursByDay.get(dow);
      if (row) {
        return { open: false, closesAt: null, opensAt: toHHMM(row.openTime) };
      }
    }

    return { open: false, closesAt: null, opensAt: null };
  }
}
