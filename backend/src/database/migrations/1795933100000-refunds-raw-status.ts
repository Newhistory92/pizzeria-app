import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Final review, Important 2: `refunds.status` pasa del enum `payment_status`
 * a `varchar`, para guardar el estado crudo que devuelve Mercado Pago al
 * reembolsar (`approved`, `pending`, `in_process`, o cualquier otro que
 * agreguen). Con el enum, un `in_process` hacía fallar el `update refunds`
 * DESPUÉS de que Mercado Pago ya había aceptado devolver la plata — rollback
 * de nuestro lado con el reembolso en curso del suyo.
 *
 * `down()` es con pérdida: un estado que no exista en el enum (p. ej.
 * `in_process`) se colapsa a `pending` antes de volver al tipo enum, porque
 * de otro modo el cast fallaría.
 */
export class RefundsRawStatus1795933100000 implements MigrationInterface {
    name = 'RefundsRawStatus1795933100000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "refunds" ALTER COLUMN "status" DROP DEFAULT`);
        await queryRunner.query(`ALTER TABLE "refunds" ALTER COLUMN "status" TYPE character varying USING "status"::text`);
        await queryRunner.query(`ALTER TABLE "refunds" ALTER COLUMN "status" SET DEFAULT 'pending'`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`UPDATE "refunds" SET "status" = 'pending' WHERE "status" NOT IN ('pending', 'approved', 'rejected', 'refunded')`);
        await queryRunner.query(`ALTER TABLE "refunds" ALTER COLUMN "status" DROP DEFAULT`);
        await queryRunner.query(`ALTER TABLE "refunds" ALTER COLUMN "status" TYPE "public"."payment_status" USING "status"::"public"."payment_status"`);
        await queryRunner.query(`ALTER TABLE "refunds" ALTER COLUMN "status" SET DEFAULT 'pending'`);
    }

}
