import { MigrationInterface, QueryRunner } from "typeorm";

export class IdentityAndStore1795791643455 implements MigrationInterface {
    name = 'IdentityAndStore1795791643455'

    public async up(queryRunner: QueryRunner): Promise<void> {
        // Extensiones requeridas por las columnas de abajo (uuid-ossp para los
        // ids uuid, citext para los emails case-insensitive) y por el resto
        // del esquema del local (postgis, aunque esta migración no define
        // columnas geométricas todavía). Se declaran explícitamente en vez de
        // depender de la instalación automática de TypeORM al conectar, para
        // que la migración sea reproducible por sí sola.
        await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`);
        await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS "citext"`);
        await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS "postgis"`);

        await queryRunner.query(`CREATE TABLE "store_settings" ("id" smallint NOT NULL DEFAULT '1', "accepting_orders" boolean NOT NULL DEFAULT true, "min_order_amount_cents" integer NOT NULL DEFAULT '0', "report_day_cutoff_hour" smallint NOT NULL DEFAULT '6', "timezone" character varying NOT NULL, CONSTRAINT "CHK_store_settings_singleton" CHECK ("id" = 1), CONSTRAINT "PK_4da44f346b360f378f1489b6199" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TABLE "business_hours" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "day_of_week" smallint NOT NULL, "open_time" TIME NOT NULL, "close_time" TIME NOT NULL, CONSTRAINT "UQ_business_hours_day_of_week" UNIQUE ("day_of_week"), CONSTRAINT "CHK_business_hours_day_of_week_range" CHECK ("day_of_week" between 0 and 6), CONSTRAINT "PK_560a76077605005da835fe505a5" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TYPE "public"."user_role" AS ENUM('customer', 'admin', 'staff', 'rider')`);
        await queryRunner.query(`CREATE TABLE "users" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "role" "public"."user_role" NOT NULL DEFAULT 'customer', "email" citext NOT NULL, "google_id" character varying NOT NULL, "name" character varying NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "UQ_0bd5012aeb82628e07f6a1be53b" UNIQUE ("google_id"), CONSTRAINT "UQ_users_email" UNIQUE ("email"), CONSTRAINT "PK_a3ffb1c0c8416b9fc6f907b7433" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TABLE "staff_allowed_emails" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "email" citext NOT NULL, "role" "public"."user_role" NOT NULL, "active" boolean NOT NULL DEFAULT true, "invited_by" character varying, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "UQ_staff_allowed_emails_email" UNIQUE ("email"), CONSTRAINT "PK_7becf82072d696b5d0372cd9f00" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TYPE "public"."device_platform" AS ENUM('ios', 'android')`);
        await queryRunner.query(`CREATE TABLE "device_tokens" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "user_id" uuid NOT NULL, "expo_push_token" character varying NOT NULL, "platform" "public"."device_platform" NOT NULL, "active" boolean NOT NULL DEFAULT true, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "UQ_device_tokens_expo_push_token" UNIQUE ("expo_push_token"), CONSTRAINT "PK_84700be257607cfb1f9dc2e52c3" PRIMARY KEY ("id"))`);
        await queryRunner.query(`ALTER TABLE "device_tokens" ADD CONSTRAINT "FK_17e1f528b993c6d55def4cf5bea" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);

        // Fila única sembrada de store_settings (singleton, ver entidad).
        await queryRunner.query(
            `INSERT INTO "store_settings" ("id", "accepting_orders", "min_order_amount_cents", "report_day_cutoff_hour", "timezone") VALUES (1, true, 0, 6, 'America/Argentina/Buenos_Aires')`,
        );
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "device_tokens" DROP CONSTRAINT "FK_17e1f528b993c6d55def4cf5bea"`);
        await queryRunner.query(`DROP TABLE "device_tokens"`);
        await queryRunner.query(`DROP TYPE "public"."device_platform"`);
        await queryRunner.query(`DROP TABLE "staff_allowed_emails"`);
        await queryRunner.query(`DROP TABLE "users"`);
        await queryRunner.query(`DROP TYPE "public"."user_role"`);
        await queryRunner.query(`DROP TABLE "business_hours"`);
        await queryRunner.query(`DROP TABLE "store_settings"`);
    }

}
