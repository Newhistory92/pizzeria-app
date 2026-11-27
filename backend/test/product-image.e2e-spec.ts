import 'dotenv/config';
import http from 'node:http';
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
import {
  DRAIN_TIMEOUT_MS,
  registerUploadPlugins,
} from '../src/config/uploads-fastify';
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

  /**
   * Manda una request multipart que nunca termina de mandarse sola (nunca
   * se llama `req.end()`; se la deja escribiendo de a poco, "trickle",
   * hasta que el propio test la corta): si el servidor esperase a que ese
   * body termine sin ningún tope de tiempo/bytes, esta promesa jamás
   * resolvería sola. Sirve para probar que el drenaje de body sin leer
   * (`registerUploadPlugins`) está acotado, no esperando indefinidamente a
   * un cliente lento o que no termina nunca — y que ni siquiera se dispara
   * para una ruta que no es la de subida.
   */
  const postNeverEndingMultipart = (
    path: string,
  ): Promise<{ status: number; elapsedMs: number }> => {
    const address = server.address() as { port: number };
    const start = Date.now();

    return new Promise((resolvePromise) => {
      const boundary = '----jestNeverEndingBoundary';
      const req = http.request({
        host: '127.0.0.1',
        port: address.port,
        method: 'POST',
        path,
        headers: {
          'Content-Type': `multipart/form-data; boundary=${boundary}`,
        },
      });

      let settled = false;
      let capturedStatus: number | undefined;
      let trickle: NodeJS.Timeout;
      let safetyNet: NodeJS.Timeout;

      const finish = (status: number): void => {
        if (settled) return;
        settled = true;
        clearInterval(trickle);
        clearTimeout(safetyNet);
        // Por acá ya se leyó la respuesta entera (o ya hubo un error), así
        // que cerrar el socket del lado del cliente ahora es seguro — si no
        // se hace, Jest se queda con el handle abierto y `afterAll` nunca
        // llega a cerrar la app (keep-alive sin loro que lo cierre).
        req.destroy();
        resolvePromise({ status, elapsedMs: Date.now() - start });
      };

      req.on('response', (res) => {
        capturedStatus = res.statusCode;
        // Dejar de escribir apenas llegan los headers de la respuesta: una
        // vez que el servidor cerró del lado suyo (lo que puede pasar casi
        // enseguida después de responder, ver `drainUnreadUploadBody`),
        // seguir escribiendo en el socket tira un error de lado del cliente
        // que no tiene nada que ver con lo que este test verifica.
        clearInterval(trickle);
        res.resume();
        res.on('end', () => finish(capturedStatus ?? -1));
        res.on('error', () => finish(capturedStatus ?? -1));
      });
      // Si el servidor corta el socket (esperado, una vez que ya mandó la
      // respuesta y la cerró del lado suyo) antes de que el cliente llegue
      // a ver el `end` de arriba, no es una falla real si ya capturamos el
      // status — es sólo la conexión cerrándose como se espera.
      req.on('error', () => finish(capturedStatus ?? -1));

      req.write(
        `--${boundary}\r\n` +
          'Content-Disposition: form-data; name="file"; filename="x.bin"\r\n' +
          'Content-Type: application/octet-stream\r\n\r\n',
      );
      trickle = setInterval(() => {
        if (!settled) {
          req.write(Buffer.alloc(1024, 0x41));
        }
      }, 50);

      // Red de seguridad del test mismo: si por lo que sea el servidor no
      // contesta nunca, no dejar el test colgado para siempre — que falle
      // la aserción de status/tiempo en vez de timeotear la suite entera.
      safetyNet = setTimeout(() => finish(-2), 10000);
    });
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
    // Escucha en un puerto propio (en vez de depender de que supertest la
    // arranque sola en el primer `request(server)...`) porque los tests de
    // DoS más abajo necesitan el puerto de antemano para armar una request
    // HTTP cruda con `node:http`. `supertest` detecta que ya está
    // escuchando y reusa esta misma instancia.
    await new Promise<void>((resolveListen) => {
      server.listen(0, '127.0.0.1', resolveListen);
    });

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

  it('sirve el archivo subido con cache-control inmutable de un año', async () => {
    const productId = await seedProduct();

    const uploadRes = await request(server)
      .post(`/admin/products/${productId}/image`)
      .set(auth(adminToken))
      .attach('file', fixture('pizza.jpg'));
    expect(uploadRes.status).toBe(201);
    diskPathOf(uploadRes.body.imageUrl); // registra para limpieza
    diskPathOf(uploadRes.body.imageThumbUrl);

    const base = env.PUBLIC_BASE_URL.replace(/\/+$/, '');
    const relativeUrl = uploadRes.body.imageUrl.slice(base.length) as string;

    const getRes = await request(server).get(relativeUrl);
    expect(getRes.status).toBe(200);
    expect(getRes.headers['cache-control']).toBe(
      'public, max-age=31536000, immutable',
    );
  });

  // --- DoS: drenaje del body sin leer, acotado y sólo en la ruta de subida ---
  //
  // Antes de estos dos tests, el hook que drena el body multipart sin leer
  // (para no cortar la conexión en seco en vez de mandar el status real)
  // corría para CUALQUIER ruta con `Content-Type: multipart/*`, sin tope de
  // bytes ni de tiempo. Eso lo hacía explotable: un cliente sin autenticar
  // podía abrir muchas conexiones contra cualquier URL con un body lento o
  // que nunca termina y bloquear sockets indefinidamente sin nunca recibir
  // su 401/404. Los dos tests de abajo prueban exactamente eso — que ya no
  // pasa — mandando un body que literalmente nunca se termina de escribir
  // (nunca se llama a `req.end()`), así que si el servidor esperase sin
  // tope la respuesta jamás llegaría dentro del tiempo que se verifica acá.

  it('un multipart sin auth a una ruta que no existe responde rápido, no se cuelga', async () => {
    const { status, elapsedMs } = await postNeverEndingMultipart(
      '/esto-no-existe',
    );

    // Esta ruta no es la de subida: el hook de drenaje no debería ni
    // activarse, así que el 404 de Fastify llega casi al instante — muy
    // por debajo de `DRAIN_TIMEOUT_MS`, que es el tope que aplicaría si el
    // hook (por error) se disparara acá también.
    expect(status).toBe(404);
    expect(elapsedMs).toBeLessThan(DRAIN_TIMEOUT_MS);
  });

  it('una subida sin auth con body que nunca termina no se ingiere entero antes de responder', async () => {
    const productId = await seedProduct();

    const { status, elapsedMs } = await postNeverEndingMultipart(
      `/admin/products/${productId}/image`,
    );

    // Sin token: `RolesGuard` rechaza con 401 antes de que el handler
    // llegue a leer nada del body. El body nunca termina de mandarse solo
    // (ver `postNeverEndingMultipart`), así que si el drenaje no tuviera
    // tope de tiempo esta request jamás resolvería; que vuelva bien por
    // debajo del tope de la red de seguridad del test (10s) — y cerca del
    // tope real configurado, no mucho más — prueba que el tiempo de espera
    // está acotado, no abierto.
    expect(status).toBe(401);
    expect(elapsedMs).toBeLessThan(DRAIN_TIMEOUT_MS + 2000);
  });
});
