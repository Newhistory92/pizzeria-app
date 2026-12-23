import { MigrationInterface, QueryRunner } from "typeorm";

export class IngredientsArchive1797200000000 implements MigrationInterface {
    name = 'IngredientsArchive1797200000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "ingredients" ADD "deleted_at" TIMESTAMP WITH TIME ZONE`);
        // Parcial: sólo indexa los insumos vivos, que es lo que filtran
        // `listIngredientsForAdmin`/`listStock` con su `order by name`.
        await queryRunner.query(`CREATE INDEX "IDX_ingredients_name_not_deleted" ON "ingredients" ("name") WHERE "deleted_at" IS NULL`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP INDEX "IDX_ingredients_name_not_deleted"`);
        await queryRunner.query(`ALTER TABLE "ingredients" DROP COLUMN "deleted_at"`);
    }

}
