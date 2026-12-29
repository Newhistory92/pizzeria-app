import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { BadRequestException, Injectable } from '@nestjs/common';
import sharp from 'sharp';
import { loadEnv } from '../../config/env';

/** Ancho (px) de la imagen de detalle. */
const DETAIL_WIDTH_PX = 1200;
/** Ancho (px) de la imagen de tarjeta/listado. */
const CARD_WIDTH_PX = 600;
/**
 * Tope de megapíxeles de entrada que `sharp` acepta decodificar. El default
 * de `sharp` (~268 MP) deja pasar un archivo chico (ej. un PNG/WebP de pocos
 * KB puede declarar dimensiones como 20000x20000) cuya decodificación
 * ocupa ~1 GB de RAM — una bomba de descompresión. 50 MP sigue siendo mucho
 * más que cualquier foto de producto real (una foto de 8000x6000 de un
 * celular son 48 MP) y descarta ese caso con un 400, no con el proceso
 * quedándose sin memoria.
 */
const MAX_INPUT_PIXELS = 50_000_000;

export interface StoredProductImage {
  imageUrl: string;
  imageThumbUrl: string;
}

/**
 * Procesa y guarda la foto de un producto en dos tamaños WebP (detalle
 * 1200px de ancho, tarjeta 600px).
 *
 * **Almacenamiento:** en disco (`UPLOADS_DIR`) si no hay variables `R2_*`
 * configuradas (desarrollo local); en un bucket de Cloudflare R2 si las
 * cuatro están presentes (producción — el disco de Render es efímero entre
 * despliegues). Ver `loadEnv` para el chequeo de que el grupo esté completo.
 *
 * **Seguridad (Task 10, sensible — subida de archivos):**
 * - El tipo de archivo lo determina `sharp` decodificando el contenido
 *   real; nunca se confía en el `Content-Type` que manda el cliente ni en
 *   la extensión del nombre que subió. Si `sharp` no logra decodificarlo
 *   (no es una imagen válida), se traduce a un 400 — nunca un 500 genérico.
 * - El nombre en disco es siempre un uuid generado en el servidor
 *   (`randomUUID()`). El nombre que subió el cliente NUNCA participa en la
 *   ruta final, ni siquiera parcialmente saneado: así no hay travesía de
 *   rutas (`../../etc/...`) ni colisiones entre subidas.
 * - El límite de 8 MB se aplica antes de llegar acá, en la capa de
 *   multipart (`registerUploadPlugins`), mientras se lee el stream — este
 *   servicio nunca ve un buffer más grande que eso.
 */
@Injectable()
export class ProductImageService {
  private readonly env = loadEnv();

  /**
   * @param buffer Bytes crudos del archivo subido.
   * @param mime `Content-Type` que mandó el cliente. Se recibe sólo para
   *   trazabilidad (ej. logs) — nunca se usa para decidir si el contenido
   *   es una imagen válida ni para nombrar el archivo en disco.
   */
  async store(buffer: Buffer, mime: string): Promise<StoredProductImage> {
    void mime;

    const [detailBuffer, cardBuffer] = await this.renderSizes(buffer);

    // Nombre 100% server-generado: el nombre del cliente queda descartado
    // por completo apenas llega el archivo (ver `renderSizes`, que sólo
    // recibe el buffer de bytes, nunca el filename).
    const uuid = randomUUID();
    const detailFilename = `${uuid}-detail.webp`;
    const cardFilename = `${uuid}-card.webp`;

    if (this.env.R2_BUCKET) {
      return this.storeToR2(detailFilename, detailBuffer, cardFilename, cardBuffer);
    }
    return this.storeToDisk(detailFilename, detailBuffer, cardFilename, cardBuffer);
  }

  /** Guarda en `UPLOADS_DIR` — el camino de siempre, usado cuando R2 no está configurado (desarrollo local). */
  private async storeToDisk(
    detailFilename: string,
    detailBuffer: Buffer,
    cardFilename: string,
    cardBuffer: Buffer,
  ): Promise<StoredProductImage> {
    const uploadsDir = resolve(this.env.UPLOADS_DIR);
    await mkdir(uploadsDir, { recursive: true });

    await writeFile(join(uploadsDir, detailFilename), detailBuffer);
    await writeFile(join(uploadsDir, cardFilename), cardBuffer);

    const base = this.env.PUBLIC_BASE_URL.replace(/\/+$/, '');
    return {
      imageUrl: `${base}/uploads/${detailFilename}`,
      imageThumbUrl: `${base}/uploads/${cardFilename}`,
    };
  }

  /**
   * Sube a un bucket de Cloudflare R2 vía su API REST (token Bearer de
   * Cloudflare, no el par de llaves S3) — mismo patrón que
   * `MercadoPagoHttpClient`: `fetch` nativo, sin SDK. Usado en producción
   * (Render), donde el disco local es efímero entre despliegues.
   */
  private async storeToR2(
    detailFilename: string,
    detailBuffer: Buffer,
    cardFilename: string,
    cardBuffer: Buffer,
  ): Promise<StoredProductImage> {
    await Promise.all([
      this.putR2Object(detailFilename, detailBuffer),
      this.putR2Object(cardFilename, cardBuffer),
    ]);

    const base = this.env.R2_PUBLIC_URL!.replace(/\/+$/, '');
    return {
      imageUrl: `${base}/${detailFilename}`,
      imageThumbUrl: `${base}/${cardFilename}`,
    };
  }

  private async putR2Object(key: string, body: Buffer): Promise<void> {
    const url = `https://api.cloudflare.com/client/v4/accounts/${this.env.R2_ACCOUNT_ID}/r2/buckets/${this.env.R2_BUCKET}/objects/${key}`;
    const response = await fetch(url, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${this.env.R2_API_TOKEN}`,
        'Content-Type': 'image/webp',
      },
      // `Uint8Array.from` en vez del `Buffer` tal cual: el tipo `BodyInit`
      // de `fetch` no reconoce la variante genérica de `Buffer` de Node 22.
      body: Uint8Array.from(body),
    });

    if (!response.ok) {
      throw new Error(
        `Cloudflare R2 respondió ${response.status} al subir ${key}`,
      );
    }
  }

  /**
   * Intenta decodificar y re-codificar el buffer en los dos tamaños WebP.
   * `sharp` es el único que decide si el contenido es una imagen válida: si
   * no puede parsearlo (archivo corrupto, o que simplemente no es una
   * imagen, sin importar su extensión o el `Content-Type` declarado), o si
   * excede `MAX_INPUT_PIXELS` (ver comentario ahí — posible bomba de
   * descompresión), esta llamada tira y se traduce a un 400.
   *
   * Decodifica una sola vez: `sharp(buffer, {limitInputPixels}).rotate()`
   * construye el pipeline base, y cada tamaño sale de un `.clone()` de ese
   * pipeline en vez de volver a llamar a `sharp(buffer)` — exactamente el
   * uso documentado de `clone()` para evitar pagar el costo de decodificar
   * la misma imagen de entrada dos veces.
   */
  private async renderSizes(buffer: Buffer): Promise<[Buffer, Buffer]> {
    try {
      const pipeline = sharp(buffer, {
        limitInputPixels: MAX_INPUT_PIXELS,
      }).rotate();

      const detailBuffer = await pipeline
        .clone()
        .resize({ width: DETAIL_WIDTH_PX })
        .webp()
        .toBuffer();
      const cardBuffer = await pipeline
        .clone()
        .resize({ width: CARD_WIDTH_PX })
        .webp()
        .toBuffer();
      return [detailBuffer, cardBuffer];
    } catch {
      throw new BadRequestException(
        'El archivo subido no es una imagen válida',
      );
    }
  }
}
