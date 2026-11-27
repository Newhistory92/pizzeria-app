# Backend de la pizzería

API de pedidos de pizzería: NestJS (Fastify) + TypeORM + PostgreSQL/PostGIS.

## Arranque en limpio

Desde esta carpeta (`backend/`):

```bash
# 1. Variables de entorno
cp .env.example .env
# completar .env con valores reales (ver "Variables de entorno" abajo)

# 2. Base de datos (Postgres + PostGIS en Docker)
docker compose up -d

# 3. Esquema: corre todas las migraciones pendientes
npm install
npm run migration:run

# 4. Datos de desarrollo: catálogo navegable, zonas, horarios y un admin
SEED_ADMIN_EMAIL=tu-email@ejemplo.com npm run seed:dev

# 5. Levantar la API
npm run start:dev
```

Con eso, `GET http://localhost:3000/catalog` devuelve un catálogo con
categorías y productos, `GET /zones/resolve?lat=-31.537&lng=-68.536` resuelve
una zona de entrega real (San Juan capital), y el email que pusiste en
`SEED_ADMIN_EMAIL` puede loguearse con Google y recibir rol `admin` (ver
`npm run seed:dev` más abajo para el detalle de qué deja la semilla).

`docker compose up -d` espera a que el contenedor de Postgres pase su
`healthcheck` antes de que las migraciones puedan conectarse; si
`migration:run` falla con un error de conexión, esperá unos segundos y
reintentá (`docker compose ps` muestra el estado del healthcheck).

## Scripts

| Script | Qué hace |
| --- | --- |
| `npm run start:dev` | Levanta la API con watch mode (Nest + Fastify). |
| `npm run build` / `npm run start:prod` | Build de producción y arranque desde `dist/`. |
| `npm test` | Corre la suite de tests (unitarios + e2e) contra la base real de `docker-compose.yml`. |
| `npm run migration:generate` / `migration:run` / `migration:revert` | ABM de migraciones de TypeORM. El esquema SOLO se cambia vía migraciones (`synchronize` está en `false`). |
| `npm run seed:dev` | Semilla de datos de desarrollo (ver abajo). |
| `npm run lint` | ESLint sobre `src/` y `test/`. |

## `npm run seed:dev`

Corre `src/database/seeds/dev-seed.ts` contra la base configurada en
`DATABASE_URL` y deja una pizzería navegable de punta a punta:

- 2 zonas de entrega con polígonos reales de San Juan capital (Argentina).
- Horarios de atención de toda la semana (7 días).
- 3 categorías y 7 productos (pizzas con tamaños, masas, receta y extras;
  bebidas y un postre con tamaño único).
- El email de `SEED_ADMIN_EMAIL` habilitado en la lista blanca de personal
  con rol `admin`.

Requiere la variable `SEED_ADMIN_EMAIL`:

```bash
SEED_ADMIN_EMAIL=admin@tu-pizzeria.com npm run seed:dev
```

**Es idempotente**: cada entidad se busca primero por su clave natural
(nombre de categoría/producto/tamaño/masa/ingrediente/zona, día de la
semana para horarios, email para la lista blanca de personal) y se
actualiza en vez de insertarse de nuevo si ya existe. Correrlo muchas
veces —por ejemplo después de cada `git pull`— deja la base en el mismo
estado que correrlo una sola vez, nunca duplica filas.

Para agregar un producto nuevo a la semilla alcanza con agregar un objeto
al array `PRODUCTS` en `src/database/seeds/dev-seed.ts` (tamaños, receta de
ingredientes y extras inline); no hace falta tocar el resto del archivo.

## Variables de entorno

Ninguna se commitea: `.env` está en `.gitignore`. Copiá `.env.example` a
`.env` y completá los valores. Significado de cada una:

| Variable | Significado |
| --- | --- |
| `DATABASE_URL` | Cadena de conexión a PostgreSQL (`postgres://usuario:password@host:puerto/db`). Apunta por defecto al Postgres de `docker-compose.yml`, publicado en el puerto de host `55432` (no `5432`) para no chocar con un PostgreSQL nativo que pueda estar corriendo en la máquina. |
| `JWT_SECRET` | Secreto usado para firmar los JWT que la API emite después de validar el `idToken` de Google (login). |
| `GOOGLE_CLIENT_IDS` | Client IDs de Google OAuth aceptados al validar el `idToken`, separados por comas (podés tener uno por plataforma: web, iOS, Android). |
| `UPLOADS_DIR` | Directorio local donde se guardan las imágenes subidas (fotos de producto, en dos tamaños WebP). |
| `PUBLIC_BASE_URL` | URL base pública usada para construir links absolutos a los archivos subidos (ej. `imageUrl` de un producto). |
| `SEED_ADMIN_EMAIL` | Solo para `npm run seed:dev` (no la lee el resto de la app): email que la semilla de desarrollo habilita como `admin` en la lista blanca de personal. No tiene default — hay que pasarla explícitamente al correr la semilla. |

## Base de datos

`docker-compose.yml` levanta `postgis/postgis` (Postgres + extensión
PostGIS) con el usuario/contraseña de desarrollo ya configurados, publicado
solo en `127.0.0.1:55432` (nunca en todas las interfaces). El esquema se
versiona enteramente con migraciones de TypeORM en
`src/database/migrations/`; no hay `synchronize` automático.

## Tests

```bash
npm test
```

Corre contra la base real levantada por `docker-compose.yml` (no hay mocks
de base de datos): asumí `docker compose up -d` y `npm run migration:run`
ya corridos. Los tests e2e limpian los datos que siembran, así que no hace
falta resetear la base entre corridas.
