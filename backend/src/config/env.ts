import { z } from 'zod';

const envSchema = z.object({
  DATABASE_URL: z
    .string({ required_error: 'DATABASE_URL es obligatoria' })
    .min(1, 'DATABASE_URL no puede estar vacía'),
  JWT_SECRET: z
    .string({ required_error: 'JWT_SECRET es obligatoria' })
    .min(1, 'JWT_SECRET no puede estar vacía'),
  GOOGLE_CLIENT_IDS: z
    .string({ required_error: 'GOOGLE_CLIENT_IDS es obligatoria' })
    .min(1, 'GOOGLE_CLIENT_IDS no puede estar vacía'),
  UPLOADS_DIR: z
    .string({ required_error: 'UPLOADS_DIR es obligatoria' })
    .min(1, 'UPLOADS_DIR no puede estar vacía'),
  PUBLIC_BASE_URL: z
    .string({ required_error: 'PUBLIC_BASE_URL es obligatoria' })
    .url('PUBLIC_BASE_URL debe ser una URL válida'),
  MP_ACCESS_TOKEN: z
    .string({ required_error: 'MP_ACCESS_TOKEN es obligatoria' })
    .min(1, 'MP_ACCESS_TOKEN no puede estar vacía'),
  MP_WEBHOOK_SECRET: z
    .string({ required_error: 'MP_WEBHOOK_SECRET es obligatoria' })
    .min(1, 'MP_WEBHOOK_SECRET no puede estar vacía'),
  APP_DEEP_LINK_BASE: z
    .string({ required_error: 'APP_DEEP_LINK_BASE es obligatoria' })
    .min(1, 'APP_DEEP_LINK_BASE no puede estar vacía'),
  QUOTE_TOKEN_SECRET: z
    .string({ required_error: 'QUOTE_TOKEN_SECRET es obligatoria' })
    .min(32, 'QUOTE_TOKEN_SECRET debe tener al menos 32 caracteres'),
  // `.optional()` solo no alcanza: dotenv parsea `EXPO_ACCESS_TOKEN=` (línea
  // vacía en `.env.example`/`.env`) como `''`, no `undefined`, y `.min(1)`
  // rechazaría ese `''` igual aunque esté encadenado con `.optional()` (que
  // solo hace corto circuito en `undefined`). El `.transform` normaliza
  // `''` a `undefined` para que una variable opcional dejada en blanco no
  // tire la app abajo entera al arrancar.
  EXPO_ACCESS_TOKEN: z
    .string()
    .optional()
    .transform((value) => (value === '' ? undefined : value)),
  // Las cuatro variables de R2 son opcionales como grupo (ver
  // `.superRefine` más abajo): sin ellas, `ProductImageService` sigue
  // guardando en disco (`UPLOADS_DIR`), como antes — así el desarrollo
  // local no necesita una cuenta de Cloudflare. Mismo `.transform` que
  // `EXPO_ACCESS_TOKEN` para que una variable dejada en blanco en `.env` no
  // cuente como "está seteada".
  R2_ACCOUNT_ID: z
    .string()
    .optional()
    .transform((value) => (value === '' ? undefined : value)),
  R2_BUCKET: z
    .string()
    .optional()
    .transform((value) => (value === '' ? undefined : value)),
  R2_API_TOKEN: z
    .string()
    .optional()
    .transform((value) => (value === '' ? undefined : value)),
  R2_PUBLIC_URL: z
    .string()
    .optional()
    .transform((value) => (value === '' ? undefined : value)),
}).superRefine((value, ctx) => {
  const r2Fields = {
    R2_ACCOUNT_ID: value.R2_ACCOUNT_ID,
    R2_BUCKET: value.R2_BUCKET,
    R2_API_TOKEN: value.R2_API_TOKEN,
    R2_PUBLIC_URL: value.R2_PUBLIC_URL,
  };
  const setFields = Object.entries(r2Fields).filter(([, v]) => v !== undefined);
  // Grupo "todo o nada": si se configuró R2 a medias (ej. se cargó el
  // bucket pero no el token), es casi seguro un error de configuración —
  // mejor fallar rápido al arrancar que subir fotos silenciosamente mal.
  if (setFields.length > 0 && setFields.length < Object.keys(r2Fields).length) {
    const missing = Object.entries(r2Fields)
      .filter(([, v]) => v === undefined)
      .map(([key]) => key);
    for (const key of missing) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [key],
        message: `${key} es obligatoria cuando se configura almacenamiento en R2 (faltan: ${missing.join(', ')})`,
      });
    }
  }
});

export type Env = {
  DATABASE_URL: string;
  JWT_SECRET: string;
  /** Client IDs de Google OAuth aceptados, ya separados por coma. */
  GOOGLE_CLIENT_IDS: string[];
  UPLOADS_DIR: string;
  PUBLIC_BASE_URL: string;
  /** Access token de la cuenta de Mercado Pago usado para llamar su API. */
  MP_ACCESS_TOKEN: string;
  /** Secreto usado para validar la firma del webhook de Mercado Pago (Task 9/11). */
  MP_WEBHOOK_SECRET: string;
  /** Base del deep link de la app, usada para construir los `back_urls` de la preferencia. */
  APP_DEEP_LINK_BASE: string;
  /** Secreto usado para firmar/verificar el token HMAC de cotización (Task 4). */
  QUOTE_TOKEN_SECRET: string;
  /**
   * Access token opcional de Expo, sólo necesario si en el dashboard de
   * Expo se activó la seguridad reforzada de la API de push (Task 5).
   */
  EXPO_ACCESS_TOKEN?: string;
  /**
   * Las cuatro son opcionales como grupo: presentes todas, `ProductImageService`
   * sube las fotos a Cloudflare R2 vía su API REST (token Bearer, sin SDK,
   * mismo patrón que `MercadoPagoHttpClient`); ausentes todas, sigue
   * guardando en `UPLOADS_DIR` como antes.
   */
  R2_ACCOUNT_ID?: string;
  R2_BUCKET?: string;
  R2_API_TOKEN?: string;
  /** Base pública del bucket (ej. el subdominio r2.dev), sin barra final. */
  R2_PUBLIC_URL?: string;
};

/**
 * Lee y valida las variables de entorno requeridas por la aplicación.
 * Falla rápido (lanza) si falta alguna o tiene un formato inválido, en
 * lugar de dejar que la app arranque en un estado parcialmente configurado.
 */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = envSchema.safeParse(source);

  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `- ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');
    throw new Error(`Configuración de entorno inválida:\n${details}`);
  }

  const parsed = result.data;

  return {
    DATABASE_URL: parsed.DATABASE_URL,
    JWT_SECRET: parsed.JWT_SECRET,
    GOOGLE_CLIENT_IDS: parsed.GOOGLE_CLIENT_IDS.split(',')
      .map((id) => id.trim())
      .filter((id) => id.length > 0),
    UPLOADS_DIR: parsed.UPLOADS_DIR,
    PUBLIC_BASE_URL: parsed.PUBLIC_BASE_URL,
    MP_ACCESS_TOKEN: parsed.MP_ACCESS_TOKEN,
    MP_WEBHOOK_SECRET: parsed.MP_WEBHOOK_SECRET,
    APP_DEEP_LINK_BASE: parsed.APP_DEEP_LINK_BASE,
    QUOTE_TOKEN_SECRET: parsed.QUOTE_TOKEN_SECRET,
    EXPO_ACCESS_TOKEN: parsed.EXPO_ACCESS_TOKEN,
    R2_ACCOUNT_ID: parsed.R2_ACCOUNT_ID,
    R2_BUCKET: parsed.R2_BUCKET,
    R2_API_TOKEN: parsed.R2_API_TOKEN,
    R2_PUBLIC_URL: parsed.R2_PUBLIC_URL,
  };
}
