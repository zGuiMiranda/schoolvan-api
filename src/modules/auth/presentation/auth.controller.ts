import {
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Redirect,
} from '@nestjs/common';
import {
  CurrentUser,
  OidcService,
  Public,
  SignInService,
} from '@nestjs/authentication';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { User } from '../../users/domain/user.js';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly oidc: OidcService,
    private readonly signInService: SignInService,
  ) {}

  @Public()
  @Get('oidc/:provider/login')
  @Redirect()
  @ApiOperation({
    summary: 'Starts sign-in',
    description:
      'Redirects the browser to the provider (google only for now) with PKCE, state and nonce.',
  })
  login(@Param('provider') provider: string) {
    return this.oidc.start(provider);
  }

  @Public()
  @Get('oidc/:provider/callback')
  @Redirect()
  @ApiOperation({
    summary: 'Provider callback',
    description:
      'Validates the code and the ID token, creates the cookie session and returns to the frontend.',
  })
  callback(
    @Param('provider') provider: string,
    @Query() query: Record<string, string>,
  ) {
    return this.oidc.finish(provider, query);
  }

  @Get('me')
  @ApiCookieAuth()
  @ApiOperation({ summary: 'Current session user' })
  me(@CurrentUser() user: User) {
    return user;
  }

  @Post('sign-out')
  @HttpCode(204)
  @ApiCookieAuth()
  @ApiOperation({ summary: 'Ends the current session' })
  async signOut() {
    await this.signInService.signOut();
  }
}
