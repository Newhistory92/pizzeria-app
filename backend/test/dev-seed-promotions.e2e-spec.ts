import 'dotenv/config';
import { dataSource } from '../src/database/data-source';
import {
  runDevSeed,
  DEV_CUSTOMER_EMAIL,
  DevSeedResult,
} from '../src/database/seeds/dev-seed';
import { LoyaltyService } from '../src/modules/promotions/loyalty.service';

/**
 * Task 3 (plan mobile-app-checkout): la semilla de desarrollo deja un cupón
 * vigente, uno vencido y un premio alcanzable para el cliente de prueba
 * (`DEV_CUSTOMER_EMAIL`) — sin esto, Tasks 12/16 no tienen forma de ver un
 * cupón aceptado, uno rechazado ni un premio canjeable desde la app móvil,
 * porque los sellos sólo se escriben al entregar pedidos.
 *
 * Mismo patrón liviano que `discount-evaluator.e2e-spec.ts`: `LoyaltyService`
 * sólo depende de `@InjectDataSource()`, así que no hace falta levantar
 * `AppModule`/Fastify para instanciarlo.
 *
 * Nombre de archivo `.e2e-spec.ts` (no `.spec.ts`, como traía el plan
 * original): `testRegex` en `package.json` sólo descubre
 * `(\.|\/)e2e-spec\.ts$` — un `.spec.ts` no aparece ni bajo `npx jest`
 * apuntado a su ruta exacta, ni bajo `npx jest --runInBand` (la corrida
 * completa de la suite que confirma que esto no rompió nada más).
 *
 * `runDevSeed` siembra TODO (catálogo, zonas, horarios, combo), no sólo lo
 * de este Task — y `zones-public.e2e-spec.ts`/`zones.e2e-spec.ts`/
 * `store-status-hours.e2e-spec.ts` asumen una tabla de zonas/horarios
 * limpia. Por eso este archivo limpia por id (mismo patrón que el describe
 * "Semilla de desarrollo" de `store.e2e-spec.ts`) todo lo que `runDevSeed`
 * devuelve, EXCEPTO lo propio de este Task (cupones, cliente de prueba y
 * sus sellos): esos sí quedan a propósito — no tienen ninguna FK hacia
 * catálogo/zonas que una limpieza ajena pueda romper, y ninguna otra spec
 * de la suite asume una tabla de cupones/premios vacía (`GET /loyalty/me`
 * usa `arrayContaining`, no igualdad exacta).
 */
describe('Cupones, premio y sellos de la semilla de desarrollo (e2e)', () => {
  let loyaltyService: LoyaltyService;

  // Email distintivo de este archivo: sin riesgo de colisión con otras specs
  // que también llaman a `runDevSeed` (ver `store.e2e-spec.ts`).
  const ADMIN_EMAIL = 'dueño-promos@pizzeria.com';

  // Ids reales devueltos por `runDevSeed`, nunca vueltos a buscar por
  // nombre — mismo motivo que `store.e2e-spec.ts` (riesgo de capturar la
  // fila de otra spec que use el mismo nombre literal).
  const seededProductIds = new Set<string>();
  const seededCategoryIds = new Set<string>();
  const seededCrustIds = new Set<string>();
  const seededIngredientIds = new Set<string>();
  const seededZoneIds = new Set<string>();
  const seededBusinessHourIds = new Set<string>();
  const seededComboIds = new Set<string>();
  const seededRewardIds = new Set<string>();

  const recordSeedResult = (result: DevSeedResult): void => {
    result.productIds.forEach((id) => seededProductIds.add(id));
    result.categoryIds.forEach((id) => seededCategoryIds.add(id));
    result.crustIds.forEach((id) => seededCrustIds.add(id));
    result.ingredientIds.forEach((id) => seededIngredientIds.add(id));
    result.zoneIds.forEach((id) => seededZoneIds.add(id));
    result.businessHourIds.forEach((id) => seededBusinessHourIds.add(id));
    result.comboIds.forEach((id) => seededComboIds.add(id));
    result.rewardIds.forEach((id) => seededRewardIds.add(id));
  };

  /** Mismo orden que `cleanUpSeededIds` en `store.e2e-spec.ts`, y por la misma razón (FK `ON DELETE NO ACTION`). */
  const cleanUpSeededIds = async (): Promise<void> => {
    if (seededComboIds.size > 0) {
      await dataSource.query(`delete from combos where id = any($1)`, [
        Array.from(seededComboIds),
      ]);
      seededComboIds.clear();
    }
    if (seededRewardIds.size > 0) {
      await dataSource.query(`delete from loyalty_rewards where id = any($1)`, [
        Array.from(seededRewardIds),
      ]);
      seededRewardIds.clear();
    }
    if (seededProductIds.size > 0) {
      await dataSource.query(`delete from products where id = any($1)`, [
        Array.from(seededProductIds),
      ]);
      seededProductIds.clear();
    }
    if (seededCategoryIds.size > 0) {
      await dataSource.query(`delete from categories where id = any($1)`, [
        Array.from(seededCategoryIds),
      ]);
      seededCategoryIds.clear();
    }
    if (seededCrustIds.size > 0) {
      await dataSource.query(`delete from crusts where id = any($1)`, [
        Array.from(seededCrustIds),
      ]);
      seededCrustIds.clear();
    }
    if (seededIngredientIds.size > 0) {
      await dataSource.query(`delete from ingredients where id = any($1)`, [
        Array.from(seededIngredientIds),
      ]);
      seededIngredientIds.clear();
    }
    if (seededZoneIds.size > 0) {
      await dataSource.query(`delete from delivery_zones where id = any($1)`, [
        Array.from(seededZoneIds),
      ]);
      seededZoneIds.clear();
    }
    if (seededBusinessHourIds.size > 0) {
      await dataSource.query(`delete from business_hours where id = any($1)`, [
        Array.from(seededBusinessHourIds),
      ]);
      seededBusinessHourIds.clear();
    }
    await dataSource.query(
      `delete from staff_allowed_emails where email = $1`,
      [ADMIN_EMAIL],
    );
  };

  const findCoupon = async (
    code: string,
  ): Promise<
    { active: boolean; discount_type: string; valid_to: Date | null } | undefined
  > => {
    const [row] = await dataSource.query(
      `select active, discount_type, valid_to from coupons where code = $1`,
      [code],
    );
    return row;
  };

  beforeAll(async () => {
    await dataSource.initialize();
    loyaltyService = new LoyaltyService(dataSource);
  });

  afterEach(cleanUpSeededIds);
  afterAll(async () => {
    await cleanUpSeededIds();
    await dataSource.destroy();
  });

  it('deja un cupón vigente, uno vencido y un premio alcanzable para el cliente de prueba', async () => {
    const result = await runDevSeed({ adminEmail: ADMIN_EMAIL });
    recordSeedResult(result);

    const vigente = await findCoupon('VERANO20');
    expect(vigente).toMatchObject({ active: true, discount_type: 'percent' });

    const vencido = await findCoupon('VENCIDO10');
    expect(vencido).toMatchObject({ active: true });
    expect(new Date(vencido!.valid_to!).getTime()).toBeLessThan(Date.now());

    const customerRow = await dataSource.query(
      `select email, role from users where id = $1`,
      [result.customerId],
    );
    expect(customerRow[0]).toMatchObject({
      email: DEV_CUSTOMER_EMAIL,
      role: 'customer',
    });

    const balance = await loyaltyService.balanceDto(result.customerId);
    expect(balance.rewards.some((r) => r.affordable)).toBe(true);
  });

  it('es idempotente: correr la semilla dos veces no duplica los sellos del cliente de prueba', async () => {
    const first = await runDevSeed({ adminEmail: ADMIN_EMAIL });
    recordSeedResult(first);
    const balanceAfterFirst = await loyaltyService.balanceFor(first.customerId);

    const second = await runDevSeed({ adminEmail: ADMIN_EMAIL });
    recordSeedResult(second);
    const balanceAfterSecond = await loyaltyService.balanceFor(second.customerId);

    expect(second.customerId).toBe(first.customerId);
    expect(balanceAfterSecond).toBe(balanceAfterFirst);
  });
});
