import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { FastifyReply } from 'fastify';

export interface HealthResponse {
  status: 'ok' | 'error';
  database: 'up' | 'down';
  postgis: boolean;
}

@Controller('health')
export class HealthController {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  @Get()
  async check(@Res() res: FastifyReply): Promise<void> {
    const body = await this.buildHealthResponse();
    const httpStatus =
      body.status === 'ok' ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE;
    res.status(httpStatus).send(body);
  }

  private async buildHealthResponse(): Promise<HealthResponse> {
    try {
      await this.dataSource.query('SELECT 1');
      return {
        status: 'ok',
        database: 'up',
        postgis: await this.checkPostgis(),
      };
    } catch {
      return { status: 'error', database: 'down', postgis: false };
    }
  }

  /** `true` si la extensión PostGIS está instalada en la base; `false` si no. */
  private async checkPostgis(): Promise<boolean> {
    try {
      await this.dataSource.query('SELECT PostGIS_Version()');
      return true;
    } catch {
      return false;
    }
  }
}
