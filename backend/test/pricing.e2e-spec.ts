import 'dotenv/config';
import { Test, TestingModule } from '@nestjs/testing';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { AppModule } from '../src/app.module';
import { dataSource } from '../src/database/data-source';
import {
  PricedHalf,
  PricingService,
} from '../src/modules/pricing/pricing.service';
import {
  createCatalogFixture,
  CatalogFixture,
} from './fixtures/catalog-fixtures';

describe('Motor de precios (e2e)', () => {
  let app: NestFastifyApplication;
  let pricing: PricingService;
  let fixture: CatalogFixture;

  let grande: string;
  let individual: string;
  let sinPrecio: string;
  let rellena: string;
  let comun: string;
  let sinPrecioParaGrande: string;
  let napolitana: string;
  let muzzarella: string;
  let empanada: string;
  let conGrupoMinMax: string;
  let borrado: string;
  let cebolla: string;
  let queso: string;
  let jamon: string;
  let jamonGrande: string;
  let anana: string;
  let anchoa: string;
  let extraSalsa: string;
  let opcionDeEmpanada: string;
  let o1: string;
  let o2: string;
  let o3: string;
  // Para "tres mitades" sólo importa la cantidad, no qué producto es cada
  // una: reutilizamos ids de productos que el fixture ya creó.
  let a: string;
  let b: string;
  let c: string;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter(),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    pricing = app.get(PricingService);

    await dataSource.initialize();
    fixture = await createCatalogFixture(dataSource);

    grande = fixture.sizeIds.grande;
    individual = fixture.sizeIds.individual;
    sinPrecio = fixture.sizeIds.sinPrecio;
    rellena = fixture.crustIds.rellena;
    comun = fixture.crustIds.comun;
    sinPrecioParaGrande = fixture.crustIds.sinPrecioParaGrande;
    napolitana = fixture.productIds.napolitana;
    muzzarella = fixture.productIds.muzzarella;
    empanada = fixture.productIds.empanada;
    conGrupoMinMax = fixture.productIds.conGrupoMinMax;
    borrado = fixture.productIds.borrado;
    cebolla = fixture.ingredientIds.cebolla;
    queso = fixture.ingredientIds.queso;
    jamon = fixture.optionIds.jamon;
    jamonGrande = fixture.optionIds.jamonGrande;
    anana = fixture.optionIds.anana;
    anchoa = fixture.optionIds.anchoa;
    extraSalsa = fixture.optionIds.extraSalsa;
    opcionDeEmpanada = fixture.optionIds.opcionDeEmpanada;
    o1 = fixture.optionIds.o1;
    o2 = fixture.optionIds.o2;
    o3 = fixture.optionIds.o3;
    a = napolitana;
    b = muzzarella;
    c = empanada;
  });

  afterAll(async () => {
    await fixture.cleanUp();
    await dataSource.destroy();
    await app.close();
  });

  it('una pizza entera cobra el precio del tamaño más el recargo de la masa', async () => {
    const r = await pricing.priceOrder({
      items: [
        {
          sizeId: grande,
          crustId: rellena,
          quantity: 1,
          halves: [{ productId: napolitana }],
        },
      ],
      deliveryFeeCents: 0,
    });
    expect(r.items[0].unitPriceCents).toBe(720000 + 80000);
    expect(r.items[0].halves[0].half).toBe('full');
  });

  it('mitad y mitad cobra la mitad más cara, no el promedio', async () => {
    const r = await pricing.priceOrder({
      items: [
        {
          sizeId: grande,
          crustId: comun,
          quantity: 1,
          halves: [{ productId: napolitana }, { productId: muzzarella }],
        },
      ],
      deliveryFeeCents: 0,
    });
    expect(r.items[0].unitPriceCents).toBe(720000); // no (720000 + 600000) / 2
    expect(r.items[0].halves.map((h: PricedHalf) => h.half)).toEqual([
      'left',
      'right',
    ]);
  });

  it('los extras de cada mitad se suman por separado', async () => {
    const r = await pricing.priceOrder({
      items: [
        {
          sizeId: grande,
          crustId: comun,
          quantity: 1,
          halves: [
            { productId: napolitana, addedOptionIds: [jamonGrande] },
            { productId: muzzarella, addedOptionIds: [jamonGrande] },
          ],
        },
      ],
      deliveryFeeCents: 0,
    });
    expect(r.items[0].unitPriceCents).toBe(720000 + 90000 + 90000);
  });

  it('el extra se cobra al precio de su tamaño', async () => {
    const chica = await pricing.priceOrder({
      items: [
        {
          sizeId: individual,
          crustId: comun,
          quantity: 1,
          halves: [{ productId: napolitana, addedOptionIds: [jamon] }],
        },
      ],
      deliveryFeeCents: 0,
    });
    expect(chica.items[0].unitPriceCents).toBe(520000 + 50000); // no el precio de Grande
  });

  it('quitar un ingrediente base no cambia el precio y queda como remove', async () => {
    const r = await pricing.priceOrder({
      items: [
        {
          sizeId: grande,
          crustId: comun,
          quantity: 1,
          halves: [{ productId: napolitana, removedIngredientIds: [cebolla] }],
        },
      ],
      deliveryFeeCents: 0,
    });
    expect(r.items[0].unitPriceCents).toBe(720000);
    expect(r.items[0].halves[0].modifiers).toEqual([
      {
        kind: 'remove',
        optionId: null,
        ingredientId: cebolla,
        // El nombre real capturado del fixture (con sufijo), no un literal.
        nameSnapshot: fixture.ingredientNames.cebolla,
        priceCents: 0,
      },
    ]);
  });

  it('multiplica por cantidad y arma subtotal y total', async () => {
    const r = await pricing.priceOrder({
      items: [
        {
          sizeId: grande,
          crustId: comun,
          quantity: 3,
          halves: [{ productId: napolitana }],
        },
      ],
      deliveryFeeCents: 150000,
    });
    expect(r.items[0].lineTotalCents).toBe(720000 * 3);
    expect(r.subtotalCents).toBe(720000 * 3);
    expect(r.totalCents).toBe(720000 * 3 + 150000);
  });

  // Final review, Critical 1 (defensa en profundidad): el motor no confía
  // en que el caller haya validado el envío/descuento.
  it.each([
    ['un envío de -1', { deliveryFeeCents: -1 }, /envío/i],
    ['un envío muy negativo', { deliveryFeeCents: -999999999 }, /envío/i],
    ['un envío no entero', { deliveryFeeCents: 1.5 }, /envío/i],
    ['un descuento negativo', { deliveryFeeCents: 0, discountTotalCents: -1 }, /descuento/i],
    ['un descuento mayor al total', { deliveryFeeCents: 0, discountTotalCents: 720001 }, /negativo/i],
  ])('priceOrder rechaza %s', async (_label, amounts, mensaje) => {
    await expect(
      pricing.priceOrder({
        items: [
          { sizeId: grande, crustId: comun, quantity: 1, halves: [{ productId: napolitana }] },
        ],
        ...amounts,
      }),
    ).rejects.toThrow(mensaje);
  });

  // Nota: el patch va envuelto en una función (no el objeto directo) porque
  // `it.each` evalúa su tabla de forma síncrona al registrar los tests, antes
  // de que `beforeAll` llene `queso`/`o1`/etc.; una función la hace una
  // referencia diferida (closure), igual que ya hacen los `it(...)` de arriba.
  it.each([
    ['un ingrediente no removable', () => ({ removedIngredientIds: [queso] }), /no se puede quitar/i],
    ['menos opciones que min_select', () => ({ addedOptionIds: [] }), /al menos/i],
    ['más opciones que max_select', () => ({ addedOptionIds: [o1, o2, o3] }), /como máximo/i],
    ['dos opciones en conflicto', () => ({ addedOptionIds: [anana, anchoa] }), /no se pueden combinar/i],
    ['una opción que requiere otra ausente', () => ({ addedOptionIds: [extraSalsa] }), /requiere/i],
    ['una opción de otro producto', () => ({ addedOptionIds: [opcionDeEmpanada] }), /no aplica/i],
  ] as const)('rechaza %s', async (_caso, parcheDeMitad, mensaje) => {
    await expect(
      pricing.priceOrder({
        items: [
          {
            sizeId: grande,
            crustId: comun,
            quantity: 1,
            halves: [{ productId: conGrupoMinMax, ...parcheDeMitad() }],
          },
        ],
        deliveryFeeCents: 0,
      }),
    ).rejects.toThrow(mensaje);
  });

  it.each([
    [
      'un producto que no admite mitades',
      () => ({ halves: [{ productId: empanada }, { productId: napolitana }] }),
      /mitades/i,
    ],
    [
      'tres mitades',
      () => ({ halves: [{ productId: a }, { productId: b }, { productId: c }] }),
      /una o dos/i,
    ],
    ['un tamaño sin precio activo para el producto', () => ({ sizeId: sinPrecio }), /tamaño/i],
    ['una masa sin precio para ese tamaño', () => ({ crustId: sinPrecioParaGrande }), /masa/i],
    ['cantidad cero', () => ({ quantity: 0 }), /cantidad/i],
    [
      'un producto borrado lógicamente',
      () => ({ halves: [{ productId: borrado }] }),
      /no disponible/i,
    ],
  ] as const)('rechaza %s', async (_caso, parcheDeItem, mensaje) => {
    await expect(
      pricing.priceOrder({
        items: [
          {
            sizeId: grande,
            crustId: comun,
            quantity: 1,
            halves: [{ productId: napolitana }],
            ...parcheDeItem(),
          },
        ],
        deliveryFeeCents: 0,
      }),
    ).rejects.toThrow(mensaje);
  });
});
