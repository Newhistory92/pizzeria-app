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

export interface StoredProductImage {
  imageUrl: string;
  imageThumbUrl: string;
}

/**
 * Procesa y guarda la foto de un producto en dos tamaños WebP (detalle
 * 1200px de ancho, tarjeta 600px).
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

    const uploadsDir = resolve(this.env.UPLOADS_DIR);
    await mkdir(uploadsDir, { recursive: true });

    // Nombre 100% server-generado: el nombre del cliente queda descartado
    // por completo apenas llega el archivo (ver `renderSizes`, que sólo
    // recibe el buffer de bytes, nunca el filename).
    const uuid = randomUUID();
    const detailFilename = `${uuid}-detail.webp`;
    const cardFilename = `${uuid}-card.webp`;

    await writeFile(join(uploadsDir, detailFilename), detailBuffer);
    await writeFile(join(uploadsDir, cardFilename), cardBuffer);

    const base = this.env.PUBLIC_BASE_URL.replace(/\/+$/, '');
    return {
      imageUrl: `${base}/uploads/${detailFilename}`,
      imageThumbUrl: `${base}/uploads/${cardFilename}`,
    };
  }

  /**
   * Intenta decodificar y re-codificar el buffer en los dos tamaños WebP.
   * `sharp` es el único que decide si el contenido es una imagen válida: si
   * no puede parsearlo (archivo corrupto, o que simplemente no es una
   * imagen, sin importar su extensión o el `Content-Type` declarado), esta
   * llamada tira y se traduce a un 400.
   */
  private async renderSizes(buffer: Buffer): Promise<[Buffer, Buffer]> {
    try {
      const detailBuffer = await sharp(buffer)
        .rotate()
        .resize({ width: DETAIL_WIDTH_PX })
        .webp()
        .toBuffer();
      const cardBuffer = await sharp(buffer)
        .rotate()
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
