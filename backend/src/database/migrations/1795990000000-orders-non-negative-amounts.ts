import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Final review, Critical 1: respaldo en la base contra un envío o un total
 * negativo en `orders` (el bug era un `quotedDeliveryFeeCents` negativo
 * mandado por el cliente que ganaba el `Math.min` contra el fee de la zona).
 * Escrita a mano (no con `migration:generate`): son sólo dos constraints
 * nuevas, sin tocar nada más de la tabla. Los `@Check` equivalentes están
 * declarados en la entidad `Order` con los mismos nombres.
 */
export class OrdersNonNegativeAmounts1795990000000 implements MigrationInterface {
    name = 'OrdersNonNegativeAmounts1795990000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "orders" ADD CONSTRAINT "CHK_orders_delivery_fee_cents_non_negative" CHECK ("delivery_fee_cents" >= 0)`);
        await queryRunner.query(`ALTER TABLE "orders" ADD CONSTRAINT "CHK_orders_total_cents_non_negative" CHECK ("total_cents" >= 0)`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "orders" DROP CONSTRAINT "CHK_orders_total_cents_non_negative"`);
        await queryRunner.query(`ALTER TABLE "orders" DROP CONSTRAINT "CHK_orders_delivery_fee_cents_non_negative"`);
    }

}
