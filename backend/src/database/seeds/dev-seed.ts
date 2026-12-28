import 'dotenv/config';
import { dataSource } from '../data-source';

/**
 * Semilla de datos de desarrollo: deja una pizzería navegable de punta a
 * punta (catálogo, zonas de entrega, horarios y un admin habilitado) para
 * poder probar la app completa después de un `docker compose up -d` +
 * `migration:run` en limpio, sin tener que dar de alta todo a mano.
 *
 * Idempotente por diseño: cada entidad se busca primero por su clave
 * natural (nombre de categoría/producto/tamaño/masa/ingrediente/zona, día de
 * la semana para horarios, email para la lista blanca) y se actualiza en
 * vez de insertarse de nuevo si ya existe. Correr `runDevSeed` N veces deja
 * la base exactamente igual que correrlo una vez — ver `*.e2e-spec.ts` para
 * la prueba de esto.
 *
 * Para agregar un producto nuevo: alcanza con agregar un objeto a `PRODUCTS`
 * más abajo (tamaños, receta y extras inline) — no hace falta tocar las
 * funciones de `upsert*`.
 */

export interface DevSeedOptions {
  /**
   * Email que se habilita en `staff_allowed_emails` con rol `admin`. Nunca
   * hardcodeado: quien invoca `runDevSeed` (el CLI de más abajo, o un test)
   * lo provee explícitamente.
   */
  adminEmail: string;
}

/**
 * Email fijo del cliente de prueba que esta semilla deja con cupones y
 * sellos cargados (Task 3, mobile-app-checkout). A diferencia de
 * `adminEmail`, este SÍ está hardcodeado — a propósito, porque es la misma
 * dirección que después se usa con `npm run dev:token -- <email>` (Task 2)
 * para loguearse como ese cliente desde la app móvil y ver estos mismos
 * datos de fidelidad/cupones durante la prueba manual en el teléfono (Task
 * 16): tiene que ser un valor conocido de antemano, no uno que varíe por
 * quién invoca `runDevSeed`. Dominio `.test` (reservado por la IANA para
 * pruebas): nunca resuelve a un email real alcanzable.
 */
export const DEV_CUSTOMER_EMAIL = 'cliente.demo@pizzeria-app.test';

// --- Definición de datos (única fuente de verdad) -----------------------

interface SizeSeed {
  name: string;
  sortOrder: number;
}

/**
 * "Única" cubre productos sin variantes de tamaño (bebidas, postres).
 *
 * Nombres elegidos a propósito para NO coincidir con 'Chica'/'Grande':
 * `catalog-public.e2e-spec.ts`/`catalog-admin.e2e-spec.ts` insertan filas
 * de `sizes` efímeras con esos nombres literales (sin buscar una existente
 * primero), y `sizes.name` no tiene constraint de unicidad en la base. Si
 * esta semilla usara esos mismos nombres, `upsertSize` podría — bajo `npm
 * test` sin `--runInBand` (workers concurrentes) — encontrar y adoptar la
 * fila de esa OTRA spec en vez de la propia; si esa spec la borra en su
 * `afterEach` mientras la nuestra todavía la está usando (ej. al escribir
 * `crust_prices`), la escritura falla con una violación de FK. "Individual"
 * y "Familiar" son nombres igual de reales para tamaños de pizza (de hecho,
 * más habituales que "Chica"/"Grande" en una pizzería argentina) y no
 * colisionan con ningún fixture de la suite.
 */
const SIZES: SizeSeed[] = [
  { name: 'Individual', sortOrder: 0 },
  { name: 'Mediana', sortOrder: 1 },
  { name: 'Familiar', sortOrder: 2 },
  { name: 'Única', sortOrder: 3 },
];

interface CategorySeed {
  name: string;
  sortOrder: number;
}

const CATEGORIES: CategorySeed[] = [
  { name: 'Pizzas', sortOrder: 0 },
  { name: 'Bebidas', sortOrder: 1 },
  { name: 'Postres', sortOrder: 2 },
];

interface CrustSeed {
  name: string;
}

/**
 * "Sin masa" (Task 3, plan de marketing) es la masa que usan los ítems de
 * combo — y, en general, cualquier línea de pedido — de un producto sin
 * masa real (bebidas, postres): `PricingService` exige una fila en
 * `crust_prices` para TODO `(crustId, sizeId)`, incluso para un producto que
 * conceptualmente no tiene masa, así que sin esta fila ningún combo que
 * incluya una bebida sería cotizable.
 */
const CRUSTS: CrustSeed[] = [
  { name: 'Tradicional' },
  { name: 'Rellena de muzzarella' },
  { name: 'Sin masa' },
];

interface CrustPriceSeed {
  crust: string;
  size: string;
  extraPriceCents: number;
}

/**
 * Las masas reales (`Tradicional`/`Rellena de muzzarella`) solo tienen
 * sentido para los tamaños de pizza. "Sin masa" es la excepción: solo tiene
 * sentido para "Única" (bebidas/postres) — ver el comentario de `CRUSTS`.
 */
const CRUST_PRICES: CrustPriceSeed[] = [
  { crust: 'Tradicional', size: 'Individual', extraPriceCents: 0 },
  { crust: 'Tradicional', size: 'Mediana', extraPriceCents: 0 },
  { crust: 'Tradicional', size: 'Familiar', extraPriceCents: 0 },
  { crust: 'Rellena de muzzarella', size: 'Individual', extraPriceCents: 120000 },
  { crust: 'Rellena de muzzarella', size: 'Mediana', extraPriceCents: 150000 },
  { crust: 'Rellena de muzzarella', size: 'Familiar', extraPriceCents: 180000 },
  { crust: 'Sin masa', size: 'Única', extraPriceCents: 0 },
];

interface IngredientSeed {
  name: string;
  unit: string;
  costPerUnitCents: number;
}

const INGREDIENTS: IngredientSeed[] = [
  { name: 'Salsa de tomate', unit: 'kg', costPerUnitCents: 80000 },
  { name: 'Muzzarella', unit: 'kg', costPerUnitCents: 450000 },
  { name: 'Jamón', unit: 'kg', costPerUnitCents: 520000 },
  { name: 'Morrones', unit: 'kg', costPerUnitCents: 90000 },
  { name: 'Cebolla', unit: 'kg', costPerUnitCents: 60000 },
  { name: 'Aceitunas negras', unit: 'kg', costPerUnitCents: 150000 },
  { name: 'Panceta', unit: 'kg', costPerUnitCents: 480000 },
  { name: 'Orégano', unit: 'kg', costPerUnitCents: 200000 },
];

interface ProductIngredientSeed {
  ingredient: string;
  /** Cantidad en la unidad del ingrediente (ver `INGREDIENTS`). */
  quantity: string;
  /** `true` habilita "sin X" en el pedido. Default `false`. */
  removable?: boolean;
  /** Tamaño puntual que sobrescribe la cantidad; omitido = aplica a todos. */
  size?: string;
}

interface ModifierOptionSeed {
  name: string;
  /** Precio por tamaño, en centavos. Clave = nombre de tamaño en `SIZES`. */
  prices: Record<string, number>;
}

interface ModifierGroupSeed {
  name: string;
  minSelect: number;
  maxSelect: number;
  options: ModifierOptionSeed[];
}

interface ProductSizeSeed {
  size: string;
  basePriceCents: number;
}

interface ProductSeed {
  name: string;
  category: string;
  description: string;
  allowsHalves?: boolean;
  sizes: ProductSizeSeed[];
  ingredients?: ProductIngredientSeed[];
  extras?: ModifierGroupSeed[];
}

/** Grupo de extras reutilizado por todas las pizzas. */
const PIZZA_EXTRAS: ModifierGroupSeed[] = [
  {
    name: 'Extras',
    minSelect: 0,
    maxSelect: 5,
    options: [
      {
        name: 'Muzzarella extra',
        prices: { Individual: 80000, Mediana: 100000, Familiar: 130000 },
      },
      {
        name: 'Panceta extra',
        prices: { Individual: 100000, Mediana: 130000, Familiar: 160000 },
      },
      {
        name: 'Aceitunas extra',
        prices: { Individual: 60000, Mediana: 80000, Familiar: 100000 },
      },
    ],
  },
];

const PRODUCTS: ProductSeed[] = [
  {
    name: 'Muzzarella',
    category: 'Pizzas',
    description: 'Salsa de tomate y muzzarella.',
    allowsHalves: true,
    sizes: [
      { size: 'Individual', basePriceCents: 450000 },
      { size: 'Mediana', basePriceCents: 600000 },
      { size: 'Familiar', basePriceCents: 800000 },
    ],
    ingredients: [
      { ingredient: 'Salsa de tomate', quantity: '0.200' },
      { ingredient: 'Muzzarella', quantity: '0.300', removable: true },
      { ingredient: 'Orégano', quantity: '0.010' },
    ],
    extras: PIZZA_EXTRAS,
  },
  {
    // Nombre completo ("clásica"), no el genérico 'Napolitana' a secas: ver
    // el comentario de `SIZES` más arriba — mismo motivo, pero acá aplica a
    // `catalog-public.e2e-spec.ts`, que inserta su propio producto efímero
    // llamado exactamente 'Napolitana'. Es un nombre igual de real: muchas
    // pizzerías argentinas listan la variante clásica así en el menú.
    name: 'Napolitana clásica',
    category: 'Pizzas',
    description: 'Muzzarella, tomate en rodajas, ajo y orégano.',
    allowsHalves: true,
    sizes: [
      { size: 'Individual', basePriceCents: 480000 },
      { size: 'Mediana', basePriceCents: 650000 },
      { size: 'Familiar', basePriceCents: 850000 },
    ],
    ingredients: [
      { ingredient: 'Salsa de tomate', quantity: '0.200' },
      { ingredient: 'Muzzarella', quantity: '0.300', removable: true },
      { ingredient: 'Orégano', quantity: '0.015' },
    ],
    extras: PIZZA_EXTRAS,
  },
  {
    name: 'Jamón y Morrones',
    category: 'Pizzas',
    description: 'Muzzarella, jamón y morrones asados.',
    allowsHalves: true,
    sizes: [
      { size: 'Individual', basePriceCents: 500000 },
      { size: 'Mediana', basePriceCents: 680000 },
      { size: 'Familiar', basePriceCents: 880000 },
    ],
    ingredients: [
      { ingredient: 'Salsa de tomate', quantity: '0.200' },
      { ingredient: 'Muzzarella', quantity: '0.300', removable: true },
      { ingredient: 'Jamón', quantity: '0.120' },
      { ingredient: 'Morrones', quantity: '0.080', removable: true },
    ],
    extras: PIZZA_EXTRAS,
  },
  {
    // Idem Napolitana clásica: `catalog-admin.e2e-spec.ts` crea su propio
    // producto llamado exactamente 'Fugazzeta' vía POST /admin/products.
    name: 'Fugazzeta clásica',
    category: 'Pizzas',
    description: 'Doble muzzarella y cebolla.',
    allowsHalves: true,
    sizes: [
      { size: 'Individual', basePriceCents: 470000 },
      { size: 'Mediana', basePriceCents: 630000 },
      { size: 'Familiar', basePriceCents: 820000 },
    ],
    ingredients: [
      { ingredient: 'Muzzarella', quantity: '0.400' },
      { ingredient: 'Cebolla', quantity: '0.150', removable: true },
    ],
    extras: PIZZA_EXTRAS,
  },
  {
    name: 'Coca-Cola 500ml',
    category: 'Bebidas',
    description: 'Botella de 500ml.',
    sizes: [{ size: 'Única', basePriceCents: 150000 }],
  },
  {
    name: 'Agua mineral 500ml',
    category: 'Bebidas',
    description: 'Botella de agua sin gas, 500ml.',
    sizes: [{ size: 'Única', basePriceCents: 100000 }],
  },
  {
    name: 'Flan casero',
    category: 'Postres',
    description: 'Flan casero con dulce de leche.',
    sizes: [{ size: 'Única', basePriceCents: 300000 }],
  },
];

interface ComboItemSeed {
  product: string;
  size: string;
  /** Omitido = "Sin masa" (bebidas/postres); una pizza siempre lo especifica. */
  crust?: string;
  quantity: number;
}

interface ComboSeed {
  name: string;
  priceCents: number;
  items: ComboItemSeed[];
}

/**
 * Un solo combo de ejemplo (Task 3): una Familiar Muzzarella + dos
 * Coca-Colas, a un precio fijo menor que la suma de lista (800000 + 2 ×
 * 150000 = 1100000) — igual que cualquier combo real.
 */
const COMBOS: ComboSeed[] = [
  {
    name: 'Combo Familiar Muzzarella + 2 Coca-Cola',
    priceCents: 980000,
    items: [
      {
        product: 'Muzzarella',
        size: 'Familiar',
        crust: 'Tradicional',
        quantity: 1,
      },
      { product: 'Coca-Cola 500ml', size: 'Única', quantity: 2 },
    ],
  },
];

interface ZoneSeed {
  name: string;
  /** WKT, mismo formato/convención (`lng lat`, anillo cerrado) que Task 11. */
  polygon: string;
  deliveryFeeCents: number;
  etaMinMinutes: number;
  etaMaxMinutes: number;
}

/**
 * Dos zonas reales de Gran San Juan (capital ~ -31.54,-68.54): "Capital -
 * Centro" cubre el microcentro y "Rivadavia" el departamento vecino al
 * oeste. Los rangos de longitud no se superponen (Centro: -68.548 a
 * -68.522; Rivadavia: -68.570 a -68.550), así que ambos polígonos son
 * disjuntos. El punto de prueba del brief (-31.537,-68.536) cae dentro de
 * "Capital - Centro".
 *
 * El polígono y la tarifa de "Capital - Centro" se eligieron a propósito
 * para NO coincidir con los fixtures de `zones.e2e-spec.ts`/
 * `zones-admin.e2e-spec.ts` (Task 11), que usan el mismo punto de prueba:
 * esos tests crean su propia zona ahí mismo con tarifas de 50000 a 120000 y
 * esperan que `/zones/resolve` (que siempre devuelve la zona MÁS BARATA
 * entre las que cubren el punto) resuelva a SU zona. Una tarifa más barata
 * acá competiría con esos tests si la semilla de desarrollo llega a
 * correr en paralelo con ellos (worker concurrente de Jest, o datos de
 * una corrida manual de `seed:dev` que quedaron en la base). Por eso esta
 * tarifa es más cara que cualquiera de las que usan esos tests.
 */
const ZONES: ZoneSeed[] = [
  {
    name: 'Capital - Centro',
    polygon:
      'POLYGON((-68.548 -31.548, -68.548 -31.522, -68.522 -31.522, -68.522 -31.548, -68.548 -31.548))',
    deliveryFeeCents: 160000,
    etaMinMinutes: 20,
    etaMaxMinutes: 35,
  },
  {
    name: 'Rivadavia',
    polygon:
      'POLYGON((-68.570 -31.550, -68.570 -31.530, -68.550 -31.530, -68.550 -31.550, -68.570 -31.550))',
    deliveryFeeCents: 190000,
    etaMinMinutes: 30,
    etaMaxMinutes: 50,
  },
];

interface BusinessHoursSeed {
  dayOfWeek: number;
  openTime: string;
  closeTime: string;
}

/** 0 = domingo ... 6 = sábado, misma convención que la entidad. */
const BUSINESS_HOURS: BusinessHoursSeed[] = [
  { dayOfWeek: 0, openTime: '12:00:00', closeTime: '22:00:00' },
  { dayOfWeek: 1, openTime: '11:00:00', closeTime: '23:00:00' },
  { dayOfWeek: 2, openTime: '11:00:00', closeTime: '23:00:00' },
  { dayOfWeek: 3, openTime: '11:00:00', closeTime: '23:00:00' },
  { dayOfWeek: 4, openTime: '11:00:00', closeTime: '23:00:00' },
  { dayOfWeek: 5, openTime: '11:00:00', closeTime: '23:30:00' },
  { dayOfWeek: 6, openTime: '11:00:00', closeTime: '23:30:00' },
];

interface CouponSeed {
  code: string;
  discountPercent: number;
  active: boolean;
  /** Omitido = sin vencimiento (vigente); fecha fija en el pasado = vencido. */
  validTo?: Date;
}

/**
 * Task 3 (mobile-app-checkout): un cupón vigente y uno vencido, para que la
 * app móvil (Task 16) pueda mostrar los dos caminos reales de
 * `DiscountEvaluatorService` al aplicar un código — aceptado, y rechazado
 * con motivo `'expired'` — sin tener que fabricar un cupón a mano durante la
 * prueba. Ambos de tipo `percent`: ningún consumidor de esta semilla
 * necesita cubrir también `fixed`/`free_delivery`.
 */
const COUPONS: CouponSeed[] = [
  { code: 'VERANO20', discountPercent: 20, active: true },
  {
    code: 'VENCIDO10',
    discountPercent: 10,
    active: true,
    // Fecha fija en el pasado, no relativa a `new Date()`: vencido hoy y
    // va a seguir estándolo sin que la semilla tenga que recalcular nada.
    validTo: new Date('2020-01-01T00:00:00Z'),
  },
];

interface LoyaltyRewardSeed {
  name: string;
  stampsRequired: number;
  description: string;
  /** Nombres de catálogo (ver `PRODUCTS`/`SIZES`/`CRUSTS`), no ids. */
  product: string;
  size: string;
  crust: string;
}

/**
 * Premio canjeable del programa de sellos (Task 3). Apunta a un producto,
 * tamaño y masa reales del catálogo que esta misma semilla crea más arriba
 * en `runDevSeed` — "Flan casero"/"Única"/"Sin masa" se usan por ser los que
 * ya existen (evita dar de alta un producto nuevo sólo para este premio),
 * no porque el premio tenga que ser literalmente un postre en porciones.
 */
const LOYALTY_REWARD: LoyaltyRewardSeed = {
  name: 'Porción de postre',
  stampsRequired: 10,
  description: 'Un postre gratis al juntar 10 sellos.',
  product: 'Flan casero',
  size: 'Única',
  crust: 'Sin masa',
};

/**
 * Sellos que esta semilla le deja al cliente de prueba (Task 3): por encima
 * de `LOYALTY_REWARD.stampsRequired` para que ese premio salga `affordable:
 * true` en `LoyaltyService.balanceDto` apenas se corre la semilla, sin
 * depender de pedidos entregados.
 */
const DEV_CUSTOMER_STAMPS = 12;

/** Nombres sembrados, exportados para que los tests puedan limpiar por clave natural. */
export const DEV_SEED_NAMES = {
  categories: CATEGORIES.map((c) => c.name),
  products: PRODUCTS.map((p) => p.name),
  sizes: SIZES.map((s) => s.name),
  crusts: CRUSTS.map((c) => c.name),
  ingredients: INGREDIENTS.map((i) => i.name),
  zones: ZONES.map((z) => z.name),
  combos: COMBOS.map((c) => c.name),
  coupons: COUPONS.map((c) => c.code),
  loyaltyRewards: [LOYALTY_REWARD.name],
};

// --- Upserts por clave natural --------------------------------------------

async function upsertCategory(name: string, sortOrder: number): Promise<string> {
  const [existing] = await dataSource.query(
    `select id from categories where name = $1`,
    [name],
  );
  if (existing) {
    await dataSource.query(
      `update categories set sort_order = $2, active = true where id = $1`,
      [existing.id, sortOrder],
    );
    return existing.id;
  }
  const [row] = await dataSource.query(
    `insert into categories (name, sort_order, active) values ($1, $2, true)
     returning id`,
    [name, sortOrder],
  );
  return row.id;
}

async function upsertSize(name: string, sortOrder: number): Promise<string> {
  const [existing] = await dataSource.query(
    `select id from sizes where name = $1`,
    [name],
  );
  if (existing) {
    await dataSource.query(`update sizes set sort_order = $2 where id = $1`, [
      existing.id,
      sortOrder,
    ]);
    return existing.id;
  }
  const [row] = await dataSource.query(
    `insert into sizes (name, sort_order) values ($1, $2) returning id`,
    [name, sortOrder],
  );
  return row.id;
}

async function upsertCrust(name: string): Promise<string> {
  const [existing] = await dataSource.query(
    `select id from crusts where name = $1`,
    [name],
  );
  if (existing) {
    return existing.id;
  }
  const [row] = await dataSource.query(
    `insert into crusts (name) values ($1) returning id`,
    [name],
  );
  return row.id;
}

/** `crust_prices` tiene `UNIQUE (crust_id, size_id)` con ambas columnas NOT NULL: `ON CONFLICT` es seguro acá. */
async function upsertCrustPrice(
  crustId: string,
  sizeId: string,
  extraPriceCents: number,
): Promise<void> {
  await dataSource.query(
    `insert into crust_prices (crust_id, size_id, extra_price_cents)
     values ($1, $2, $3)
     on conflict (crust_id, size_id) do update
       set extra_price_cents = excluded.extra_price_cents`,
    [crustId, sizeId, extraPriceCents],
  );
}

async function upsertIngredient(ingredient: IngredientSeed): Promise<string> {
  const [existing] = await dataSource.query(
    `select id from ingredients where name = $1`,
    [ingredient.name],
  );
  if (existing) {
    await dataSource.query(
      `update ingredients set unit = $2, cost_per_unit_cents = $3 where id = $1`,
      [existing.id, ingredient.unit, ingredient.costPerUnitCents],
    );
    return existing.id;
  }
  const [row] = await dataSource.query(
    `insert into ingredients (name, unit, cost_per_unit_cents)
     values ($1, $2, $3) returning id`,
    [ingredient.name, ingredient.unit, ingredient.costPerUnitCents],
  );
  return row.id;
}

async function upsertProduct(
  product: ProductSeed,
  categoryId: string,
): Promise<string> {
  const [existing] = await dataSource.query(
    `select id from products where name = $1`,
    [product.name],
  );
  if (existing) {
    // `deleted_at = null`: si una corrida previa de la app borró lógicamente
    // este producto, la semilla lo deja disponible de nuevo (es un dataset
    // de desarrollo, no hay pedidos históricos reales que proteger).
    await dataSource.query(
      `update products
       set category_id = $2, description = $3, allows_halves = $4,
           active = true, deleted_at = null
       where id = $1`,
      [existing.id, categoryId, product.description, product.allowsHalves ?? false],
    );
    return existing.id;
  }
  const [row] = await dataSource.query(
    `insert into products (category_id, name, description, allows_halves, active)
     values ($1, $2, $3, $4, true)
     returning id`,
    [categoryId, product.name, product.description, product.allowsHalves ?? false],
  );
  return row.id;
}

/** `product_sizes` tiene `UNIQUE (product_id, size_id)` con ambas NOT NULL: `ON CONFLICT` es seguro acá. */
async function upsertProductSize(
  productId: string,
  sizeId: string,
  basePriceCents: number,
): Promise<void> {
  await dataSource.query(
    `insert into product_sizes (product_id, size_id, base_price_cents, active)
     values ($1, $2, $3, true)
     on conflict (product_id, size_id) do update
       set base_price_cents = excluded.base_price_cents, active = true`,
    [productId, sizeId, basePriceCents],
  );
}

/**
 * `product_ingredients` tiene `UNIQUE (product_id, size_id, ingredient_id)`,
 * pero `size_id` es nullable y Postgres trata cada NULL como distinto a
 * cualquier otro NULL para efectos de unicidad — un `ON CONFLICT` sobre esa
 * constraint nunca matchea cuando `size_id` es NULL (el caso común en esta
 * semilla: "aplica a todos los tamaños") y cada corrida insertaría una fila
 * duplicada. Por eso acá se busca a mano con `size_id is null` cuando
 * corresponde, en vez de confiar en `ON CONFLICT`.
 */
async function upsertProductIngredient(
  productId: string,
  sizeId: string | null,
  ingredientId: string,
  quantity: string,
  removable: boolean,
): Promise<void> {
  const existing = await dataSource.query(
    `select id from product_ingredients
     where product_id = $1 and ingredient_id = $2
       and (($3::uuid is null and size_id is null) or size_id = $3)`,
    [productId, ingredientId, sizeId],
  );
  if (existing.length > 0) {
    await dataSource.query(
      `update product_ingredients set quantity = $2, removable = $3 where id = $1`,
      [existing[0].id, quantity, removable],
    );
    return;
  }
  await dataSource.query(
    `insert into product_ingredients (product_id, size_id, ingredient_id, quantity, removable)
     values ($1, $2, $3, $4, $5)`,
    [productId, sizeId, ingredientId, quantity, removable],
  );
}

/** Sin constraint de unicidad en la base: se busca a mano por (producto, nombre). */
async function upsertModifierGroup(
  productId: string,
  group: ModifierGroupSeed,
): Promise<string> {
  const [existing] = await dataSource.query(
    `select id from modifier_groups where product_id = $1 and name = $2`,
    [productId, group.name],
  );
  if (existing) {
    await dataSource.query(
      `update modifier_groups set min_select = $2, max_select = $3 where id = $1`,
      [existing.id, group.minSelect, group.maxSelect],
    );
    return existing.id;
  }
  const [row] = await dataSource.query(
    `insert into modifier_groups (product_id, name, min_select, max_select)
     values ($1, $2, $3, $4) returning id`,
    [productId, group.name, group.minSelect, group.maxSelect],
  );
  return row.id;
}

/** Sin constraint de unicidad en la base: se busca a mano por (grupo, nombre). */
async function upsertModifierOption(
  groupId: string,
  name: string,
): Promise<string> {
  const [existing] = await dataSource.query(
    `select id from modifier_options where modifier_group_id = $1 and name = $2`,
    [groupId, name],
  );
  if (existing) {
    return existing.id;
  }
  const [row] = await dataSource.query(
    `insert into modifier_options (modifier_group_id, name) values ($1, $2)
     returning id`,
    [groupId, name],
  );
  return row.id;
}

/** `modifier_option_prices` tiene `UNIQUE (modifier_option_id, size_id)` con ambas NOT NULL: `ON CONFLICT` es seguro acá. */
async function upsertModifierOptionPrice(
  modifierOptionId: string,
  sizeId: string,
  priceCents: number,
): Promise<void> {
  await dataSource.query(
    `insert into modifier_option_prices (modifier_option_id, size_id, price_cents)
     values ($1, $2, $3)
     on conflict (modifier_option_id, size_id) do update
       set price_cents = excluded.price_cents`,
    [modifierOptionId, sizeId, priceCents],
  );
}

/**
 * Combo + sus ítems, por nombre del combo. A diferencia de los `upsert*` de
 * arriba (que actualizan columna por columna), acá se reemplazan los ítems
 * enteros en cada corrida — mismo enfoque que `CatalogAdminController.updateCombo`
 * (Task 3): más simple que diffear, y correcto porque `COMBOS` es la única
 * fuente de verdad de este combo (no hay ABM de por medio tocándolo).
 */
async function upsertCombo(
  combo: ComboSeed,
  productIdByName: Map<string, string>,
  sizeIdByName: Map<string, string>,
  crustIdByName: Map<string, string>,
): Promise<string> {
  const [existing] = await dataSource.query(
    `select id from combos where name = $1`,
    [combo.name],
  );
  let comboId: string;
  if (existing) {
    comboId = existing.id;
    await dataSource.query(
      `update combos set price_cents = $2, active = true where id = $1`,
      [comboId, combo.priceCents],
    );
    await dataSource.query(`delete from combo_items where combo_id = $1`, [
      comboId,
    ]);
  } else {
    const [row] = await dataSource.query(
      `insert into combos (name, price_cents, active) values ($1, $2, true)
       returning id`,
      [combo.name, combo.priceCents],
    );
    comboId = row.id;
  }

  for (const item of combo.items) {
    const productId = productIdByName.get(item.product);
    const sizeId = sizeIdByName.get(item.size);
    const crustId = crustIdByName.get(item.crust ?? 'Sin masa');
    if (!productId || !sizeId || !crustId) {
      throw new Error(
        `Combo "${combo.name}": producto/tamaño/masa desconocido en ítem ${JSON.stringify(item)}`,
      );
    }
    await dataSource.query(
      `insert into combo_items (combo_id, product_id, size_id, crust_id, quantity)
       values ($1, $2, $3, $4, $5)`,
      [comboId, productId, sizeId, crustId, item.quantity],
    );
  }

  return comboId;
}

/**
 * Misma validación que `ZonesAdminController.assertValidPolygon` (Task 11):
 * `ST_GeomFromText` rechaza un anillo que no cierra con un error de
 * Postgres, y `ST_IsValid` cubre el resto (ej. autointersecciones) sobre
 * geometría que sí parseó. La semilla inserta directo en `delivery_zones`
 * (no hay sesión admin disponible en este contexto), así que replica acá la
 * misma validación en vez de confiar en que el WKT hardcodeado esté bien.
 */
async function assertValidPolygon(polygon: string): Promise<void> {
  let rows: Array<{ is_valid: boolean }>;
  try {
    rows = await dataSource.query(
      `select ST_IsValid(ST_SetSRID(ST_GeomFromText($1), 4326)) as is_valid`,
      [polygon],
    );
  } catch {
    throw new Error(
      `Polígono de zona inválido (WKT malformado o anillo que no cierra): ${polygon}`,
    );
  }
  if (!rows[0]?.is_valid) {
    throw new Error(
      `Polígono de zona inválido (ej. se autointersecta): ${polygon}`,
    );
  }
}

async function upsertZone(zone: ZoneSeed): Promise<string> {
  await assertValidPolygon(zone.polygon);

  const [existing] = await dataSource.query(
    `select id from delivery_zones where name = $1`,
    [zone.name],
  );
  if (existing) {
    await dataSource.query(
      `update delivery_zones
       set polygon = ST_SetSRID(ST_GeomFromText($2), 4326),
           delivery_fee_cents = $3, eta_min_minutes = $4, eta_max_minutes = $5,
           active = true
       where id = $1`,
      [
        existing.id,
        zone.polygon,
        zone.deliveryFeeCents,
        zone.etaMinMinutes,
        zone.etaMaxMinutes,
      ],
    );
    return existing.id;
  }
  const [row] = await dataSource.query(
    `insert into delivery_zones
       (name, polygon, delivery_fee_cents, eta_min_minutes, eta_max_minutes, active)
     values
       ($1, ST_SetSRID(ST_GeomFromText($2), 4326), $3, $4, $5, true)
     returning id`,
    [
      zone.name,
      zone.polygon,
      zone.deliveryFeeCents,
      zone.etaMinMinutes,
      zone.etaMaxMinutes,
    ],
  );
  return row.id;
}

/** `business_hours` tiene `UNIQUE (day_of_week)`: `ON CONFLICT` es seguro acá. */
async function upsertBusinessHours(hours: BusinessHoursSeed): Promise<string> {
  const [row] = await dataSource.query(
    `insert into business_hours (day_of_week, open_time, close_time)
     values ($1, $2, $3)
     on conflict (day_of_week) do update
       set open_time = excluded.open_time, close_time = excluded.close_time
     returning id`,
    [hours.dayOfWeek, hours.openTime, hours.closeTime],
  );
  return row.id;
}

/** `staff_allowed_emails` tiene `UNIQUE (email)` (citext): `ON CONFLICT` es seguro acá. */
async function upsertAdminWhitelist(email: string): Promise<void> {
  await dataSource.query(
    `insert into staff_allowed_emails (email, role, active, invited_by)
     values ($1, 'admin', true, 'seed:dev')
     on conflict (email) do update
       set role = 'admin', active = true`,
    [email],
  );
}

/** `coupons` tiene `UQ_coupons_code` (constraint explícita sobre `code`): `ON CONFLICT` es seguro acá. */
async function upsertCoupon(coupon: CouponSeed): Promise<void> {
  await dataSource.query(
    `insert into coupons (code, discount_type, discount_percent, valid_to, active)
     values ($1, 'percent', $2, $3, $4)
     on conflict (code) do update
       set discount_percent = excluded.discount_percent,
           valid_to = excluded.valid_to,
           active = excluded.active`,
    [coupon.code, coupon.discountPercent, coupon.validTo ?? null, coupon.active],
  );
}

/** Sin constraint de unicidad en la base: se busca a mano por nombre, igual que `upsertCategory`. */
async function upsertLoyaltyReward(
  reward: LoyaltyRewardSeed,
  productId: string,
  sizeId: string,
  crustId: string,
): Promise<string> {
  const [existing] = await dataSource.query(
    `select id from loyalty_rewards where name = $1`,
    [reward.name],
  );
  if (existing) {
    await dataSource.query(
      `update loyalty_rewards
       set stamps_required = $2, description = $3,
           product_id = $4, size_id = $5, crust_id = $6, active = true
       where id = $1`,
      [existing.id, reward.stampsRequired, reward.description, productId, sizeId, crustId],
    );
    return existing.id;
  }
  const [row] = await dataSource.query(
    `insert into loyalty_rewards
       (name, stamps_required, description, product_id, size_id, crust_id, active)
     values ($1, $2, $3, $4, $5, $6, true)
     returning id`,
    [reward.name, reward.stampsRequired, reward.description, productId, sizeId, crustId],
  );
  return row.id;
}

/**
 * Cliente de prueba (Task 3, Corrección 3 del plan): no hay ningún usuario
 * de prueba todavía en la semilla, y Tasks 2/16 (`npm run dev:token`, la
 * prueba en la app móvil) necesitan uno real al que atarle cupones y
 * sellos. `google_id` es `NOT NULL UNIQUE` en la entidad real; acá no hace
 * falta pasar por `AuthService` (no hay login de por medio), así que alcanza
 * con un valor determinístico sintético — mismo espíritu que el
 * `sub: 'dev-token:<email>'` que arma `AuthService.issueDevToken` (Task 2)
 * para su propia identidad de Google sintética.
 */
async function upsertDevCustomer(email: string): Promise<string> {
  const [existing] = await dataSource.query(
    `select id from users where email = $1`,
    [email],
  );
  if (existing) {
    // Ya existe con rol `customer`: nada que sincronizar (Corrección 3).
    return existing.id;
  }
  const [row] = await dataSource.query(
    `insert into users (role, email, google_id, name)
     values ('customer', $1, $2, $3)
     returning id`,
    [email, 'seed:dev-customer', 'Cliente de prueba'],
  );
  return row.id;
}

/**
 * `loyalty_stamp_events` es un ledger sin ninguna clave natural ni `UNIQUE`
 * que sirva de `ON CONFLICT`, a diferencia del resto de los upserts de este
 * archivo: insertar sin chequear antes duplicaría el ajuste en cada corrida
 * de `runDevSeed`, rompiendo la garantía de idempotencia que promete el
 * comentario de cabecera. `order_id is null` es el marcador de "ajuste
 * manual" que ya documenta la entidad `LoyaltyStampEvent` — un solo ajuste
 * por usuario alcanza para dejar siempre el mismo saldo, sin importar
 * cuántas veces se corra la semilla.
 */
async function ensureDevCustomerStamps(
  userId: string,
  stamps: number,
): Promise<void> {
  const [existing] = await dataSource.query(
    `select id from loyalty_stamp_events where user_id = $1 and order_id is null`,
    [userId],
  );
  if (existing) {
    return;
  }
  await dataSource.query(
    `insert into loyalty_stamp_events (user_id, delta, order_id)
     values ($1, $2, null)`,
    [userId, stamps],
  );
}

// --- Orquestación ----------------------------------------------------------

/**
 * Ids reales que una corrida de `runDevSeed` creó/actualizó, agrupados por
 * entidad. Pensado para que quien llama a `runDevSeed` (en particular los
 * tests) pueda limpiar después *por id* sin tener que volver a buscar por
 * nombre — buscar de nuevo por nombre desde afuera reabriría el mismo tipo
 * de riesgo de colisión con fixtures de otras specs que los nombres de
 * `SIZES`/`PRODUCTS` ya evitan en los datos (ver sus comentarios), y que
 * devolver los ids reales directamente evita del todo para quien consume
 * esta función.
 */
export interface DevSeedResult {
  productIds: string[];
  categoryIds: string[];
  sizeIds: string[];
  crustIds: string[];
  ingredientIds: string[];
  zoneIds: string[];
  businessHourIds: string[];
  comboIds: string[];
  /**
   * Ids de `loyalty_rewards` (Task 3). Igual que `comboIds`: referencian
   * producto/tamaño/masa por FK `ON DELETE NO ACTION`, así que quien borre
   * esos ids por su cuenta tiene que borrar estos primero.
   */
  rewardIds: string[];
  /** Id real del cliente de prueba (`DEV_CUSTOMER_EMAIL`, Task 3). */
  customerId: string;
}

/**
 * Corre la semilla completa. Pensada para llamarse tantas veces como se
 * quiera (ver tests de idempotencia): cada paso busca primero por clave
 * natural y actualiza en vez de duplicar. Devuelve los ids reales de todo
 * lo que tocó (ver `DevSeedResult`).
 */
export async function runDevSeed(
  options: DevSeedOptions,
): Promise<DevSeedResult> {
  if (!options.adminEmail || options.adminEmail.trim().length === 0) {
    throw new Error('runDevSeed requiere adminEmail');
  }

  const sizeIdByName = new Map<string, string>();
  for (const size of SIZES) {
    sizeIdByName.set(size.name, await upsertSize(size.name, size.sortOrder));
  }

  const crustIdByName = new Map<string, string>();
  for (const crust of CRUSTS) {
    crustIdByName.set(crust.name, await upsertCrust(crust.name));
  }

  for (const crustPrice of CRUST_PRICES) {
    const crustId = crustIdByName.get(crustPrice.crust);
    const sizeId = sizeIdByName.get(crustPrice.size);
    if (!crustId || !sizeId) {
      throw new Error(
        `Masa o tamaño desconocido en CRUST_PRICES: ${JSON.stringify(crustPrice)}`,
      );
    }
    await upsertCrustPrice(crustId, sizeId, crustPrice.extraPriceCents);
  }

  const ingredientIdByName = new Map<string, string>();
  for (const ingredient of INGREDIENTS) {
    ingredientIdByName.set(ingredient.name, await upsertIngredient(ingredient));
  }

  const categoryIdByName = new Map<string, string>();
  for (const category of CATEGORIES) {
    categoryIdByName.set(
      category.name,
      await upsertCategory(category.name, category.sortOrder),
    );
  }

  const productIds: string[] = [];
  const productIdByName = new Map<string, string>();
  for (const product of PRODUCTS) {
    const categoryId = categoryIdByName.get(product.category);
    if (!categoryId) {
      throw new Error(
        `Categoría desconocida "${product.category}" para el producto "${product.name}"`,
      );
    }
    const productId = await upsertProduct(product, categoryId);
    productIds.push(productId);
    productIdByName.set(product.name, productId);

    for (const sizeSpec of product.sizes) {
      const sizeId = sizeIdByName.get(sizeSpec.size);
      if (!sizeId) {
        throw new Error(
          `Tamaño desconocido "${sizeSpec.size}" en el producto "${product.name}"`,
        );
      }
      await upsertProductSize(productId, sizeId, sizeSpec.basePriceCents);
    }

    for (const ingredientSpec of product.ingredients ?? []) {
      const ingredientId = ingredientIdByName.get(ingredientSpec.ingredient);
      if (!ingredientId) {
        throw new Error(
          `Ingrediente desconocido "${ingredientSpec.ingredient}" en el producto "${product.name}"`,
        );
      }
      const sizeId = ingredientSpec.size
        ? sizeIdByName.get(ingredientSpec.size) ?? null
        : null;
      await upsertProductIngredient(
        productId,
        sizeId,
        ingredientId,
        ingredientSpec.quantity,
        ingredientSpec.removable ?? false,
      );
    }

    for (const groupSpec of product.extras ?? []) {
      const groupId = await upsertModifierGroup(productId, groupSpec);
      for (const optionSpec of groupSpec.options) {
        const optionId = await upsertModifierOption(groupId, optionSpec.name);
        for (const [sizeName, priceCents] of Object.entries(optionSpec.prices)) {
          const sizeId = sizeIdByName.get(sizeName);
          if (!sizeId) {
            throw new Error(
              `Tamaño desconocido "${sizeName}" en el precio del extra "${optionSpec.name}"`,
            );
          }
          await upsertModifierOptionPrice(optionId, sizeId, priceCents);
        }
      }
    }
  }

  const comboIds: string[] = [];
  for (const combo of COMBOS) {
    comboIds.push(
      await upsertCombo(combo, productIdByName, sizeIdByName, crustIdByName),
    );
  }

  const zoneIds: string[] = [];
  for (const zone of ZONES) {
    zoneIds.push(await upsertZone(zone));
  }

  const businessHourIds: string[] = [];
  for (const hours of BUSINESS_HOURS) {
    businessHourIds.push(await upsertBusinessHours(hours));
  }

  await upsertAdminWhitelist(options.adminEmail);

  // --- Cupones, premio y sellos del cliente de prueba (Task 3) ------------
  const customerId = await upsertDevCustomer(DEV_CUSTOMER_EMAIL);

  for (const coupon of COUPONS) {
    await upsertCoupon(coupon);
  }

  const rewardProductId = productIdByName.get(LOYALTY_REWARD.product);
  const rewardSizeId = sizeIdByName.get(LOYALTY_REWARD.size);
  const rewardCrustId = crustIdByName.get(LOYALTY_REWARD.crust);
  if (!rewardProductId || !rewardSizeId || !rewardCrustId) {
    throw new Error(
      `Producto/tamaño/masa desconocido en LOYALTY_REWARD: ${JSON.stringify(LOYALTY_REWARD)}`,
    );
  }
  const rewardId = await upsertLoyaltyReward(
    LOYALTY_REWARD,
    rewardProductId,
    rewardSizeId,
    rewardCrustId,
  );

  await ensureDevCustomerStamps(customerId, DEV_CUSTOMER_STAMPS);

  return {
    productIds,
    categoryIds: Array.from(categoryIdByName.values()),
    sizeIds: Array.from(sizeIdByName.values()),
    crustIds: Array.from(crustIdByName.values()),
    ingredientIds: Array.from(ingredientIdByName.values()),
    zoneIds,
    businessHourIds,
    comboIds,
    rewardIds: [rewardId],
    customerId,
  };
}

// --- CLI: `npm run seed:dev` ------------------------------------------------

if (require.main === module) {
  void (async () => {
    const adminEmail = process.env.SEED_ADMIN_EMAIL;
    if (!adminEmail || adminEmail.trim().length === 0) {
      console.error(
        'SEED_ADMIN_EMAIL es obligatoria (ver .env.example) para correr `npm run seed:dev`.',
      );
      process.exitCode = 1;
      return;
    }

    await dataSource.initialize();
    try {
      await runDevSeed({ adminEmail });
      console.log('Semilla de desarrollo aplicada correctamente.');
    } finally {
      await dataSource.destroy();
    }
  })().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
