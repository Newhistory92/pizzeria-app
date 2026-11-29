import { DataSource } from 'typeorm';

export interface CatalogFixture {
  categoryId: string;
  sizeIds: {
    grande: string;
    individual: string;
    /** Tamaño sin fila de precio para `napolitana` (el producto "principal" de los tests). */
    sinPrecio: string;
  };
  crustIds: {
    rellena: string;
    comun: string;
    /** Masa sin fila de precio para el tamaño `grande`. */
    sinPrecioParaGrande: string;
  };
  productIds: {
    napolitana: string;
    muzzarella: string;
    /** No admite mitades (`allowsHalves = false`). */
    empanada: string;
    /** Dueño del único grupo de modificadores con min/max select reales del fixture. */
    conGrupoMinMax: string;
    /** Borrado lógicamente (`deletedAt` seteado). */
    borrado: string;
  };
  ingredientIds: {
    /** Removible, receta de `napolitana`. */
    cebolla: string;
    /** NO removible, receta de `conGrupoMinMax`. */
    queso: string;
  };
  /** Nombres reales (con sufijo aleatorio) de los ingredientes que algún test compara literalmente. */
  ingredientNames: {
    cebolla: string;
  };
  optionIds: {
    /** Grupo global "Extras"; precio cargado sólo en `individual`. */
    jamon: string;
    /** Grupo global "Extras"; precio cargado sólo en `grande`. */
    jamonGrande: string;
    /** Grupo propio de `conGrupoMinMax`; en conflicto con `anchoa`. */
    anana: string;
    /** Grupo propio de `conGrupoMinMax`; en conflicto con `anana`. */
    anchoa: string;
    /** Grupo propio de `conGrupoMinMax`; requiere `o1`, que nunca se selecciona junto a ella en los tests. */
    extraSalsa: string;
    /** Grupo propio de `empanada` — no aplica a `conGrupoMinMax`. */
    opcionDeEmpanada: string;
    o1: string;
    o2: string;
    o3: string;
  };
  /** Borra únicamente las filas creadas por este fixture, por id, respetando el orden de FKs. */
  cleanUp: () => Promise<void>;
}

const randomSuffix = (): string => Math.random().toString(36).slice(2, 10);

/**
 * Crea un catálogo completo y realista para probar `PricingService` contra
 * la base real (ver `pricing.e2e-spec.ts`). Pensado para correr en paralelo
 * con el resto de los archivos de spec de Jest: todos los nombres llevan un
 * sufijo aleatorio (igual que `catalog-public.e2e-spec.ts`), sin excepción;
 * un test que necesita el nombre exacto de vuelta lo lee del propio fixture.
 *
 * Forma del fixture (qué representa cada pieza, para quien revise el diff
 * sin haber leído los `it`/`it.each` del brief uno por uno):
 *
 * - `napolitana` / `muzzarella`: pizzas normales con `allowsHalves = true`,
 *   usadas en los casos de "pizza entera", "mitad y mitad" y "extras por
 *   mitad". `napolitana` además es el producto base de casi todos los casos
 *   de rechazo a nivel ítem (cantidad, tamaño sin precio, etc.).
 * - `empanada`: `allowsHalves = false`, usada para el caso de "un producto
 *   que no admite mitades".
 * - `conGrupoMinMax`: el único producto del fixture con un grupo de
 *   modificadores propio con `minSelect`/`maxSelect` reales (1..2, grupo
 *   "Tope"). Todos los casos de rechazo de opciones (`o1`/`o2`/`o3` para
 *   max_select, `anana`/`anchoa` en conflicto entre sí, `extraSalsa` que
 *   requiere una opción ausente) cuelgan de ese grupo.
 * - `borrado`: producto con `deletedAt` seteado (borrado lógico), para el
 *   caso de "producto borrado lógicamente".
 * - `sinPrecio` (tamaño): existe en `sizes`, pero no tiene fila en
 *   `product_sizes` para `napolitana` — el caso de "tamaño sin precio
 *   activo para el producto". `comun` SÍ tiene precio de masa para este
 *   tamaño (a diferencia de `grande`/`sinPrecioParaGrande`), para que ese
 *   caso de test aísle el chequeo de `product_sizes` del de `crust_prices`.
 * - `sinPrecioParaGrande` (masa): existe en `crusts`, pero no tiene fila en
 *   `crust_prices` para el tamaño `grande` — el caso de "masa sin precio
 *   para ese tamaño".
 * - `cebolla`: ingrediente removible (`removable = true`) de la receta de
 *   `napolitana`, con `sizeId` nulo (aplica a cualquier tamaño). Su nombre
 *   lleva sufijo como todos los demás; el test de "quitar ingrediente"
 *   compara el `nameSnapshot` contra `ingredientNames.cebolla`.
 * - `queso`: ingrediente NO removible (`removable = false`) de la receta de
 *   `conGrupoMinMax`, usado para el caso de "ingrediente no removable".
 * - `jamon` / `jamonGrande`: dos opciones del grupo global "Extras"
 *   (`product_id` nulo, aplica a cualquier producto, `minSelect = 0`).
 *   `jamon` sólo tiene precio cargado en el tamaño `individual` (50000) y
 *   `jamonGrande` sólo en `grande` (90000) — a propósito, para que el test
 *   "el extra se cobra al precio de su tamaño" no pueda pasar si el motor
 *   usara el precio del tamaño equivocado.
 * - `anana` / `anchoa` / `extraSalsa` / `o1` / `o2` / `o3`: las seis
 *   opciones del grupo "Tope" (propio de `conGrupoMinMax`, `minSelect = 1`,
 *   `maxSelect = 2`). `anana` tiene una regla `conflictsWithOptionId`
 *   apuntando a `anchoa`; `extraSalsa` tiene una regla `requiresOptionId`
 *   apuntando a `o1`. Todas tienen un precio "de relleno" en `grande` por
 *   si la implementación resuelve precios antes de validar reglas — ningún
 *   test que las usa debería llegar a necesitarlo, porque todos rechazan
 *   antes.
 * - `opcionDeEmpanada`: única opción del grupo "Rellenos", propio de
 *   `empanada` (`product_id` = empanada) — no aplica a `conGrupoMinMax`,
 *   usada para el caso de "opción de otro producto".
 */
export async function createCatalogFixture(
  dataSource: DataSource,
): Promise<CatalogFixture> {
  const s = randomSuffix();

  const categoryIds: string[] = [];
  const sizeIds: string[] = [];
  const crustIds: string[] = [];
  const productIds: string[] = [];
  const ingredientIds: string[] = [];
  const modifierGroupIds: string[] = [];
  const modifierOptionIds: string[] = [];

  const [category] = await dataSource.query(
    `insert into categories (name) values ($1) returning id`,
    [`Categoria pricing ${s}`],
  );
  categoryIds.push(category.id);

  const insertSize = async (name: string): Promise<string> => {
    const [row] = await dataSource.query(
      `insert into sizes (name) values ($1) returning id`,
      [name],
    );
    sizeIds.push(row.id);
    return row.id;
  };
  const grandeId = await insertSize(`Grande pricing ${s}`);
  const individualId = await insertSize(`Individual pricing ${s}`);
  const sinPrecioId = await insertSize(`SinPrecio pricing ${s}`);

  const insertCrust = async (name: string): Promise<string> => {
    const [row] = await dataSource.query(
      `insert into crusts (name) values ($1) returning id`,
      [name],
    );
    crustIds.push(row.id);
    return row.id;
  };
  const rellenaId = await insertCrust(`Rellena pricing ${s}`);
  const comunId = await insertCrust(`Comun pricing ${s}`);
  const sinPrecioParaGrandeId = await insertCrust(
    `SinPrecioMasa pricing ${s}`,
  );

  const insertProduct = async (
    name: string,
    opts: { allowsHalves?: boolean; deletedAt?: Date | null } = {},
  ): Promise<string> => {
    const [row] = await dataSource.query(
      `insert into products (category_id, name, allows_halves, active, deleted_at)
       values ($1, $2, $3, true, $4)
       returning id`,
      [category.id, name, opts.allowsHalves ?? false, opts.deletedAt ?? null],
    );
    productIds.push(row.id);
    return row.id;
  };
  const napolitanaId = await insertProduct(`Napolitana pricing ${s}`, {
    allowsHalves: true,
  });
  const muzzarellaId = await insertProduct(`Muzzarella pricing ${s}`, {
    allowsHalves: true,
  });
  const empanadaId = await insertProduct(`Empanada pricing ${s}`, {
    allowsHalves: false,
  });
  const conGrupoMinMaxId = await insertProduct(
    `ConGrupoMinMax pricing ${s}`,
    { allowsHalves: true },
  );
  const borradoId = await insertProduct(`Borrado pricing ${s}`, {
    deletedAt: new Date(),
  });

  const insertProductSize = async (
    productId: string,
    sizeId: string,
    basePriceCents: number,
  ): Promise<void> => {
    await dataSource.query(
      `insert into product_sizes (product_id, size_id, base_price_cents, active)
       values ($1, $2, $3, true)`,
      [productId, sizeId, basePriceCents],
    );
  };
  await insertProductSize(napolitanaId, grandeId, 720000);
  await insertProductSize(napolitanaId, individualId, 520000);
  await insertProductSize(muzzarellaId, grandeId, 600000);
  await insertProductSize(empanadaId, grandeId, 300000);
  await insertProductSize(conGrupoMinMaxId, grandeId, 650000);
  await insertProductSize(borradoId, grandeId, 300000);
  // Intencional: SIN fila para (napolitana, sinPrecioId) — ese es el caso de
  // test "un tamaño sin precio activo para el producto".

  const insertCrustPrice = async (
    crustId: string,
    sizeId: string,
    extraPriceCents: number,
  ): Promise<void> => {
    await dataSource.query(
      `insert into crust_prices (crust_id, size_id, extra_price_cents)
       values ($1, $2, $3)`,
      [crustId, sizeId, extraPriceCents],
    );
  };
  await insertCrustPrice(rellenaId, grandeId, 80000);
  await insertCrustPrice(comunId, grandeId, 0);
  await insertCrustPrice(comunId, individualId, 0);
  // `comun` también tiene precio para `sinPrecio`: así, en el caso de test
  // "un tamaño sin precio activo para el producto" (que usa sizeId=sinPrecio
  // con crustId=comun), la única fila que falta es la de product_sizes —
  // si ese chequeo se rompiera, la búsqueda de crust_prices no fallaría en
  // su lugar con un mensaje que coincidentemente también matchea /tamaño/i.
  await insertCrustPrice(comunId, sinPrecioId, 0);
  // Intencional: SIN fila para (sinPrecioParaGrande, grande) — ese es el
  // caso de test "una masa sin precio para ese tamaño".

  const insertIngredient = async (name: string): Promise<string> => {
    const [row] = await dataSource.query(
      `insert into ingredients (name, unit, cost_per_unit_cents)
       values ($1, 'un', 0)
       returning id`,
      [name],
    );
    ingredientIds.push(row.id);
    return row.id;
  };
  // CON sufijo, como todo el resto (final review, Important 6): antes iba
  // pelado ('Cebolla') y chocaba con `dev-seed.ts`, que busca ingredientes
  // POR NOMBRE — corriendo en otro worker de Jest a la vez, la semilla
  // enganchaba la fila de este fixture (y después la cleanUp de acá abortaba
  // por FK, o la semilla insertaba contra un id ya borrado). El test de
  // "quitar ingrediente" compara contra `ingredientNames.cebolla`.
  const cebollaName = `Cebolla pricing ${s}`;
  const cebollaId = await insertIngredient(cebollaName);
  const quesoId = await insertIngredient(`Queso pricing ${s}`);

  const insertProductIngredient = async (
    productId: string,
    ingredientId: string,
    removable: boolean,
  ): Promise<void> => {
    await dataSource.query(
      `insert into product_ingredients (product_id, size_id, ingredient_id, quantity, removable)
       values ($1, null, $2, $3, $4)`,
      [productId, ingredientId, '1', removable],
    );
  };
  await insertProductIngredient(napolitanaId, cebollaId, true);
  await insertProductIngredient(conGrupoMinMaxId, quesoId, false);

  const insertModifierGroup = async (
    productId: string | null,
    name: string,
    minSelect: number,
    maxSelect: number,
  ): Promise<string> => {
    const [row] = await dataSource.query(
      `insert into modifier_groups (product_id, name, min_select, max_select)
       values ($1, $2, $3, $4)
       returning id`,
      [productId, name, minSelect, maxSelect],
    );
    modifierGroupIds.push(row.id);
    return row.id;
  };
  const extrasGroupId = await insertModifierGroup(
    null,
    `Extras pricing ${s}`,
    0,
    5,
  );
  const topeGroupId = await insertModifierGroup(
    conGrupoMinMaxId,
    `Tope pricing ${s}`,
    1,
    2,
  );
  const rellenosGroupId = await insertModifierGroup(
    empanadaId,
    `Rellenos pricing ${s}`,
    0,
    1,
  );

  const insertModifierOption = async (
    groupId: string,
    name: string,
  ): Promise<string> => {
    const [row] = await dataSource.query(
      `insert into modifier_options (modifier_group_id, name)
       values ($1, $2)
       returning id`,
      [groupId, name],
    );
    modifierOptionIds.push(row.id);
    return row.id;
  };
  const jamonId = await insertModifierOption(
    extrasGroupId,
    `Jamon pricing ${s}`,
  );
  const jamonGrandeId = await insertModifierOption(
    extrasGroupId,
    `JamonGrande pricing ${s}`,
  );
  const o1Id = await insertModifierOption(topeGroupId, `O1 pricing ${s}`);
  const o2Id = await insertModifierOption(topeGroupId, `O2 pricing ${s}`);
  const o3Id = await insertModifierOption(topeGroupId, `O3 pricing ${s}`);
  const ananaId = await insertModifierOption(
    topeGroupId,
    `Anana pricing ${s}`,
  );
  const anchoaId = await insertModifierOption(
    topeGroupId,
    `Anchoa pricing ${s}`,
  );
  const extraSalsaId = await insertModifierOption(
    topeGroupId,
    `ExtraSalsa pricing ${s}`,
  );
  const opcionDeEmpanadaId = await insertModifierOption(
    rellenosGroupId,
    `OpcionEmpanada pricing ${s}`,
  );

  const insertOptionPrice = async (
    optionId: string,
    sizeId: string,
    priceCents: number,
  ): Promise<void> => {
    await dataSource.query(
      `insert into modifier_option_prices (modifier_option_id, size_id, price_cents)
       values ($1, $2, $3)`,
      [optionId, sizeId, priceCents],
    );
  };
  await insertOptionPrice(jamonId, individualId, 50000);
  await insertOptionPrice(jamonGrandeId, grandeId, 90000);
  for (const optionId of [o1Id, o2Id, o3Id, ananaId, anchoaId, extraSalsaId]) {
    await insertOptionPrice(optionId, grandeId, 10000);
  }

  await dataSource.query(
    `insert into option_rules (modifier_option_id, conflicts_with_option_id)
     values ($1, $2)`,
    [ananaId, anchoaId],
  );
  await dataSource.query(
    `insert into option_rules (modifier_option_id, requires_option_id)
     values ($1, $2)`,
    [extraSalsaId, o1Id],
  );

  const cleanUp = async (): Promise<void> => {
    await dataSource.query(
      `delete from modifier_option_prices where modifier_option_id = any($1)`,
      [modifierOptionIds],
    );
    await dataSource.query(
      `delete from option_rules where modifier_option_id = any($1)`,
      [modifierOptionIds],
    );
    await dataSource.query(`delete from modifier_options where id = any($1)`, [
      modifierOptionIds,
    ]);
    await dataSource.query(`delete from modifier_groups where id = any($1)`, [
      modifierGroupIds,
    ]);
    await dataSource.query(
      `delete from product_ingredients where product_id = any($1)`,
      [productIds],
    );
    await dataSource.query(`delete from ingredients where id = any($1)`, [
      ingredientIds,
    ]);
    await dataSource.query(
      `delete from product_sizes where product_id = any($1)`,
      [productIds],
    );
    await dataSource.query(`delete from crust_prices where crust_id = any($1)`, [
      crustIds,
    ]);
    await dataSource.query(`delete from products where id = any($1)`, [
      productIds,
    ]);
    await dataSource.query(`delete from sizes where id = any($1)`, [sizeIds]);
    await dataSource.query(`delete from crusts where id = any($1)`, [
      crustIds,
    ]);
    await dataSource.query(`delete from categories where id = any($1)`, [
      categoryIds,
    ]);
  };

  return {
    categoryId: category.id,
    sizeIds: {
      grande: grandeId,
      individual: individualId,
      sinPrecio: sinPrecioId,
    },
    crustIds: {
      rellena: rellenaId,
      comun: comunId,
      sinPrecioParaGrande: sinPrecioParaGrandeId,
    },
    productIds: {
      napolitana: napolitanaId,
      muzzarella: muzzarellaId,
      empanada: empanadaId,
      conGrupoMinMax: conGrupoMinMaxId,
      borrado: borradoId,
    },
    ingredientIds: { cebolla: cebollaId, queso: quesoId },
    ingredientNames: { cebolla: cebollaName },
    optionIds: {
      jamon: jamonId,
      jamonGrande: jamonGrandeId,
      anana: ananaId,
      anchoa: anchoaId,
      extraSalsa: extraSalsaId,
      opcionDeEmpanada: opcionDeEmpanadaId,
      o1: o1Id,
      o2: o2Id,
      o3: o3Id,
    },
    cleanUp,
  };
}
