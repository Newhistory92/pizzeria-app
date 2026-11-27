import type { IncomingMessage, ServerResponse } from 'node:http';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import fastifyMultipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { loadEnv } from './env';

/** Límite de subida de una foto de producto (Task 10): 8 MB, en bytes. */
export const MAX_PRODUCT_IMAGE_BYTES = 8 * 1024 * 1024;

/** Un año en milisegundos, para el `Cache-Control` de los archivos servidos. */
const ONE_YEAR_MS = 365 * 24 * 60 * 60 * 1000;

/**
 * El único patrón de ruta al que aplica el drenaje de body sin leer (ver
 * más abajo). Tiene que coincidir exactamente con `request.routeOptions.url`
 * tal como Fastify la resuelve para `CatalogAdminController` — verificado
 * explícitamente (no asumido) imprimiéndola en un request real.
 */
const UPLOAD_ROUTE_URL = '/admin/products/:id/image';

/**
 * Tope de bytes a drenar de una request a la ruta de subida que nunca llega
 * al handler (401/403 antes de `request.file()`, o 413 donde busboy ya
 * truncó pero puede quedar algo de framing sin leer). Un poco más que el
 * límite real del archivo (8 MB) para no cortar de más en el caso legítimo
 * de un 413 por un archivo apenas más grande, pero sigue siendo un tope
 * duro: nunca se lee un body indefinidamente grande.
 */
const DRAIN_BYTE_CAP = MAX_PRODUCT_IMAGE_BYTES + 1024 * 1024;

/** Tope de tiempo para el mismo drenaje — un cliente lento/que no termina
 * nunca de mandar el body no puede dejar la conexión esperando para siempre.
 * Exportado para que los tests puedan armar su propio tope (holgado) a
 * partir del valor real, en vez de inventar un número aparte. */
export const DRAIN_TIMEOUT_MS = 3000;

/**
 * Registra en la instancia de Fastify los plugins que necesita la subida de
 * fotos de producto (Task 10):
 *
 * - `@fastify/multipart`, con el límite de 8 MB aplicado por la propia
 *   librería mientras lee el stream de la parte `file` (no un chequeo
 *   manual después de bufferizar el archivo entero en memoria). Además de
 *   `fileSize`/`files`, se acotan los límites que busboy deja sin tope por
 *   default (`fields`, `fieldSize`, `parts`, `headerPairs`): este endpoint
 *   no necesita ningún campo de texto, así que no hay motivo para permitir
 *   que alguien empuje memoria sin límite a través de ellos antes (o en vez)
 *   de la parte `file` que sí está acotada.
 * - `@fastify/static`, sirviendo `UPLOADS_DIR` bajo el prefijo `/uploads/`
 *   con cache larga (`Cache-Control: public, max-age=31536000, immutable`):
 *   como el nombre de archivo es un uuid nuevo por subida, una foto nueva
 *   siempre cae en una URL nueva y no hace falta invalidar nada.
 * - Un hook `onSend` que drena el body multipart sin leer de la *única*
 *   ruta de subida cuando la respuesta se manda sin haber llegado a leerlo
 *   (ver `drainUnreadUploadBody` para el por qué y los topes).
 *
 * Se llama tanto desde `main.ts` (proceso real) como desde los tests e2e
 * que ejercitan el endpoint de subida, porque cada uno crea su propia
 * instancia de la app Nest/Fastify.
 */
export async function registerUploadPlugins(
  app: NestFastifyApplication,
): Promise<void> {
  const env = loadEnv();
  const uploadsDir = resolve(env.UPLOADS_DIR);
  await mkdir(uploadsDir, { recursive: true });

  await app.register(fastifyMultipart, {
    limits: {
      fileSize: MAX_PRODUCT_IMAGE_BYTES,
      files: 1,
      // Sin campos de texto: cualquiera que llegue se descarta apenas
      // empieza (0), y si algo se cuela antes de que el límite de arriba
      // aplique, su valor queda acotado a un par de bytes, no al 1 MB que
      // busboy permite por default.
      fields: 0,
      fieldSize: 1024,
      // 1 parte para el archivo + 1 de margen; nunca un formulario con
      // partes ilimitadas.
      parts: 2,
      headerPairs: 100,
    },
  });

  // `@fastify/multipart` nunca lee el stream del body por su cuenta: queda
  // en pausa hasta que el handler llama `request.file()`. Si algo corta la
  // request ANTES de eso — típicamente `RolesGuard` rechazando con 403/401
  // antes de que el handler se ejecute, o el propio handler tirando 413 sin
  // haber agotado el stream — el body multipart (enviado chunked, porque el
  // cliente no conoce el tamaño final de antemano) queda sin leer en el
  // socket, y si la respuesta se manda sin drenarlo primero el cliente ve la
  // conexión cortada (`ECONNRESET`) en vez del status que el servidor en
  // realidad mandó. Confirmado con un repro mínimo (fastify + supertest
  // `.attach()`, sin Nest de por medio): sólo esperar a que el stream
  // termine antes de responder lo arregla.
  //
  // Esto NO puede ser un hook sin acotar ni aplicado a cualquier ruta:
  // - Acotado a `UPLOAD_ROUTE_URL`: un hook a nivel de servidor que mirara
  //   sólo el `Content-Type` drenaría CUALQUIER request multipart a
  //   CUALQUIER ruta (incluida una 404, o cualquier endpoint sin relación),
  //   dejando a un cliente sin autenticar bloquear sockets indefinidamente
  //   con un body lento/interminable contra una URL cualquiera.
  // - Acotado en bytes y tiempo (`DRAIN_BYTE_CAP`/`DRAIN_TIMEOUT_MS`): sin
  //   esto, ni siquiera limitado a esta ruta sería seguro — un body que
  //   nunca termina de llegar (o uno genuinamente enorme) deja la espera
  //   colgada para siempre, o lee de más antes de responder el 413.
  //
  // El hook tiene que ser `onSend`, no `onError`: Nest resuelve sus propias
  // excepciones (ej. `RolesGuard` tirando 403) llamando directamente a los
  // métodos de `reply` desde su `ExceptionsHandler`, sin pasar por el
  // pipeline de errores nativo de Fastify, así que un `onError` nunca llega
  // a dispararse para ese camino. `onSend` sí corre para cualquier
  // respuesta — la haya armado Nest o Fastify — justo antes de escribirla
  // al socket, y Fastify espera a que la promesa resuelva antes de seguir.
  app.getHttpAdapter()
    .getInstance()
    .addHook('onSend', async (request, reply, payload) => {
      const isUploadRoute = request.routeOptions?.url === UPLOAD_ROUTE_URL;
      if (isUploadRoute && request.isMultipart?.() && !request.raw.readableEnded) {
        await drainUnreadUploadBody(request.raw, reply.raw);
      }
      return payload;
    });

  await app.register(fastifyStatic, {
    root: uploadsDir,
    prefix: '/uploads/',
    cacheControl: true,
    maxAge: ONE_YEAR_MS,
    immutable: true,
  });
}

/**
 * Drena (descarta) lo que quede sin leer del body de una request, para que
 * la conexión pueda cerrarse limpio en vez de cortarse en seco. Acotado en
 * dos ejes independientes, cualquiera de los dos corta la espera:
 *
 * - Bytes: `DRAIN_BYTE_CAP` — nunca se lee más que eso, sin importar cuánto
 *   declare el cliente ni cuánto siga mandando.
 * - Tiempo: `DRAIN_TIMEOUT_MS` — un cliente que manda datos de a poco
 *   (trickle) para no superar nunca el tope de bytes tampoco puede
 *   mantener la espera abierta para siempre.
 *
 * Si cualquiera de los dos topes se alcanza antes de que el body termine
 * solo, se deja de esperar, se fuerza `Connection: close` (para que el
 * socket no se reuse) y se lo destruye explícitamente apenas la respuesta
 * termina de mandarse — no antes, para no cortar la respuesta misma.
 */
async function drainUnreadUploadBody(
  raw: IncomingMessage,
  rawReply: ServerResponse,
): Promise<void> {
  let bytesRead = 0;
  let exceededCap = false;

  await new Promise<void>((done) => {
    let settled = false;
    const finish = (exceeded: boolean): void => {
      if (settled) return;
      settled = true;
      exceededCap = exceeded;
      clearTimeout(timer);
      raw.removeListener('data', onData);
      raw.removeListener('end', onEnd);
      raw.removeListener('close', onEnd);
      raw.removeListener('error', onEnd);
      done();
    };

    const onData = (chunk: Buffer): void => {
      bytesRead += chunk.length;
      if (bytesRead > DRAIN_BYTE_CAP) {
        finish(true);
      }
    };
    const onEnd = (): void => finish(false);

    const timer = setTimeout(() => finish(true), DRAIN_TIMEOUT_MS);

    raw.on('data', onData);
    raw.once('end', onEnd);
    raw.once('close', onEnd);
    raw.once('error', onEnd);
    raw.resume();
  });

  if (exceededCap) {
    rawReply.setHeader('Connection', 'close');
    // `finish` sólo quiere decir que Node ya le pasó los bytes de la
    // respuesta al socket, no que ya salieron del todo — destruir el
    // socket en el mismo tick puede ganarle de mano a esa escritura y el
    // cliente recibe un reset en vez de la respuesta completa que el
    // servidor sí llegó a mandar. `setImmediate` deja que el loop de
    // eventos termine de volcarla antes de cerrar.
    rawReply.once('finish', () => {
      setImmediate(() => raw.destroy());
    });
  }
}
