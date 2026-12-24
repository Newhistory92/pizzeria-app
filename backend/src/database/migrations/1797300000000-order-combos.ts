import { MigrationInterface, QueryRunner } from "typeorm";

export class OrderCombos1797300000000 implements MigrationInterface {
    name = 'OrderCombos1797300000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "order_combos" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "order_id" uuid NOT NULL, "combo_id" uuid NOT NULL, "combo_name_snapshot" character varying NOT NULL, "unit_price_snapshot_cents" integer NOT NULL, "quantity" integer NOT NULL, CONSTRAINT "PK_order_combos" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE UNIQUE INDEX "UQ_order_combos_order_combo" ON "order_combos" ("order_id", "combo_id")`);
        await queryRunner.query(`ALTER TABLE "order_combos" ADD CONSTRAINT "FK_order_combos_order" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "order_combos" ADD CONSTRAINT "FK_order_combos_combo" FOREIGN KEY ("combo_id") REFERENCES "combos"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "order_combos" DROP CONSTRAINT "FK_order_combos_combo"`);
        await queryRunner.query(`ALTER TABLE "order_combos" DROP CONSTRAINT "FK_order_combos_order"`);
        await queryRunner.query(`DROP INDEX "UQ_order_combos_order_combo"`);
        await queryRunner.query(`DROP TABLE "order_combos"`);
    }

}
