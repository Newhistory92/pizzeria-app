import { MigrationInterface, QueryRunner } from "typeorm";

export class DeliveryZones1795794561386 implements MigrationInterface {
    name = 'DeliveryZones1795794561386'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "delivery_zones" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "name" character varying NOT NULL, "polygon" geometry(Polygon,4326) NOT NULL, "delivery_fee_cents" integer NOT NULL, "eta_min_minutes" smallint NOT NULL, "eta_max_minutes" smallint NOT NULL, "active" boolean NOT NULL DEFAULT true, CONSTRAINT "PK_88bc4c12be62436a61930cf34a9" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_delivery_zones_polygon" ON "delivery_zones" USING GiST ("polygon") `);
        await queryRunner.query(`CREATE TABLE "addresses" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "user_id" uuid NOT NULL, "label" character varying NOT NULL, "lat" double precision NOT NULL, "lng" double precision NOT NULL, "formatted_address" character varying NOT NULL, "reference_note" character varying, "delivery_zone_id" uuid NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_745d8f43d3af10ab8247465e450" PRIMARY KEY ("id"))`);
        await queryRunner.query(`ALTER TABLE "addresses" ADD CONSTRAINT "FK_16aac8a9f6f9c1dd6bcb75ec023" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "addresses" ADD CONSTRAINT "FK_0674165457ccb533d32a789547d" FOREIGN KEY ("delivery_zone_id") REFERENCES "delivery_zones"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "addresses" DROP CONSTRAINT "FK_0674165457ccb533d32a789547d"`);
        await queryRunner.query(`ALTER TABLE "addresses" DROP CONSTRAINT "FK_16aac8a9f6f9c1dd6bcb75ec023"`);
        await queryRunner.query(`DROP TABLE "addresses"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_delivery_zones_polygon"`);
        await queryRunner.query(`DROP TABLE "delivery_zones"`);
    }

}
