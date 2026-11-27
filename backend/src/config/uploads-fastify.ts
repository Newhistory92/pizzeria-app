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
 * Registra en la instancia de Fastify los plugins que necesita la subida de
 * fotos de producto (Task 10):
 *
 * - `@fastify/multipart`, con el límite de 8 MB aplicado por la propia
 *   librería mientras lee el stream de la parte `file` (no un chequeo
 *   manual después de bufferizar el archivo entero en memoria: al llegar al
 *   límite, busboy trunca el stream y `part.toBuffer()` tira
 *   `RequestFileTooLargeError`, que Nest traduce a 413 porque el error ya
 *   trae `statusCode`/`message`).
 * - `@fastify/static`, sirviendo `UPLOADS_DIR` bajo el prefijo `/uploads/`
 *   con cache larga (`Cache-Control: public, max-age=31536000, immutable`):
 *   como el nombre de archivo es un uuid nuevo por subida, una foto nueva
 *   siempre cae en una URL nueva y no hace falta invalidar nada.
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
    limits: { fileSize: MAX_PRODUCT_IMAGE_BYTES, files: 1 },
  });

  // `@fastify/multipart` nunca lee el stream del body por su cuenta: queda
  // en pausa hasta que el handler llama `request.file()`. Si algo corta la
  // request ANTES de eso — típicamente `RolesGuard` rechazando con 403/401
  // antes de que el handler se ejecute — el body multipart (enviado
  // chunked, porque el cliente no conoce el tamaño final de antemano) queda
  // sin leer en el socket, y si la respuesta se manda sin drenarlo primero
  // el cliente ve la conexión cortada (`ECONNRESET`) en vez del 403/401 que
  // el servidor en realidad mandó. Confirmado con un repro mínimo (fastify +
  // supertest `.attach()`, sin Nest de por medio): sólo esperar a que el
  // stream termine antes de responder lo arregla.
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
    .addHook('onSend', async (request, _reply, payload) => {
      if (request.isMultipart?.() && !request.raw.readableEnded) {
        await new Promise<void>((done) => {
          request.raw.resume();
          request.raw.once('end', done);
          request.raw.once('close', done);
          request.raw.once('error', done);
        });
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
