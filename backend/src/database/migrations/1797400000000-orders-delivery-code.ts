import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Task 1 (plan seguimiento mobile, rebanada 3): código de entrega de 4
 * caracteres que el cliente le dicta al repartidor en la puerta. Lo genera
 * la base (default de la columna) y no `createOrder`, así "todo pedido tiene
 * código" vale para cualquier inserción. El alfabeto excluye I, L, O, 0 y 1,
 * que se confunden al deletrear.
 */
export class OrdersDeliveryCode1797400000000 implements MigrationInterface {
    name = 'OrdersDeliveryCode1797400000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`
            CREATE FUNCTION gen_delivery_code() RETURNS varchar(4)
            LANGUAGE sql VOLATILE
            AS $$
                SELECT string_agg(substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1), '')::varchar(4)
                FROM (SELECT 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'::text AS alphabet) AS a,
                     generate_series(1, 4)
            $$
        `);
        await queryRunner.query(`ALTER TABLE "orders" ADD "delivery_code" character varying(4)`);

        // El backfill va antes del default y del NOT NULL: un default no toca
        // filas existentes.
        await queryRunner.query(`UPDATE "orders" SET "delivery_code" = gen_delivery_code() WHERE "delivery_code" IS NULL`);

        await queryRunner.query(`ALTER TABLE "orders" ALTER COLUMN "delivery_code" SET DEFAULT gen_delivery_code()`);
        await queryRunner.query(`ALTER TABLE "orders" ALTER COLUMN "delivery_code" SET NOT NULL`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "orders" DROP COLUMN "delivery_code"`);
        await queryRunner.query(`DROP FUNCTION gen_delivery_code()`);
    }

}
