import 'dotenv/config';
import { Test, TestingModule } from '@nestjs/testing';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { NotFoundException } from '@nestjs/common';
import { AppModule } from '../src/app.module';
import { dataSource } from '../src/database/data-source';
import { loadEnv } from '../src/config/env';
import { UserRole } from '../src/modules/auth/entities/user.entity';
import { CombosService } from '../src/modules/catalog/combos.service';
import { PricedItem } from '../src/modules/pricing/pricing.service';
import {
  CatalogFixture,
  createCatalogFixture,
} from './fixtures/catalog-fixtures';

/**
 * Task 3 del plan de marketing: `CombosService` (expansión + reparto del
 * precio fijo), los combos activos en `GET /catalog`, y el ABM de
 * `CatalogAdminController`.
 *
 * `applyFixedPrice`/`expandCombos` se ejercitan instanciando `CombosService`
 * directo contra el `dataSource` real (mismo patrón liviano que
 * `discount-evaluator.e2e-spec.ts`: no hace falta `AppModule`/Fastify para
 * eso). El catálogo público y el ABM sí necesitan la app completa (rutas
 * HTTP reales, `RolesGuard` real sobre un JWT real — mismo patrón que
 * `catalog-admin.e2e-spec.ts`).
 *
 * El catálogo de productos/tamaños/masas lo provee `createCatalogFixture`
 * (ya usado por `pricing.e2e-spec.ts`): `napolitana`/`muzzarella` son
 * productos activos sin modificadores obligatorios; `conGrupoMinMax` tiene un
 * grupo propio con `min_select = 1` (el caso "modificador obligatorio");
 * `sinPrecioParaGrande` es una masa sin fila en `crust_prices` para el
 * tamaño `grande` (el caso "masa/tamaño sin precio"); `borrado` es un
 * producto con `deletedAt` seteado (el caso "combo con un producto no
 * disponible").
 */
describe('Combos (e2e)', () => {
  let app: NestFastifyApplication;
  let server: ReturnType<NestFastifyApplication['getHttpServer']>;
  let env: ReturnType<typeof loadEnv>;
  let combosService: CombosService;
  let fixture: CatalogFixture;
  let adminToken: string;

  // Cada combo que un test crea (vía SQL directo o vía el ABM) se registra
  // acá y se borra en el `afterEach` — `combo_items` tiene `ON DELETE
  // CASCADE` hacia `combos`, así que borrar el combo alcanza.
  const seededComboIds: string[] = [];

  const auth = (token: string): Record<string, string> => ({
    Authorization: `Bearer ${token}`,
  });

  const signToken = (role: UserRole, email: string): string =>
    jwt.sign({ sub: 'test-user', email, role }, env.JWT_SECRET, {
      expiresIn: '1h',
    });

  const seedStaffEmail = async (
    email: string,
    role: 'admin' | 'staff',
  ): Promise<void> => {
    await dataSource.query(
      `insert into staff_allowed_emails (email, role, active)
       values ($1, $2, true)
       on conflict (email) do update set role = excluded.role, active = true`,
      [email, role],
    );
  };

  interface SeedComboItem {
    productId: string;
    sizeId: string;
    crustId: string;
    quantity: number;
  }

  /** Inserta un combo + sus ítems directo por SQL, para los tests que no ejercitan el ABM. */
  const seedCombo = async (
    name: string,
    priceCents: number,
    items: SeedComboItem[],
    active = true,
  ): Promise<string> => {
    const [combo] = await dataSource.query(
      `insert into combos (name, price_cents, active) values ($1, $2, $3) returning id`,
      [name, priceCents, active],
    );
    for (const item of items) {
      await dataSource.query(
        `insert into combo_items (combo_id, product_id, size_id, crust_id, quantity)
         values ($1, $2, $3, $4, $5)`,
        [combo.id, item.productId, item.sizeId, item.crustId, item.quantity],
      );
    }
    seededComboIds.push(combo.id);
    return combo.id;
  };

  const suffix = (): string => Math.random().toString(36).slice(2, 10);

  /** `PricedItem` mínimo para ejercitar `applyFixedPrice` sin tocar la base. */
  const fakeLine = (unitPriceCents: number, quantity: number): PricedItem => ({
    sizeId: 'size-test',
    sizeNameSnapshot: 'Tamaño test',
    crustId: 'crust-test',
    crustNameSnapshot: 'Masa test',
    quantity,
    unitPriceCents,
    lineTotalCents: unitPriceCents * quantity,
    halves: [],
  });

  beforeAll(async () => {
    env = loadEnv();

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter(),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    server = app.getHttpServer();

    await dataSource.initialize();
    combosService = new CombosService(dataSource);
    fixture = await createCatalogFixture(dataSource);

    await seedStaffEmail('admin-combos@pizzeria.com', 'admin');
    adminToken = signToken(UserRole.ADMIN, 'admin-combos@pizzeria.com');
  });

  afterEach(async () => {
    if (seededComboIds.length > 0) {
      await dataSource.query(`delete from combos where id = any($1)`, [
        seededComboIds,
      ]);
      seededComboIds.length = 0;
    }
  });

  afterAll(async () => {
    await dataSource.query(
      `delete from staff_allowed_emails where email = 'admin-combos@pizzeria.com'`,
    );
    await fixture.cleanUp();
    await dataSource.destroy();
    await app.close();
  });

  describe('applyFixedPrice', () => {
    it('reparte el precio del combo proporcional al precio de lista y cierra al centavo', () => {
      // dos líneas de lista 10000 y 5000, quantity 1 cada una, combo 12000 => 8000 y 4000
      const lines = [fakeLine(10000, 1), fakeLine(5000, 1)];
      const adjusted = combosService.applyFixedPrice(lines, 12000);
      expect(adjusted.map((l) => l.unitPriceCents)).toEqual([8000, 4000]);
      expect(adjusted.reduce((sum, l) => sum + l.lineTotalCents, 0)).toBe(
        12000,
      );
    });

    it('manda el resto del redondeo a la línea más cara (empate por el índice más bajo)', () => {
      // tres líneas de lista 1000 cada una, quantity 1, combo 10000
      // floor(3333.33) x3 = 9999; el centavo sobrante va a la línea 0 (empate, menor índice)
      const lines = [fakeLine(1000, 1), fakeLine(1000, 1), fakeLine(1000, 1)];
      const adjusted = combosService.applyFixedPrice(lines, 10000);
      expect(adjusted.map((l) => l.lineTotalCents)).toEqual([
        3334, 3333, 3333,
      ]);
      expect(adjusted.reduce((sum, l) => sum + l.lineTotalCents, 0)).toBe(
        10000,
      );
    });

    it('reparte por unidad y manda el resto al unitario, aceptando el exceso a favor del local', () => {
      // una línea de lista 1000 con quantity 3, combo 2000
      // floor(2000*1000/3000) = 666 => lineTotal 1998; resto 2 => ceil(2/3) = 1 => unitario 667
      const lines = [fakeLine(1000, 3)];
      const adjusted = combosService.applyFixedPrice(lines, 2000);
      expect(adjusted[0].unitPriceCents).toBe(667);
      expect(adjusted[0].lineTotalCents).toBe(2001);
    });

    it('con listTotal = 0 asigna el precio entero del combo a la primera línea con la misma regla floor + ceil(resto/quantity)', () => {
      // una línea a precio de lista 0, quantity 2, combo 501:
      // floor(501/2) = 250 => 500; resto 1 => ceil(1/2) = 1 => unitario 251 => lineTotal 502
      const lines = [fakeLine(0, 2)];
      const adjusted = combosService.applyFixedPrice(lines, 501);
      expect(adjusted[0].unitPriceCents).toBe(251);
      expect(adjusted[0].lineTotalCents).toBe(502);
    });

    it('no muta las líneas originales', () => {
      const original = fakeLine(1000, 3);
      combosService.applyFixedPrice([original], 2000);
      expect(original.unitPriceCents).toBe(1000);
      expect(original.lineTotalCents).toBe(3000);
    });
  });

  describe('expandCombos', () => {
    it('expande un combo a sus líneas con su masa y marca el nombre del combo', async () => {
      const name = `TEST-COMBO Familiar ${suffix()}`;
      const comboId = await seedCombo(name, 1200000, [
        {
          productId: fixture.productIds.muzzarella,
          sizeId: fixture.sizeIds.grande,
          crustId: fixture.crustIds.comun,
          quantity: 1,
        },
        {
          productId: fixture.productIds.napolitana,
          sizeId: fixture.sizeIds.grande,
          crustId: fixture.crustIds.rellena,
          quantity: 1,
        },
      ]);

      const out = await combosService.expandCombos([comboId]);

      expect(out.items).toHaveLength(2);
      expect(out.fixedPriceByCombo).toEqual([1200000]);
      expect(out.lineCountByCombo).toEqual([2]);

      // Orden estable por nombre de producto: "Muzzarella..." < "Napolitana...".
      expect(out.items[0]).toMatchObject({
        comboNameSnapshot: name,
        quantity: 1,
        sizeId: fixture.sizeIds.grande,
        crustId: fixture.crustIds.comun,
      });
      expect(out.items[0].halves).toEqual([
        { productId: fixture.productIds.muzzarella },
      ]);
      expect(out.items[1]).toMatchObject({
        comboNameSnapshot: name,
        crustId: fixture.crustIds.rellena,
      });
    });

    it('rechaza un combo inactivo o inexistente', async () => {
      const inactiveId = await seedCombo(
        `TEST-COMBO Inactivo ${suffix()}`,
        500000,
        [
          {
            productId: fixture.productIds.muzzarella,
            sizeId: fixture.sizeIds.grande,
            crustId: fixture.crustIds.comun,
            quantity: 1,
          },
        ],
        false,
      );

      await expect(
        combosService.expandCombos([inactiveId]),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(
        combosService.expandCombos(['00000000-0000-0000-0000-000000000000']),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('devuelve listas vacías para un array de ids vacío', async () => {
      const out = await combosService.expandCombos([]);
      expect(out).toEqual({
        items: [],
        fixedPriceByCombo: [],
        lineCountByCombo: [],
        nameByCombo: [],
      });
    });
  });

  describe('catálogo público', () => {
    it('lista los combos activos con sus ítems', async () => {
      const name = `TEST-COMBO Público ${suffix()}`;
      await seedCombo(name, 1200000, [
        {
          productId: fixture.productIds.muzzarella,
          sizeId: fixture.sizeIds.grande,
          crustId: fixture.crustIds.comun,
          quantity: 1,
        },
        {
          productId: fixture.productIds.napolitana,
          sizeId: fixture.sizeIds.grande,
          crustId: fixture.crustIds.rellena,
          quantity: 2,
        },
      ]);

      const res = await request(server).get('/catalog');
      const combo = res.body.combos.find((c: { name: string }) => c.name === name);
      expect(combo).toMatchObject({ name, priceCents: 1200000 });
      expect(combo.items).toHaveLength(2);
      expect(combo.items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ quantity: 1 }),
          expect.objectContaining({ quantity: 2 }),
        ]),
      );
    });

    it('no lista un combo si alguno de sus productos está borrado lógicamente', async () => {
      const name = `TEST-COMBO ConBorrado ${suffix()}`;
      await seedCombo(name, 500000, [
        {
          productId: fixture.productIds.muzzarella,
          sizeId: fixture.sizeIds.grande,
          crustId: fixture.crustIds.comun,
          quantity: 1,
        },
        {
          productId: fixture.productIds.borrado,
          sizeId: fixture.sizeIds.grande,
          crustId: fixture.crustIds.comun,
          quantity: 1,
        },
      ]);

      const res = await request(server).get('/catalog');
      expect(
        res.body.combos.find((c: { name: string }) => c.name === name),
      ).toBeUndefined();
    });

    it('no lista un combo inactivo', async () => {
      const name = `TEST-COMBO Inactivo pub ${suffix()}`;
      await seedCombo(
        name,
        500000,
        [
          {
            productId: fixture.productIds.muzzarella,
            sizeId: fixture.sizeIds.grande,
            crustId: fixture.crustIds.comun,
            quantity: 1,
          },
        ],
        false,
      );

      const res = await request(server).get('/catalog');
      expect(
        res.body.combos.find((c: { name: string }) => c.name === name),
      ).toBeUndefined();
    });
  });

  describe('ABM de admin', () => {
    it('crea un combo válido', async () => {
      const name = `TEST-COMBO ABM ${suffix()}`;
      const res = await request(server)
        .post('/admin/combos')
        .set(auth(adminToken))
        .send({
          name,
          priceCents: 1000000,
          items: [
            {
              productId: fixture.productIds.muzzarella,
              sizeId: fixture.sizeIds.grande,
              crustId: fixture.crustIds.comun,
              quantity: 1,
            },
          ],
        });

      expect(res.status).toBe(201);
      seededComboIds.push(res.body.id);
      expect(res.body).toMatchObject({
        name,
        priceCents: 1000000,
        active: true,
      });
      expect(res.body.items).toHaveLength(1);
    });

    it('permite el mismo producto y tamaño en dos masas distintas', async () => {
      const res = await request(server)
        .post('/admin/combos')
        .set(auth(adminToken))
        .send({
          name: `TEST-COMBO DosMasas ${suffix()}`,
          priceCents: 1000000,
          items: [
            {
              productId: fixture.productIds.napolitana,
              sizeId: fixture.sizeIds.grande,
              crustId: fixture.crustIds.comun,
              quantity: 1,
            },
            {
              productId: fixture.productIds.napolitana,
              sizeId: fixture.sizeIds.grande,
              crustId: fixture.crustIds.rellena,
              quantity: 1,
            },
          ],
        });

      expect(res.status).toBe(201);
      seededComboIds.push(res.body.id);
      expect(res.body.items).toHaveLength(2);
    });

    it('rechaza un combo con un producto que tiene modificadores obligatorios', async () => {
      const res = await request(server)
        .post('/admin/combos')
        .set(auth(adminToken))
        .send({
          name: `TEST-COMBO ModObligatorio ${suffix()}`,
          priceCents: 1000000,
          items: [
            {
              productId: fixture.productIds.conGrupoMinMax,
              sizeId: fixture.sizeIds.grande,
              crustId: fixture.crustIds.comun,
              quantity: 1,
            },
          ],
        });

      expect(res.status).toBe(400);
    });

    it('rechaza un combo con un par masa/tamaño sin precio', async () => {
      const res = await request(server)
        .post('/admin/combos')
        .set(auth(adminToken))
        .send({
          name: `TEST-COMBO SinPrecioMasa ${suffix()}`,
          priceCents: 1000000,
          items: [
            {
              productId: fixture.productIds.napolitana,
              sizeId: fixture.sizeIds.grande,
              crustId: fixture.crustIds.sinPrecioParaGrande,
              quantity: 1,
            },
          ],
        });

      expect(res.status).toBe(400);
    });

    it('rechaza items vacío', async () => {
      const res = await request(server)
        .post('/admin/combos')
        .set(auth(adminToken))
        .send({
          name: `TEST-COMBO Vacio ${suffix()}`,
          priceCents: 1000000,
          items: [],
        });

      expect(res.status).toBe(400);
    });

    it('rechaza priceCents <= 0', async () => {
      const res = await request(server)
        .post('/admin/combos')
        .set(auth(adminToken))
        .send({
          name: `TEST-COMBO PrecioInvalido ${suffix()}`,
          priceCents: 0,
          items: [
            {
              productId: fixture.productIds.muzzarella,
              sizeId: fixture.sizeIds.grande,
              crustId: fixture.crustIds.comun,
              quantity: 1,
            },
          ],
        });

      expect(res.status).toBe(400);
    });

    it('lista combos vía GET /admin/combos', async () => {
      const name = `TEST-COMBO Lista ${suffix()}`;
      const comboId = await seedCombo(name, 700000, [
        {
          productId: fixture.productIds.muzzarella,
          sizeId: fixture.sizeIds.grande,
          crustId: fixture.crustIds.comun,
          quantity: 1,
        },
      ]);

      const res = await request(server)
        .get('/admin/combos')
        .set(auth(adminToken));

      expect(res.status).toBe(200);
      expect(
        res.body.find((c: { id: string }) => c.id === comboId),
      ).toMatchObject({ name, priceCents: 700000, active: true });
    });

    it('actualiza nombre, precio y active vía PATCH', async () => {
      const comboId = await seedCombo(`TEST-COMBO Patch ${suffix()}`, 700000, [
        {
          productId: fixture.productIds.muzzarella,
          sizeId: fixture.sizeIds.grande,
          crustId: fixture.crustIds.comun,
          quantity: 1,
        },
      ]);
      const newName = `TEST-COMBO Patch Renombrado ${suffix()}`;

      const res = await request(server)
        .patch(`/admin/combos/${comboId}`)
        .set(auth(adminToken))
        .send({ name: newName, priceCents: 850000, active: false });

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        name: newName,
        priceCents: 850000,
        active: false,
      });
    });

    it('reemplaza los ítems completos vía PATCH', async () => {
      const comboId = await seedCombo(
        `TEST-COMBO PatchItems ${suffix()}`,
        700000,
        [
          {
            productId: fixture.productIds.muzzarella,
            sizeId: fixture.sizeIds.grande,
            crustId: fixture.crustIds.comun,
            quantity: 1,
          },
        ],
      );

      const res = await request(server)
        .patch(`/admin/combos/${comboId}`)
        .set(auth(adminToken))
        .send({
          items: [
            {
              productId: fixture.productIds.napolitana,
              sizeId: fixture.sizeIds.grande,
              crustId: fixture.crustIds.rellena,
              quantity: 2,
            },
          ],
        });

      expect(res.status).toBe(200);
      expect(res.body.items).toEqual([
        {
          productId: fixture.productIds.napolitana,
          sizeId: fixture.sizeIds.grande,
          crustId: fixture.crustIds.rellena,
          quantity: 2,
        },
      ]);
    });

    it('el PATCH también valida que los ítems nuevos sean cotizables', async () => {
      const comboId = await seedCombo(
        `TEST-COMBO PatchInvalido ${suffix()}`,
        700000,
        [
          {
            productId: fixture.productIds.muzzarella,
            sizeId: fixture.sizeIds.grande,
            crustId: fixture.crustIds.comun,
            quantity: 1,
          },
        ],
      );

      const res = await request(server)
        .patch(`/admin/combos/${comboId}`)
        .set(auth(adminToken))
        .send({
          items: [
            {
              productId: fixture.productIds.conGrupoMinMax,
              sizeId: fixture.sizeIds.grande,
              crustId: fixture.crustIds.comun,
              quantity: 1,
            },
          ],
        });

      expect(res.status).toBe(400);
    });

    it('no expone DELETE de combos', async () => {
      const comboId = await seedCombo(
        `TEST-COMBO NoDelete ${suffix()}`,
        500000,
        [
          {
            productId: fixture.productIds.muzzarella,
            sizeId: fixture.sizeIds.grande,
            crustId: fixture.crustIds.comun,
            quantity: 1,
          },
        ],
      );

      const res = await request(server)
        .delete(`/admin/combos/${comboId}`)
        .set(auth(adminToken));

      expect(res.status).toBe(404);
    });

    it('un cliente no puede tocar el ABM de combos', async () => {
      const customerToken = signToken(
        UserRole.CUSTOMER,
        'cliente-combos@gmail.com',
      );
      await request(server)
        .post('/admin/combos')
        .set(auth(customerToken))
        .send({})
        .expect(403);
    });

    it('un request sin token es 401, no 403', async () => {
      await request(server).post('/admin/combos').send({}).expect(401);
    });
  });
});
