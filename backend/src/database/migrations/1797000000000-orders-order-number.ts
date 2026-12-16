import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Task 1 (plan dashboard modo cocina y pedidos): número de pedido
 * correlativo y legible, para que cocina pueda nombrar un pedido en voz
 * alta ("#1043") en lugar de su UUID. Serie monótona, SIN reinicio diario
 * (no hace falta para lo que cocina necesita). Respaldada por una secuencia
 * propia (`orders_order_number_seq`), no por una `GENERATED ... AS
 * IDENTITY`: así el backfill de las filas existentes y el `setval` que lo
 * sigue quedan en control explícito de esta misma migración.
 */
export class OrdersOrderNumber1797000000000 implements MigrationInterface {
    name = 'OrdersOrderNumber1797000000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE SEQUENCE "orders_order_number_seq"`);
        await queryRunner.query(`ALTER TABLE "orders" ADD "order_number" integer`);

        // Backfill de las filas existentes, numeradas por `created_at asc`
        // (el mismo orden en el que cocina las vio aparecer).
        await queryRunner.query(`
            UPDATE "orders" SET "order_number" = "numbered"."row_number"
            FROM (
                SELECT "id", ROW_NUMBER() OVER (ORDER BY "created_at" ASC) AS "row_number"
                FROM "orders"
            ) AS "numbered"
            WHERE "orders"."id" = "numbered"."id"
        `);

        // La secuencia continúa desde el máximo ya asignado por el backfill,
        // para que el próximo pedido siga la serie sin colisionar.
        await queryRunner.query(`
            SELECT setval('orders_order_number_seq', COALESCE((SELECT MAX("order_number") FROM "orders"), 0) + 1, false)
        `);

        await queryRunner.query(`ALTER TABLE "orders" ALTER COLUMN "order_number" SET NOT NULL`);
        await queryRunner.query(`ALTER TABLE "orders" ALTER COLUMN "order_number" SET DEFAULT nextval('orders_order_number_seq')`);
        await queryRunner.query(`ALTER TABLE "orders" ADD CONSTRAINT "UQ_orders_order_number" UNIQUE ("order_number")`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "orders" DROP COLUMN "order_number"`);
        await queryRunner.query(`DROP SEQUENCE "orders_order_number_seq"`);
    }

}
