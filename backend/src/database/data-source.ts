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
export const dataSource = new DataSource({
  type: 'postgres',
  url: env.DATABASE_URL,
  synchronize: false,
  entities: [`${__dirname}/../**/*.entity{.ts,.js}`],
  migrations: [`${__dirname}/migrations/*{.ts,.js}`],
});

export default dataSource;
