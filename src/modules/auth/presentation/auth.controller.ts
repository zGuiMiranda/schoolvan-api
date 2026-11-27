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
    summary: 'Inicia o login',
    description:
      'Redireciona o navegador para o provedor (hoje só google) com PKCE, state e nonce.',
  })
  login(@Param('provider') provider: string) {
    return this.oidc.start(provider);
  }

  @Public()
  @Get('oidc/:provider/callback')
  @Redirect()
  @ApiOperation({
    summary: 'Retorno do provedor',
    description:
      'Valida o código e o ID token, cria a sessão em cookie e volta para o frontend.',
  })
  callback(
    @Param('provider') provider: string,
    @Query() query: Record<string, string>,
  ) {
    return this.oidc.finish(provider, query);
  }

  @Get('me')
  @ApiCookieAuth()
  @ApiOperation({ summary: 'Usuário da sessão atual' })
  me(@CurrentUser() user: User) {
    return user;
  }

  @Post('sign-out')
  @HttpCode(204)
  @ApiCookieAuth()
  @ApiOperation({ summary: 'Encerra a sessão atual' })
  async signOut() {
    await this.signInService.signOut();
  }
}
