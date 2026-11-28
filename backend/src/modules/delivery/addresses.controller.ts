import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AuthenticatedRequest, RolesGuard } from '../../common/roles.guard';
import { Address } from './entities/address.entity';
import { ZoneResolverService } from './zone-resolver.service';

interface CreateAddressRequest {
  label?: unknown;
  lat?: unknown;
  lng?: unknown;
  formattedAddress?: unknown;
  referenceNote?: unknown;
}

export interface AddressDto {
  id: string;
  label: string;
  lat: number;
  lng: number;
  formattedAddress: string;
  referenceNote: string | null;
  deliveryZoneId: string;
  deliveryFeeCents: number;
  etaMinMinutes: number;
  etaMaxMinutes: number;
}

const toAddressDto = (address: Address): AddressDto => ({
  id: address.id,
  label: address.label,
  lat: address.lat,
  lng: address.lng,
  formattedAddress: address.formattedAddress,
  referenceNote: address.referenceNote,
  deliveryZoneId: address.deliveryZoneId,
  deliveryFeeCents: address.deliveryZone.deliveryFeeCents,
  etaMinMinutes: address.deliveryZone.etaMinMinutes,
  etaMaxMinutes: address.deliveryZone.etaMaxMinutes,
});

/**
 * Alta y listado de direcciones del cliente. Cualquier usuario autenticado
 * administra sus propias direcciones (sin `@Roles(...)`): `userId` sale
 * siempre de `request.user.sub`, nunca del body, para que nadie pueda
 * crear o listar direcciones de otro usuario.
 */
@Controller('addresses')
@UseGuards(RolesGuard)
export class AddressesController {
  constructor(
    @InjectRepository(Address)
    private readonly addressRepo: Repository<Address>,
    private readonly zoneResolver: ZoneResolverService,
  ) {}

  @Post()
  async create(
    @Body() body: CreateAddressRequest,
    @Req() request: AuthenticatedRequest,
  ): Promise<AddressDto> {
    const label = this.assertNonEmptyString(body.label, 'label');
    const formattedAddress = this.assertNonEmptyString(
      body.formattedAddress,
      'formattedAddress',
    );
    const lat = this.assertFiniteNumber(body.lat, 'lat');
    const lng = this.assertFiniteNumber(body.lng, 'lng');
    const referenceNote =
      body.referenceNote === undefined || body.referenceNote === null
        ? null
        : this.assertNonEmptyString(body.referenceNote, 'referenceNote');

    const zone = await this.zoneResolver.resolveZoneForPoint(lat, lng);
    if (!zone) {
      throw new BadRequestException(
        'La dirección está fuera del área de reparto',
      );
    }

    const address = this.addressRepo.create({
      userId: request.user.sub,
      label,
      lat,
      lng,
      formattedAddress,
      referenceNote,
      deliveryZoneId: zone.id,
    });
    const saved = await this.addressRepo.save(address);
    saved.deliveryZone = zone;
    return toAddressDto(saved);
  }

  @Get()
  async findMine(
    @Req() request: AuthenticatedRequest,
  ): Promise<AddressDto[]> {
    const addresses = await this.addressRepo.find({
      where: { userId: request.user.sub },
      relations: ['deliveryZone'],
      order: { createdAt: 'DESC' },
    });
    return addresses.map(toAddressDto);
  }

  private assertNonEmptyString(value: unknown, field: string): string {
    if (typeof value !== 'string' || value.trim().length === 0) {
      throw new BadRequestException(`${field} debe ser un string no vacío`);
    }
    return value;
  }

  private assertFiniteNumber(value: unknown, field: string): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new BadRequestException(`${field} debe ser un número finito`);
    }
    return value;
  }
}
