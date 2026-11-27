import 'dotenv/config';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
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

describe('Subida de fotos de producto (e2e)', () => {
  let app: NestFastifyApplication;
  let server: ReturnType<NestFastifyApplication['getHttpServer']>;
  let env: ReturnType<typeof loadEnv>;

  let adminToken: string;
  let staffToken: string;

  let tmpDir: string;
  const fixturePaths = new Map<string, string>();

  const seededProductIds: string[] = [];
  const seededCategoryIds: string[] = [];
  const writtenUploadFiles: string[] = [];

  /** Header `Authorization: Bearer <token>` para supertest. */
  const auth = (token: string): Record<string, string> => ({
    Authorization: `Bearer ${token}`,
  });

  /** Firma un JWT igual que `AuthService.issueAccessToken`, sin pasar por Google. */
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

  const seedCategory = async (): Promise<string> => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const [row] = await dataSource.query(
      `insert into categories (name) values ($1) returning id`,
      [`Categoria foto test ${suffix}`],
    );
    seededCategoryIds.push(row.id);
    return row.id;
  };

  const seedProduct = async (): Promise<string> => {
    const categoryId = await seedCategory();
    const [row] = await dataSource.query(
      `insert into products (category_id, name) values ($1, $2) returning id`,
      [categoryId, 'Pizza foto test'],
    );
    seededProductIds.push(row.id);
    return row.id;
  };

  /** Ruta absoluta de una de las fixtures generadas en `beforeAll`. */
  const fixture = (name: string): string => {
    const path = fixturePaths.get(name);
    if (!path) {
      throw new Error(`fixture desconocida: ${name}`);
    }
    return path;
  };

  /** Convierte una `imageUrl`/`imageThumbUrl` devuelta por la API en su ruta en disco. */
  const diskPathOf = (url: string): string => {
    const base = `${env.PUBLIC_BASE_URL.replace(/\/+$/, '')}/uploads/`;
    if (!url.startsWith(base)) {
      throw new Error(`URL inesperada, no cae bajo /uploads/: ${url}`);
    }
    const filename = url.slice(base.length);
    const path = join(resolve(env.UPLOADS_DIR), filename);
    writtenUploadFiles.push(path);
    return path;
  };

  const widthOf = async (filePath: string): Promise<number | undefined> => {
    const metadata = await sharp(filePath).metadata();
    return metadata.width;
  };

  beforeAll(async () => {
    env = loadEnv();

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter(),
    );
    await app.init();
    await registerUploadPlugins(app);
    await app.getHttpAdapter().getInstance().ready();
    server = app.getHttpServer();

    await dataSource.initialize();

    await seedStaffEmail('admin-foto@pizzeria.com', 'admin');
    await seedStaffEmail('mostrador-foto@pizzeria.com', 'staff');

    adminToken = signToken(UserRole.ADMIN, 'admin-foto@pizzeria.com');
    staffToken = signToken(UserRole.STAFF, 'mostrador-foto@pizzeria.com');

    // Fixtures reales: una imagen JPEG válida (más ancha que los dos
    // tamaños de salida, para que el resize achique en vez de agrandar), un
    // archivo que NO es una imagen (texto plano con extensión .pdf, para
    // probar que la extensión/Content-Type no importan) y un archivo
    // válido-por-tamaño pero que supera el límite de 8 MB. Se generan en un
    // tmpdir en vez de commitearse al repo porque "enorme.jpg" sólo tiene
    // sentido como bytes descartables.
    tmpDir = await mkdtemp(join(tmpdir(), 'product-image-fixtures-'));

    const pizzaPath = join(tmpDir, 'pizza.jpg');
    await sharp({
      create: {
        width: 1600,
        height: 1600,
        channels: 3,
        background: { r: 200, g: 70, b: 40 },
      },
    })
      .jpeg()
      .toFile(pizzaPath);
    fixturePaths.set('pizza.jpg', pizzaPath);

    const maliciosoPath = join(tmpDir, 'malicioso.pdf');
    await writeFile(
      maliciosoPath,
      'esto no es un PDF ni una imagen, es texto plano.\n'.repeat(100),
    );
    fixturePaths.set('malicioso.pdf', maliciosoPath);

    const enormePath = join(tmpDir, 'enorme.jpg');
    // 9 MB: no importa que el contenido no sea una imagen válida — el
    // límite de multipart tiene que rechazarlo por tamaño antes de que
    // nadie intente decodificarlo.
    await writeFile(enormePath, Buffer.alloc(9 * 1024 * 1024, 0xff));
    fixturePaths.set('enorme.jpg', enormePath);
  });

  afterEach(async () => {
    for (const path of writtenUploadFiles) {
      // En Windows puede quedar un lock transitorio sobre el archivo que
      // se acaba de leer (ej. en `widthOf`) — un `unlink` inmediato puede
      // pegar un EBUSY. No es relevante para lo que el test verifica
      // (sólo limpieza de un archivo de prueba, y `UPLOADS_DIR` está en
      // `.gitignore`), así que no hacemos fallar el test por esto.
      await rm(path, { force: true }).catch(() => undefined);
    }
    writtenUploadFiles.length = 0;

    if (seededProductIds.length > 0) {
      await dataSource.query(`delete from products where id = any($1)`, [
        seededProductIds,
      ]);
      seededProductIds.length = 0;
    }
    if (seededCategoryIds.length > 0) {
      await dataSource.query(`delete from categories where id = any($1)`, [
        seededCategoryIds,
      ]);
      seededCategoryIds.length = 0;
    }
  });

  afterAll(async () => {
    await rm(tmpDir, { recursive: true, force: true });
    await dataSource.query(
      `delete from staff_allowed_emails where email in
       ('admin-foto@pizzeria.com', 'mostrador-foto@pizzeria.com')`,
    );
    await dataSource.destroy();
    await app.close();
  });

  it('guarda dos tamaños en WebP y devuelve ambas URLs', async () => {
    const productId = await seedProduct();

    const res = await request(server)
      .post(`/admin/products/${productId}/image`)
      .set(auth(adminToken))
      .attach('file', fixture('pizza.jpg'));

    expect(res.status).toBe(201);
    expect(res.body.imageUrl).toMatch(/\.webp$/);
    expect(res.body.imageThumbUrl).toMatch(/\.webp$/);
    expect(await widthOf(diskPathOf(res.body.imageUrl))).toBe(1200);
    expect(await widthOf(diskPathOf(res.body.imageThumbUrl))).toBe(600);

    const row = await dataSource.query(
      `select image_url, image_thumb_url from products where id = $1`,
      [productId],
    );
    expect(row[0].image_url).toBe(res.body.imageUrl);
    expect(row[0].image_thumb_url).toBe(res.body.imageThumbUrl);
  });

  it('rechaza un archivo que no es imagen', async () => {
    const productId = await seedProduct();

    const res = await request(server)
      .post(`/admin/products/${productId}/image`)
      .set(auth(adminToken))
      .attach('file', fixture('malicioso.pdf'));

    expect(res.status).toBe(400);
  });

  it('rechaza una imagen más grande que el límite', async () => {
    const productId = await seedProduct();

    const res = await request(server)
      .post(`/admin/products/${productId}/image`)
      .set(auth(adminToken))
      .attach('file', fixture('enorme.jpg'));

    expect(res.status).toBe(413);
  });

  it('staff no puede subir fotos', async () => {
    const productId = await seedProduct();

    await request(server)
      .post(`/admin/products/${productId}/image`)
      .set(auth(staffToken))
      .attach('file', fixture('pizza.jpg'))
      .expect(403);
  });
});
