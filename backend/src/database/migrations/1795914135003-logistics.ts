import { MigrationInterface, QueryRunner } from "typeorm";

export class Logistics1795914135003 implements MigrationInterface {
    name = 'Logistics1795914135003'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "riders" ("user_id" uuid NOT NULL, "vehicle_type" character varying NOT NULL, "available" boolean NOT NULL DEFAULT true, CONSTRAINT "PK_8d3d41e9ec12eff82b325fa8c07" PRIMARY KEY ("user_id"))`);
        await queryRunner.query(`CREATE TABLE "deliveries" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "order_id" uuid NOT NULL, "rider_id" uuid NOT NULL, "assigned_at" TIMESTAMP WITH TIME ZONE NOT NULL, "picked_up_at" TIMESTAMP WITH TIME ZONE, "delivered_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "REL_789dba7900f6d25550280ad3b9" UNIQUE ("order_id"), CONSTRAINT "PK_a6ef225c5c5f0974e503bfb731f" PRIMARY KEY ("id"))`);
        await queryRunner.query(`ALTER TABLE "riders" ADD CONSTRAINT "FK_8d3d41e9ec12eff82b325fa8c07" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "deliveries" ADD CONSTRAINT "FK_789dba7900f6d25550280ad3b93" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "deliveries" ADD CONSTRAINT "FK_e4ca3c1d4c3c348818b524a071a" FOREIGN KEY ("rider_id") REFERENCES "riders"("user_id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "deliveries" DROP CONSTRAINT "FK_e4ca3c1d4c3c348818b524a071a"`);
        await queryRunner.query(`ALTER TABLE "deliveries" DROP CONSTRAINT "FK_789dba7900f6d25550280ad3b93"`);
        await queryRunner.query(`ALTER TABLE "riders" DROP CONSTRAINT "FK_8d3d41e9ec12eff82b325fa8c07"`);
        await queryRunner.query(`DROP TABLE "deliveries"`);
        await queryRunner.query(`DROP TABLE "riders"`);
    }

}
