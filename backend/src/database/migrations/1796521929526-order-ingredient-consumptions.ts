import { MigrationInterface, QueryRunner } from "typeorm";

export class OrderIngredientConsumptions1796521929526 implements MigrationInterface {
    name = 'OrderIngredientConsumptions1796521929526'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "order_ingredient_consumptions" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "order_id" uuid NOT NULL, "ingredient_id" uuid NOT NULL, "quantity" numeric(10,3) NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "UQ_order_ingredient_consumptions_order_ingredient" UNIQUE ("order_id", "ingredient_id"), CONSTRAINT "PK_d09aac2a854bbd8a58969aa2856" PRIMARY KEY ("id"))`);
        await queryRunner.query(`ALTER TABLE "order_ingredient_consumptions" ADD CONSTRAINT "FK_b6974a2f4a824588fbc9f3104ba" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "order_ingredient_consumptions" ADD CONSTRAINT "FK_e95a036e7146ff243760b87f350" FOREIGN KEY ("ingredient_id") REFERENCES "ingredients"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "order_ingredient_consumptions" DROP CONSTRAINT "FK_e95a036e7146ff243760b87f350"`);
        await queryRunner.query(`ALTER TABLE "order_ingredient_consumptions" DROP CONSTRAINT "FK_b6974a2f4a824588fbc9f3104ba"`);
        await queryRunner.query(`DROP TABLE "order_ingredient_consumptions"`);
    }

}
