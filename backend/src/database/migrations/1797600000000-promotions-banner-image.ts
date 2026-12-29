import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Banners de promoción en la app móvil (pantalla de elegir zona): cada
 * promoción puede tener una foto, subida desde el panel admin igual que la
 * foto de un producto (`ProductImageService`, mismo par detalle/tarjeta en
 * WebP). Ambas columnas nullable: una promoción sin foto sigue mostrándose
 * como aviso de texto (comportamiento actual, sin romper nada existente).
 */
export class PromotionsBannerImage1797600000000 implements MigrationInterface {
    name = 'PromotionsBannerImage1797600000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "promotions" ADD "image_url" character varying`);
        await queryRunner.query(`ALTER TABLE "promotions" ADD "image_thumb_url" character varying`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "promotions" DROP COLUMN "image_thumb_url"`);
        await queryRunner.query(`ALTER TABLE "promotions" DROP COLUMN "image_url"`);
    }

}
