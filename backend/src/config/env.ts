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
});

export type Env = {
  DATABASE_URL: string;
  JWT_SECRET: string;
  /** Client IDs de Google OAuth aceptados, ya separados por coma. */
  GOOGLE_CLIENT_IDS: string[];
  UPLOADS_DIR: string;
  PUBLIC_BASE_URL: string;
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
  };
}
