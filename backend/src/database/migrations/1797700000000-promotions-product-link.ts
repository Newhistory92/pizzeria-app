import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Permite atar una promoción a un producto puntual del catálogo (opcional):
 * el banner en la app móvil, al tocarlo, lleva directo a ese producto en vez
 * de al menú general. Nullable, sin cascada — mismo criterio que
 * `loyalty_rewards.product_id` (ver 1796700000000-marketing.ts): los
 * productos se borran lógicamente (`deleted_at`), nunca físicamente, así que
 * `ON DELETE NO ACTION` nunca debería activarse en la práctica.
 */
export class PromotionsProductLink1797700000000 implements MigrationInterface {
    name = 'PromotionsProductLink1797700000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "promotions" ADD "product_id" uuid`);
        await queryRunner.query(`ALTER TABLE "promotions" ADD CONSTRAINT "FK_promotions_product_id" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "promotions" DROP CONSTRAINT "FK_promotions_product_id"`);
        await queryRunner.query(`ALTER TABLE "promotions" DROP COLUMN "product_id"`);
    }

}
