import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { AuthService, LoginResult } from './auth.service';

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
}
