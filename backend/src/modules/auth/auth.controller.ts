import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { RolesGuard, AuthenticatedRequest } from '../../common/roles.guard';
import { AuthService, LoginResult, UserDto } from './auth.service';

interface GoogleLoginRequest {
  idToken: string;
}

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('google')
  @HttpCode(HttpStatus.OK)
  async loginWithGoogle(
    @Body() body: GoogleLoginRequest,
  ): Promise<LoginResult> {
    return this.authService.loginWithGoogle(body.idToken);
  }

  /**
   * Cualquier rol autenticado puede llamarlo — no lleva `@Roles(...)` —,
   * pero igual pasa por `RolesGuard`: es el endpoint que la app usa para
   * saber con quién está hablando, y el que hace observable la revocación
   * de un empleado (si la guard rechaza, `/auth/me` empieza a devolver 403
   * con el mismo JWT que antes funcionaba).
   */
  @Get('me')
  @UseGuards(RolesGuard)
  async me(@Req() request: AuthenticatedRequest): Promise<UserDto> {
    const user = await this.authService.getUserById(request.user.sub);
    if (!user) {
      throw new UnauthorizedException('Usuario no encontrado');
    }
    return user;
  }
}
