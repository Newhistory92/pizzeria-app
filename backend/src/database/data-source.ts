import 'dotenv/config';
import { DataSource } from 'typeorm';
import { loadEnv } from '../config/env';

const env = loadEnv();

/**
 * DataSource de TypeORM usado por la CLI (`migration:generate`,
 * `migration:run`, `migration:revert`) y reutilizable en tests de
 * integración. Las migraciones son la única forma de cambiar el esquema:
 * `synchronize` queda explícitamente en `false`.
 */
// Exportado únicamente como named export: el CLI de TypeORM
// (`migration:generate`/`migration:run`) escanea todos los exports del
// archivo buscando una única instancia de `DataSource` y falla si encuentra
// más de una — un `export default` adicional de este mismo valor cuenta
// como una segunda instancia y rompe esa detección.
export const dataSource = new DataSource({
  type: 'postgres',
  url: env.DATABASE_URL,
  synchronize: false,
  entities: [`${__dirname}/../**/*.entity{.ts,.js}`],
  migrations: [`${__dirname}/migrations/*{.ts,.js}`],
});
