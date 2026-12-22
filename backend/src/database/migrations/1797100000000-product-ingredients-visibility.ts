import { MigrationInterface, QueryRunner } from "typeorm";

export class ProductIngredientsVisibility1797100000000 implements MigrationInterface {
    name = 'ProductIngredientsVisibility1797100000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "product_ingredients" ADD "visible_to_customer" boolean NOT NULL DEFAULT true`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "product_ingredients" DROP COLUMN "visible_to_customer"`);
    }

}
