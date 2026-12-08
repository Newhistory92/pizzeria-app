import { MigrationInterface, QueryRunner } from "typeorm";

export class OrdersQuoteJtiSingleUse1796900000000 implements MigrationInterface {
    name = 'OrdersQuoteJtiSingleUse1796900000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        // Final review, Important (producto ya aprobó la decisión): el token
        // de `POST /orders/quote` no era single-use — un mismo token podía
        // "honrar" (origin `quote_honor`) el mismo monto cotizado en varios
        // pedidos dentro de su TTL de 300s, re-gastando un cupón
        // `usage_limit_per_user = 1` que ya se había consumido genuinamente
        // en el primer pedido. `quote_jti` guarda el `jti` del token
        // efectivamente honrado por ese pedido (null si no hubo honrado). El
        // índice único es PARCIAL (`where quote_jti is not null`) para que
        // los `null` — la inmensa mayoría de los pedidos, que nunca honran
        // una cotización — no compitan entre sí por unicidad; sólo dos
        // honrados del MISMO jti no pueden coexistir.
        await queryRunner.query(`ALTER TABLE "orders" ADD "quote_jti" uuid`);
        await queryRunner.query(`CREATE UNIQUE INDEX "UQ_orders_quote_jti" ON "orders" ("quote_jti") WHERE "quote_jti" IS NOT NULL`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP INDEX "public"."UQ_orders_quote_jti"`);
        await queryRunner.query(`ALTER TABLE "orders" DROP COLUMN "quote_jti"`);
    }

}
