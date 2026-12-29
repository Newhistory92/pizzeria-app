import 'dotenv/config';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Test, TestingModule } from '@nestjs/testing';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import sharp from 'sharp';
import { AppModule } from '../src/app.module';
import { dataSource } from '../src/database/data-source';
import { loadEnv } from '../src/config/env';
import { registerUploadPlugins } from '../src/config/uploads-fastify';
import { UserRole } from '../src/modules/auth/entities/user.entity';
import {
  createCatalogFixture,
  CatalogFixture,
} from './fixtures/catalog-fixtures';

/**
 * Task 8 del plan de marketing: ABM admin de promociones, cupones y premios
 * de fidelidad (`PromotionsAdminController`), más el endpoint público
 * `GET /promotions/active` (`ActivePromotionsController`).
 *
 * Mismo patrón que `zones-admin.e2e-spec.ts`: `AppModule` real contra la
 * base real (nada se mockea — todo el controller es SQL crudo), tokens
 * firmados a mano (sin pasar por el flujo de login) para admin/staff/cliente.
 * Todas las filas sembradas (promociones, cupones, premios) llevan el
 * prefijo `TEST-PROMO-ADMIN-` y se borran en el `afterEach`.
 *
 * Los tests de premio reutilizan `createCatalogFixture` (mismo fixture que
 * `pricing.e2e-spec.ts`): `conGrupoMinMax` es el único producto con un grupo
 * de modificadores obligatorio propio (`min_select = 1`), y
 * `crustIds.sinPrecioParaGrande` no tiene fila en `crust_prices` para el
 * tamaño `grande` — exactamente los dos casos de rechazo que pide el brief.
 */
describe('ABM admin de promociones, cupones y premios (e2e)', () => {
  let app: NestFastifyApplication;
  let server: ReturnType<NestFastifyApplication['getHttpServer']>;
  let env: ReturnType<typeof loadEnv>;
  let fixture: CatalogFixture;

  let adminToken: string;
  let staffToken: string;
  let clientToken: string;

  let imageFixturesDir: string;
  let bannerImagePath: string;
  const writtenUploadFiles: string[] = [];

  /** Convierte una `imageUrl`/`imageThumbUrl` devuelta por la API en su ruta en disco. */
  const diskPathOf = (url: string): string => {
    const base = `${env.PUBLIC_BASE_URL.replace(/\/+$/, '')}/uploads/`;
    const filename = url.slice(base.length);
    const path = join(resolve(env.UPLOADS_DIR), filename);
    writtenUploadFiles.push(path);
    return path;
  };

  const PREFIX = 'TEST-PROMO-ADMIN-';
  const randomKey = (): string => Math.random().toString(36).slice(2, 10);
  const uniqueName = (): string => `${PREFIX}${randomKey()}`;

  const auth = (token: string): Record<string, string> => ({
    Authorization: `Bearer ${token}`,
  });

  const signStaffToken = (role: UserRole, email: string): string =>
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

  /** Payload mínimo válido de promoción, con overrides puntuales por test. */
  const promotionPayload = (
    overrides: Record<string, unknown> = {},
  ): Record<string, unknown> => ({
    name: uniqueName(),
    discountType: 'percent',
    discountPercent: 10,
    daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
    startTime: '00:00',
    endTime: '23:59',
    ...overrides,
  });

  const couponPayload = (
    overrides: Record<string, unknown> = {},
  ): Record<string, unknown> => ({
    code: `TPA${randomKey()}`.toUpperCase(),
    discountType: 'fixed',
    discountAmountCents: 50000,
    ...overrides,
  });

  const rewardPayload = (
    overrides: Record<string, unknown> = {},
  ): Record<string, unknown> => ({
    name: uniqueName(),
    stampsRequired: 5,
    description: 'premio de prueba',
    ...overrides,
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
    // Requerido para `POST /promotions-admin/promotions/:id/image`
    // (multipart, ver el describe "banner de imagen" más abajo) — mismo
    // registro que hace `main.ts` en producción.
    await registerUploadPlugins(app);
    await app.getHttpAdapter().getInstance().ready();
    server = app.getHttpServer();

    await dataSource.initialize();

    fixture = await createCatalogFixture(dataSource);

    imageFixturesDir = await mkdtemp(join(tmpdir(), 'promo-image-fixtures-'));
    bannerImagePath = join(imageFixturesDir, 'banner.jpg');
    await sharp({
      create: {
        width: 1600,
        height: 900,
        channels: 3,
        background: { r: 160, g: 16, b: 5 },
      },
    })
      .jpeg()
      .toFile(bannerImagePath);

    await seedStaffEmail('admin-promo-abm@pizzeria.com', 'admin');
    await seedStaffEmail('mostrador-promo-abm@pizzeria.com', 'staff');

    adminToken = signStaffToken(UserRole.ADMIN, 'admin-promo-abm@pizzeria.com');
    staffToken = signStaffToken(UserRole.STAFF, 'mostrador-promo-abm@pizzeria.com');
    clientToken = jwt.sign(
      { sub: 'cliente-promo-abm', email: 'cliente-promo-abm@test.com', role: UserRole.CUSTOMER },
      env.JWT_SECRET,
      { expiresIn: '1h' },
    );
  });

  afterEach(async () => {
    await dataSource.query(`delete from promotions where name like $1`, [
      `${PREFIX}%`,
    ]);
    await dataSource.query(`delete from coupons where code like 'TPA%'`);
    await dataSource.query(`delete from loyalty_rewards where name like $1`, [
      `${PREFIX}%`,
    ]);
    for (const path of writtenUploadFiles) {
      await rm(path, { force: true }).catch(() => undefined);
    }
    writtenUploadFiles.length = 0;
  });

  afterAll(async () => {
    await fixture.cleanUp();
    await rm(imageFixturesDir, { recursive: true, force: true });
    await dataSource.query(
      `delete from staff_allowed_emails where email in
       ('admin-promo-abm@pizzeria.com', 'mostrador-promo-abm@pizzeria.com')`,
    );
    await dataSource.destroy();
    await app.close();
  });

  describe('promociones', () => {
    it('crea, lista y desactiva una promoción', async () => {
      const createRes = await request(server)
        .post('/promotions-admin/promotions')
        .set(auth(adminToken))
        .send(promotionPayload())
        .expect(201);
      expect(createRes.body.active).toBe(true);
      const id = createRes.body.id;

      const listRes = await request(server)
        .get('/promotions-admin/promotions')
        .set(auth(adminToken))
        .expect(200);
      expect(
        listRes.body.some(
          (p: { id: string; active: boolean }) => p.id === id && p.active === true,
        ),
      ).toBe(true);

      const patchRes = await request(server)
        .patch(`/promotions-admin/promotions/${id}`)
        .set(auth(adminToken))
        .send({ active: false })
        .expect(200);
      expect(patchRes.body.active).toBe(false);

      const getRes = await request(server)
        .get(`/promotions-admin/promotions/${id}`)
        .set(auth(adminToken))
        .expect(200);
      expect(getRes.body.active).toBe(false);
    });

    it('permite atar la promoción a un producto, y PATCH con null la desata', async () => {
      const createRes = await request(server)
        .post('/promotions-admin/promotions')
        .set(auth(adminToken))
        .send(promotionPayload({ productId: fixture.productIds.napolitana }))
        .expect(201);
      expect(createRes.body.productId).toBe(fixture.productIds.napolitana);

      const patchRes = await request(server)
        .patch(`/promotions-admin/promotions/${createRes.body.id}`)
        .set(auth(adminToken))
        .send({ productId: null })
        .expect(200);
      expect(patchRes.body.productId).toBeNull();
    });

    it('rechaza atar la promoción a un producto inexistente', async () => {
      const res = await request(server)
        .post('/promotions-admin/promotions')
        .set(auth(adminToken))
        .send(promotionPayload({ productId: '00000000-0000-0000-0000-000000000000' }));
      expect(res.status).toBe(400);
    });

    it('rechaza las combinaciones inválidas de tipo y valor', async () => {
      const percentSinPercent = await request(server)
        .post('/promotions-admin/promotions')
        .set(auth(adminToken))
        .send(
          promotionPayload({ discountType: 'percent', discountPercent: undefined }),
        );
      expect(percentSinPercent.status).toBe(400);

      const fixedConPercent = await request(server)
        .post('/promotions-admin/promotions')
        .set(auth(adminToken))
        .send(
          promotionPayload({
            discountType: 'fixed',
            discountPercent: 10,
            discountAmountCents: 10000,
          }),
        );
      expect(fixedConPercent.status).toBe(400);

      const freeDeliveryConMonto = await request(server)
        .post('/promotions-admin/promotions')
        .set(auth(adminToken))
        .send(
          promotionPayload({
            discountType: 'free_delivery',
            discountPercent: undefined,
            discountAmountCents: 10000,
          }),
        );
      expect(freeDeliveryConMonto.status).toBe(400);
    });

    it('rechaza days_of_week vacío, fuera de rango o con repetidos', async () => {
      const vacio = await request(server)
        .post('/promotions-admin/promotions')
        .set(auth(adminToken))
        .send(promotionPayload({ daysOfWeek: [] }));
      expect(vacio.status).toBe(400);

      const fueraDeRango = await request(server)
        .post('/promotions-admin/promotions')
        .set(auth(adminToken))
        .send(promotionPayload({ daysOfWeek: [0, 7] }));
      expect(fueraDeRango.status).toBe(400);

      const repetidos = await request(server)
        .post('/promotions-admin/promotions')
        .set(auth(adminToken))
        .send(promotionPayload({ daysOfWeek: [1, 1, 2] }));
      expect(repetidos.status).toBe(400);
    });

    it('rechaza horas mal formadas y start_time igual a end_time', async () => {
      const malFormada = await request(server)
        .post('/promotions-admin/promotions')
        .set(auth(adminToken))
        .send(promotionPayload({ startTime: '9:00', endTime: '18:00' }));
      expect(malFormada.status).toBe(400);

      const iguales = await request(server)
        .post('/promotions-admin/promotions')
        .set(auth(adminToken))
        .send(promotionPayload({ startTime: '10:00', endTime: '10:00' }));
      expect(iguales.status).toBe(400);
    });

    it('acepta una franja que cruza medianoche', async () => {
      const res = await request(server)
        .post('/promotions-admin/promotions')
        .set(auth(adminToken))
        .send(promotionPayload({ startTime: '22:00', endTime: '02:00' }));
      expect(res.status).toBe(201);
    });
  });

  describe('banner de imagen', () => {
    const createPromotion = async (): Promise<string> => {
      const res = await request(server)
        .post('/promotions-admin/promotions')
        .set(auth(adminToken))
        .send(promotionPayload())
        .expect(201);
      return res.body.id;
    };

    it('sube la foto, guarda dos tamaños en WebP y los deja en la promoción', async () => {
      const id = await createPromotion();

      const res = await request(server)
        .post(`/promotions-admin/promotions/${id}/image`)
        .set(auth(adminToken))
        .attach('file', bannerImagePath);

      expect(res.status).toBe(201);
      expect(res.body.imageUrl).toMatch(/\.webp$/);
      expect(res.body.imageThumbUrl).toMatch(/\.webp$/);
      diskPathOf(res.body.imageUrl);
      diskPathOf(res.body.imageThumbUrl);

      const getRes = await request(server)
        .get(`/promotions-admin/promotions/${id}`)
        .set(auth(adminToken))
        .expect(200);
      expect(getRes.body.imageUrl).toBe(res.body.imageUrl);
      expect(getRes.body.imageThumbUrl).toBe(res.body.imageThumbUrl);
    });

    it('una promoción sin foto cargada trae imageUrl/imageThumbUrl en null', async () => {
      const id = await createPromotion();

      const getRes = await request(server)
        .get(`/promotions-admin/promotions/${id}`)
        .set(auth(adminToken))
        .expect(200);
      expect(getRes.body.imageUrl).toBeNull();
      expect(getRes.body.imageThumbUrl).toBeNull();
    });

    it('rechaza un archivo que no es imagen', async () => {
      const id = await createPromotion();

      const res = await request(server)
        .post(`/promotions-admin/promotions/${id}/image`)
        .set(auth(adminToken))
        .attach('file', Buffer.from('esto no es una imagen'), 'no-es-imagen.txt');

      expect(res.status).toBe(400);
    });

    it('staff no puede subir la foto del banner (todo el ABM es admin-only)', async () => {
      const id = await createPromotion();

      await request(server)
        .post(`/promotions-admin/promotions/${id}/image`)
        .set(auth(staffToken))
        .attach('file', bannerImagePath)
        .expect(403);
    });

    it('404 si la promoción no existe', async () => {
      await request(server)
        .post(`/promotions-admin/promotions/00000000-0000-0000-0000-000000000000/image`)
        .set(auth(adminToken))
        .attach('file', bannerImagePath)
        .expect(404);
    });

    it('PATCH con imageUrl/imageThumbUrl en null quita la foto', async () => {
      const id = await createPromotion();
      await request(server)
        .post(`/promotions-admin/promotions/${id}/image`)
        .set(auth(adminToken))
        .attach('file', bannerImagePath)
        .expect(201)
        .then((res) => {
          diskPathOf(res.body.imageUrl);
          diskPathOf(res.body.imageThumbUrl);
        });

      const patchRes = await request(server)
        .patch(`/promotions-admin/promotions/${id}`)
        .set(auth(adminToken))
        .send({ imageUrl: null, imageThumbUrl: null })
        .expect(200);
      expect(patchRes.body.imageUrl).toBeNull();
      expect(patchRes.body.imageThumbUrl).toBeNull();
    });

    it('PATCH rechaza mandar una URL a mano en imageUrl', async () => {
      const id = await createPromotion();
      await request(server)
        .patch(`/promotions-admin/promotions/${id}`)
        .set(auth(adminToken))
        .send({ imageUrl: 'https://evil.example.com/x.png' })
        .expect(400);
    });
  });

  describe('cupones', () => {
    it('rechaza un código de cupón duplicado', async () => {
      const payload = couponPayload();
      const first = await request(server)
        .post('/promotions-admin/coupons')
        .set(auth(adminToken))
        .send(payload)
        .expect(201);
      expect(first.body.code).toBe(payload.code);

      const second = await request(server)
        .post('/promotions-admin/coupons')
        .set(auth(adminToken))
        .send({ ...payload, code: (payload.code as string).toLowerCase() });
      expect(second.status).toBe(409);
    });

    it('un PATCH vacío es 400', async () => {
      const created = await request(server)
        .post('/promotions-admin/coupons')
        .set(auth(adminToken))
        .send(couponPayload())
        .expect(201);

      const res = await request(server)
        .patch(`/promotions-admin/coupons/${created.body.id}`)
        .set(auth(adminToken))
        .send({});
      expect(res.status).toBe(400);
    });
  });

  describe('premios de fidelidad', () => {
    it('rechaza un premio cuyo producto tiene modificadores obligatorios', async () => {
      const res = await request(server)
        .post('/promotions-admin/rewards')
        .set(auth(adminToken))
        .send(
          rewardPayload({
            productId: fixture.productIds.conGrupoMinMax,
            sizeId: fixture.sizeIds.grande,
            crustId: fixture.crustIds.comun,
          }),
        );
      expect(res.status).toBe(400);
    });

    it('rechaza un premio sin precio para ese par masa/tamaño', async () => {
      const res = await request(server)
        .post('/promotions-admin/rewards')
        .set(auth(adminToken))
        .send(
          rewardPayload({
            productId: fixture.productIds.napolitana,
            sizeId: fixture.sizeIds.grande,
            crustId: fixture.crustIds.sinPrecioParaGrande,
          }),
        );
      expect(res.status).toBe(400);
    });

    it('crea un premio válido', async () => {
      const res = await request(server)
        .post('/promotions-admin/rewards')
        .set(auth(adminToken))
        .send(
          rewardPayload({
            productId: fixture.productIds.napolitana,
            sizeId: fixture.sizeIds.grande,
            crustId: fixture.crustIds.comun,
          }),
        );
      expect(res.status).toBe(201);
      expect(res.body.active).toBe(true);
    });
  });

  it('no expone DELETE en ninguno de los tres ABM', async () => {
    const dummyId = '00000000-0000-0000-0000-000000000000';
    const promoRes = await request(server)
      .delete(`/promotions-admin/promotions/${dummyId}`)
      .set(auth(adminToken));
    expect(promoRes.status).toBe(404);

    const couponRes = await request(server)
      .delete(`/promotions-admin/coupons/${dummyId}`)
      .set(auth(adminToken));
    expect(couponRes.status).toBe(404);

    const rewardRes = await request(server)
      .delete(`/promotions-admin/rewards/${dummyId}`)
      .set(auth(adminToken));
    expect(rewardRes.status).toBe(404);
  });

  it('rechaza a staff y a cliente en todo el ABM', async () => {
    const staffRes = await request(server)
      .post('/promotions-admin/promotions')
      .set(auth(staffToken))
      .send(promotionPayload());
    expect(staffRes.status).toBe(403);

    const clientRes = await request(server)
      .post('/promotions-admin/promotions')
      .set(auth(clientToken))
      .send(promotionPayload());
    expect(clientRes.status).toBe(403);

    await request(server)
      .get('/promotions-admin/coupons')
      .set(auth(staffToken))
      .expect(403);
    await request(server)
      .get('/promotions-admin/rewards')
      .set(auth(clientToken))
      .expect(403);
  });

  describe('GET /promotions/active', () => {
    it('devuelve las vigentes sin token (Task 2 de la app móvil: pre-login)', async () => {
      const res = await request(server)
        .get('/promotions/active')
        .set(auth(clientToken));
      expect(res.status).toBe(200);
      expect(Array.isArray(res.body)).toBe(true);

      const unauthRes = await request(server).get('/promotions/active');
      expect(unauthRes.status).toBe(200);
      expect(Array.isArray(unauthRes.body)).toBe(true);
    });
  });
});
