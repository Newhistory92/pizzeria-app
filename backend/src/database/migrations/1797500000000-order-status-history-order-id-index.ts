import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Minor de la revisión final de la rebanada 3 (seguimiento): `order_id` de
 * `order_status_history` se consulta en cada carga de pedido (el `OrderDto`
 * arma `statusHistory` leyendo esta tabla, Task 2) — incluida la vista de
 * cocina, que recarga seguido. Sin índice, cada lectura es un seq scan sobre
 * una tabla que sólo crece. Mismo estilo que `IDX_order_discounts_order`
 * (migración `1796700000000-marketing.ts`).
 */
export class OrderStatusHistoryOrderIdIndex1797500000000 implements MigrationInterface {
    name = 'OrderStatusHistoryOrderIdIndex1797500000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE INDEX "IDX_order_status_history_order_id" ON "order_status_history" ("order_id")`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP INDEX "IDX_order_status_history_order_id"`);
    }

}
