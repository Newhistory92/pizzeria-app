import { Controller, Get } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { StoreSettings } from './entities/store-settings.entity';
import { STORE_SETTINGS_ID, StoreHoursService } from './store-hours.service';

export interface StoreStatusResponse {
  open: boolean;
  acceptingOrders: boolean;
  minOrderAmountCents: number;
  /** `'HH:MM'` local de cierre de la franja vigente; `null` si está cerrado. */
  closesAt: string | null;
  /** `'HH:MM'` local de la próxima apertura; `null` si está abierto. */
  opensAt: string | null;
}

/**
 * Estado público del local. Endpoint público (sin JWT): la app necesita
 * saber si puede tomar pedidos antes de que el cliente inicie sesión.
 *
 * `open` refleja el horario (`StoreHoursService.isOpenAt`); `acceptingOrders`
 * es el interruptor manual de pausa en `store_settings`. La app muestra
 * "cerrado" si cualquiera de los dos es falso, pero ambos se exponen por
 * separado para que la UI pueda distinguir "cerrado por horario" de
 * "pausado manualmente".
 */
@Controller('store')
export class StoreController {
  constructor(
    private readonly storeHours: StoreHoursService,
    @InjectRepository(StoreSettings)
    private readonly storeSettingsRepo: Repository<StoreSettings>,
  ) {}

  @Get('status')
  async status(): Promise<StoreStatusResponse> {
    const [windowStatus, settings] = await Promise.all([
      this.storeHours.resolveStatusAt(new Date()),
      this.storeSettingsRepo.findOneBy({ id: STORE_SETTINGS_ID }),
    ]);

    return {
      open: windowStatus.open,
      acceptingOrders: settings?.acceptingOrders ?? false,
      minOrderAmountCents: settings?.minOrderAmountCents ?? 0,
      closesAt: windowStatus.closesAt,
      opensAt: windowStatus.opensAt,
    };
  }
}
