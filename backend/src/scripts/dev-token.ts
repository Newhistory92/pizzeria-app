import 'dotenv/config';
// Import de solo-tipos: trae la ampliación de `FastifyRequest` que declara
// `@fastify/multipart` (usada por `CatalogAdminController.uploadProductImage`).
// `main.ts` la carga al registrar el plugin (`registerUploadPlugins`), pero
// este script arranca el contexto de Nest sin pasar por `main.ts` — y
// `ts-node`, a diferencia de `nest build`/`ts-jest`, sólo tipa los archivos
// alcanzables desde el punto de entrada: sin este import, compilar este
// script tira un error de tipos en un controller que ni siquiera usamos.
import type {} from '@fastify/multipart';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { AuthService } from '../modules/auth/auth.service';

/**
 * Emite un JWT de cliente real para `email`, sin depender del client ID de
 * Google (todavía no existe para la app móvil). Levanta un contexto de Nest
 * efímero y sin HTTP — `AppModule` completo, para reusar la configuración de
 * `TypeOrmModule`/providers tal cual arranca el server real — resuelve el
 * `AuthService` real y delega en `issueDevToken`, que es quien fija el rol
 * en `customer` sin excepción. Cierra el contexto antes de devolver, así
 * que no deja conexiones de base abiertas.
 *
 * A propósito un script y no un endpoint HTTP (diseño §7.9): un login sin
 * contraseña detrás de una variable de entorno sigue siendo una ruta que
 * alcanza con mal configurar una vez para regalar cualquier cuenta. Un
 * script no existe en tiempo de ejecución del servidor — no hay forma de
 * alcanzarlo por HTTP, mal configurado o no.
 */
export async function issueDevToken(email: string): Promise<string> {
  const appContext = await NestFactory.createApplicationContext(AppModule, {
    logger: false,
  });
  try {
    const authService = appContext.get(AuthService);
    return await authService.issueDevToken(email);
  } finally {
    await appContext.close();
  }
}

// --- CLI: `npm run dev:token -- <email>` ------------------------------------

if (require.main === module) {
  void (async () => {
    const email = process.argv[2];
    if (!email || email.trim().length === 0) {
      console.error('Uso: npm run dev:token -- <email>');
      process.exitCode = 1;
      return;
    }

    const token = await issueDevToken(email);
    console.log(token);
  })().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
