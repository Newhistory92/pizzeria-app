import { MigrationInterface, QueryRunner } from "typeorm";

export class CouponsCodeCaseInsensitiveUnique1796800000000 implements MigrationInterface {
    name = 'CouponsCodeCaseInsensitiveUnique1796800000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        // Final review, Important 4: `UQ_coupons_code` (la constraint que ya
        // existe sobre "code") es case-SENSITIVE — dos admins creando "ABC" y
        // "abc" en paralelo podían ambos tener éxito, aunque
        // `DiscountEvaluatorService`/`PromotionsAdminController` siempre
        // comparan vía `lower(code) = lower($1)` esperando como mucho una
        // fila. Este índice único funcional es lo que realmente lo impide a
        // nivel de base: cualquier colisión case-insensitive, no sólo la
        // exacta que ya cubría `UQ_coupons_code`.
        await queryRunner.query(`CREATE UNIQUE INDEX "UQ_coupons_code_lower" ON "coupons" (lower(code))`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP INDEX "public"."UQ_coupons_code_lower"`);
    }

}
