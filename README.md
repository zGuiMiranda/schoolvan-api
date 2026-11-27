# van-escolar-backend

API do app de gestão de van escolar: alunos que a van leva, contratos, mensalidades, pagamentos e quem está em atraso, com notificação push para quem opera a van. Projeto de estudo, feito para rodar de graça.

São dois repositórios:

- **`van-escolar-backend`** (este): API em NestJS 12 (ESM, Node 24, OpenTelemetry, pino). Nasceu do [esqueleto-nest](https://github.com/zGuiMiranda/esqueleto-nest).
- **`van-escolar-mobile`**: app em **React Native com Expo**, só para **Android**, usado pelas pessoas que operam a van. Ver [App mobile](#app-mobile-react-native).

> **Estado atual:** o código ainda é o do esqueleto. Este README é o desenho alvo e a ordem de construção está em [Roadmap](#roadmap).

## Sumário

- [Princípios](#princípios)
- [App mobile (React Native)](#app-mobile-react-native)
- [Escopo](#escopo)
- [Glossário](#glossário)
- [Regras de negócio](#regras-de-negócio)
- [Modelo de dados](#modelo-de-dados)
- [Situação da mensalidade](#situação-da-mensalidade)
- [Usuários, operação e RBAC](#usuários-operação-e-rbac)
- [Autenticação no app](#autenticação-no-app)
- [Arquitetura](#arquitetura)
- [Fila e eventos](#fila-e-eventos)
- [Jobs agendados](#jobs-agendados)
- [Notificações push](#notificações-push)
- [Pix](#pix)
- [API](#api)
- [Observabilidade](#observabilidade)
- [Infraestrutura gratuita](#infraestrutura-gratuita)
- [Segurança e LGPD](#segurança-e-lgpd)
- [Testes](#testes)
- [Roadmap](#roadmap)
- [Decisões em aberto](#decisões-em-aberto)
- [Rodando localmente](#rodando-localmente)

## Princípios

1. **Só serviços gratuitos.** Nada que cobre por uso no caminho principal. Onde o gratuito tem limite, o limite está anotado.
2. **Situação se calcula, não se grava.** "Em atraso" é uma consulta sobre mensalidades e pagamentos, nunca um campo atualizado à mão.
3. **Dinheiro não some.** Pagamento lançado não se apaga: se estorna, com quem e por quê.
4. **Idempotência em tudo que repete.** Job que roda duas vezes, mensagem entregue duas vezes e toque duplo no botão produzem o mesmo resultado que uma vez.
5. **Bem estruturado de propósito.** Fila, outbox e eventos existem também como estudo: o volume não exige, o aprendizado sim.

## App mobile (React Native)

O cliente desta API é um app React Native, só Android, no repositório `van-escolar-mobile`. Quem usa são os membros da operação (as pessoas que operam a van). Os pais não têm app.

| Peça | Escolha | Por quê |
|---|---|---|
| Base | Expo com **dev build** (não o Expo Go) | Login Google nativo e leitura de notificações do banco exigem código nativo, que o Expo Go não carrega |
| Plataforma | Só Android | Simplifica build, push e o `NotificationListenerService` da fase 6, que não existe no iOS |
| Build do APK | `eas build --local` ou `npx expo run:android` | Gratuito, sem gastar a cota de build na nuvem do EAS |
| Login | `@react-native-google-signin/google-signin` | Login nativo; o ID token vai para `POST /auth/google` (ver [Autenticação no app](#autenticação-no-app)) |
| Tokens | `expo-secure-store` | Guarda access e refresh no Android Keystore, nunca no AsyncStorage |
| Dados da API | TanStack Query | Cache, refetch ao voltar para o app, e invalidação depois de lançar pagamento |
| Client da API | Gerado do OpenAPI desta API (`openapi-typescript` ou `orval`) | O contrato não diverge entre os repositórios: campo renomeado aqui quebra o build lá |
| Push | `expo-notifications` com Firebase Cloud Messaging | Gratuito; o token do aparelho vai para `POST /devices` |
| Deep link | Do push para a tela certa (atrasos, pagamento, sugestão) | O toque no resumo diário abre a lista de quem deve |
| Cobrança por WhatsApp | Link `wa.me` com a mensagem pronta, aberto pelo app | Gratuito e sem API; fica disponível, mas cobrar não é o foco agora |
| Leitura do Pix recebido (fase 6) | `NotificationListenerService` via módulo nativo (config plugin do Expo) | Lê só a lista fixa de apps de banco e envia só valor, nome do pagador e horário |
| Offline | Não no MVP | Sincronização offline é um projeto à parte; o app exige conexão |

**Telas do MVP**

- Login com Google
- Painel: a receber no mês, recebido, em atraso, quem deve
- Alunos (filtro por escola e período) e cadastro de aluno, responsável e escola
- Contrato do aluno, com valor do primeiro mês e encerramento (só `admin`)
- Mensalidades do aluno, com situação e pagamentos de cada uma
- Lançar pagamento e estornar (estorno só `admin`)
- Membros e convites (só `admin`)

As telas escondem o que o papel do usuário não pode fazer, mas quem decide é a API: o app nunca é a barreira de permissão.

## Escopo

**Dentro (MVP)**

- Cadastro de responsáveis, escolas, alunos e contratos.
- Geração mensal das mensalidades, a partir do mês em que o aluno entrou na van.
- Lançamento manual de pagamento, inclusive parcial, e estorno.
- Painel: a receber no mês, recebido, em atraso.
- Push para os membros da operação: resumo diário de vencimentos e atrasos, e aviso de pagamento lançado por outro membro.
- Duas pessoas usando, com papéis diferentes.

**Depois do MVP**

- Pix "copia e cola" estático por mensalidade.
- Sugestão automática de baixa lendo a notificação do app do banco no Android.
- Baixa automática por webhook de PSP (tem custo por transação, por isso é opcional).

**Fora**

- Cobrar o responsável pelo sistema (mensagem automática, e-mail, SMS). A ideia agora é gestão, não cobrança.
- Multa e juros por atraso: atraso gera só lembrança.
- App para os pais.
- iOS.
- Modo offline.

## Glossário

| Termo | Significado |
|---|---|
| **Operação** | A van (o negócio). Todo dado pertence a uma operação. |
| **Membro** | Usuário com acesso a uma operação, com um papel (`admin` ou `operador`). |
| **Responsável** | Quem responde pelo aluno e paga. Um responsável pode ter vários alunos. |
| **Escola** | Onde o aluno estuda. Cadastro próprio para não duplicar nomes e para agrupar a rota. |
| **Aluno** | Criança transportada. Tem um responsável, uma escola, série, período e endereço. |
| **Contrato** | O acordo de transporte de um aluno: tipo de trajeto, mensalidade, dia de vencimento, mês de entrada e de saída. |
| **Competência** | O mês a que uma mensalidade se refere (`2027-03`). |
| **Mensalidade** | A cobrança de uma competência de um contrato. No código, `charge`. |
| **Pagamento** | Valor recebido contra uma mensalidade. Pode ser parcial. |
| **Estorno** | Anulação de um pagamento lançado por engano. O registro fica. |

## Regras de negócio

**Contrato**

- **RN-01** O tipo de trajeto é `ida_e_volta`, `so_ida` ou `so_volta`.
- **RN-02** O período do aluno é `manha`, `tarde`, `noite` ou `integral`.
- **RN-03** A mensalidade é um valor inteiro em reais (85, 185, 200). A API recusa centavos na entrada. No banco o valor é guardado em centavos (`18500`): o Pix exige o valor com duas casas, e isso evita migração se um dia houver valor quebrado.
- **RN-04** O dia de vencimento é do contrato, de 1 a 31. Num mês que não tem esse dia, o vencimento cai no último dia do mês (dia 31 vence em 28 ou 29 de fevereiro).
- **RN-05** Um aluno tem no máximo um contrato ativo.
- **RN-06** O contrato começa numa data de entrada. A primeira competência é o mês dessa data.
- **RN-07** O contrato termina com o encerramento, que informa o mês de saída. Nenhuma mensalidade é gerada depois dele.
- **RN-08** Mudar o valor da mensalidade vale a partir da próxima competência gerada. Mensalidades já geradas não mudam.

**Mensalidades**

- **RN-10** Todo mês é cobrado, de janeiro a dezembro, inclusive as férias de julho e dezembro, da competência de entrada até a de saída.
- **RN-11** Cada mensalidade copia o valor do contrato no momento em que é gerada.
- **RN-12** Existe no máximo uma mensalidade por contrato e competência (restrição única no banco).
- **RN-13** O primeiro mês é proporcional por acordo, não por fórmula: ao criar o contrato, informa-se opcionalmente o valor do primeiro mês. Sem ele, vale a mensalidade cheia.
- **RN-14** Se a entrada acontece depois do dia de vencimento do mês, a primeira mensalidade vence na data de entrada, e não num dia que já passou.
- **RN-15** O `admin` pode ajustar o valor de uma mensalidade em aberto (desconto, saída no meio do mês, outro acordo), informando o motivo. O ajuste fica registrado. É o mesmo mecanismo da RN-13, usado depois.
- **RN-16** Uma mensalidade pode ser cancelada pelo `admin`, com motivo. A cancelada sai de "a receber" e de "em atraso".

**Pagamentos**

- **RN-20** O pagamento é lançado em reais inteiros, com data, forma (`pix`, `dinheiro`, `outro`) e origem (`manual`, `sugestao_android`, `psp`).
- **RN-21** O pagamento pode ser parcial. A soma dos pagamentos válidos de uma mensalidade não pode passar do valor dela (422).
- **RN-22** Pagamento não se apaga. O estorno marca quem estornou, quando e por quê, e o valor deixa de contar.
- **RN-23** O lançamento aceita `Idempotency-Key`: o mesmo toque repetido pelo app (rede lenta, toque duplo) não duplica o pagamento.

**Lembranças**

- **RN-30** Atraso não gera multa nem juros. Gera lembrança no resumo diário.
- **RN-31** "Vencendo" é mensalidade em aberto com vencimento nos próximos 3 dias (inclui hoje).

## Modelo de dados

Postgres, com migrations versionadas. Todas as tabelas de negócio têm `operation_id` e todo acesso filtra por ele.

```
users            id, email (único), name, picture, google_sub (único), created_at
operations       id, name, pix_key?, pix_receiver_name?, pix_city?, created_at
memberships      id, operation_id, user_id, role [admin|operador], created_at
                 único (operation_id, user_id)
invitations      id, operation_id, email, role, invited_by, expires_at, accepted_at?
                 único (operation_id, email) entre convites não aceitos

guardians        id, operation_id, name, phone, email?, notes?
schools          id, operation_id, name, neighborhood?
                 único (operation_id, nome normalizado)
students         id, operation_id, guardian_id, school_id, name, grade, period,
                 street, number, neighborhood, complement?, created_at
contracts        id, operation_id, student_id, trip_type, monthly_fee_cents, due_day,
                 start_date, end_month?, ended_at?, end_reason?, created_by, created_at
                 único parcial (student_id) onde ended_at é nulo

charges          id, operation_id, contract_id, reference_month (1º dia do mês),
                 amount_cents, due_date, cancelled_at?, cancelled_by?, cancel_reason?,
                 created_at
                 único (contract_id, reference_month)
                 índice (operation_id, due_date)
charge_adjustments
                 id, charge_id, previous_cents, new_cents, reason, adjusted_by, adjusted_at

payments         id, operation_id, charge_id, amount_cents, paid_on, method, origin,
                 external_id? (único, para deduplicar Android e PSP),
                 registered_by, registered_at,
                 reversed_at?, reversed_by?, reversal_reason?
                 índice (charge_id) onde reversed_at é nulo

devices          id, user_id, fcm_token (único), last_seen_at, created_at
refresh_tokens   store do @nestjs/authentication (rotação e detecção de reuso)
nest_outbox.*    tabelas do @nestjs/outbox (mensagens, dead letters, inbox)
```

**Por que assim**

- `charges.amount_cents` copia o valor do contrato (RN-11). Reajuste no contrato não reescreve o passado.
- `charge_adjustments` guarda o histórico de ajustes (RN-15): a mensalidade tem o valor atual, a tabela tem como ele chegou lá.
- Pagamento estornado continua na tabela (RN-22). Toda soma usa só os não estornados.
- `external_id` único torna a baixa vinda de fora idempotente: a mesma notificação do banco ou o mesmo webhook não cria dois pagamentos.
- Dados do aluno são o mínimo útil para a rota: nada de CPF, data de nascimento ou foto da criança.

## Situação da mensalidade

Calculada a cada consulta (view `charge_status` ou consulta única no repositório), com `pago = soma dos pagamentos não estornados` e `hoje` no fuso `America/Sao_Paulo`:

| Situação | Condição |
|---|---|
| `cancelada` | `cancelled_at` preenchido |
| `paga` | `pago >= amount_cents` |
| `atrasada` | `pago < amount_cents` e `hoje > due_date` |
| `vencendo` | `pago < amount_cents` e `due_date` entre hoje e hoje + 3 dias |
| `em_aberto` | demais casos com `pago < amount_cents` |

`parcial` não é uma situação à parte: é `pago > 0` em qualquer situação não paga, exibido como "R$ 100 de R$ 185".

**Quem está devendo** = responsáveis com ao menos uma mensalidade `atrasada`, com o total em aberto somado por responsável.

## Usuários, operação e RBAC

São duas pessoas na mesma operação. O desenho já trata operação como tenant: outra van poderia usar com os dados isolados, sem retrabalho.

**Entrada só por convite.** Login Google sozinho não dá acesso. O `admin` convida um e-mail com um papel. No primeiro login daquele e-mail, o convite vira membro. E-mail sem convite nem vínculo recebe 403. O primeiro `admin` é criado por um comando de seed.

**Papéis**

| Ação | admin | operador |
|---|:-:|:-:|
| Ver alunos, contratos, mensalidades, pagamentos e painel | sim | sim |
| Criar e editar responsável, escola e aluno | sim | sim |
| Criar contrato, mudar mensalidade e vencimento, encerrar contrato | sim | não |
| Ajustar valor ou cancelar mensalidade | sim | não |
| Lançar pagamento | sim | sim |
| Estornar pagamento | sim | não |
| Convidar, mudar papel e remover membro | sim | não |
| Configurar chave Pix da operação | sim | não |

**Como se aplica**

- `@nestjs/authorization`: uma policy por recurso, `@Can(Policy, 'acao')` em cada rota. O pacote nega rota que não declara permissão, então rota nova nasce fechada.
- O papel é lido do banco a cada request (pela membership), não do token. Mudar o papel vale na hora.
- Isolamento por operação: a operação vem da membership do usuário, nunca de um id enviado pelo app. Recurso de outra operação responde 404, não 403, para não confirmar que existe.
- Teste obrigatório por recurso: usuário da operação A não lê nem altera nada da operação B, e `operador` recebe 403 nas ações de `admin`.

## Autenticação no app

O esqueleto faz login por redirect e sessão em cookie, que é fluxo de navegador. No app, o login é nativo:

```
app (Android)                                   API
  | Google Sign-In nativo                         |
  | (@react-native-google-signin)                 |
  |   -> ID token (aud = Web client ID)           |
  |--- POST /auth/google { idToken } ------------>|
  |                                               | valida no JWKS do Google:
  |                                               |   assinatura, iss, aud, exp,
  |                                               |   email_verified
  |                                               | acha usuário (google_sub) ou
  |                                               |   aceita convite pendente do e-mail
  |<-- { accessToken (15 min), refreshToken } ----| TokenService.issue()
  |                                               |
  | guarda no expo-secure-store (Android Keystore)|
  |--- Authorization: Bearer <access> ----------->| JwtBearerProvider
  |--- POST /auth/token/refresh ----------------->| refresh rotativo: reuso de um
  |                                               |   token já gasto revoga a família
  |--- POST /auth/token/revoke ------------------>| logout
```

- Peças do `@nestjs/authentication`: `JwksClient` e `JwtVerifier` para o ID token do Google; `TokenService` e `JwtBearerProvider` para os tokens da API; um `RefreshTokenStore` em Postgres (o em memória não serve em produção).
- O ID token é emitido para o **Web client ID** do projeto Google (é o `aud` que a API confere), mesmo o login acontecendo no app Android. O Android client ID existe só para o Google reconhecer o app (pacote + SHA-1).
- Sai do esqueleto: rotas de OIDC por redirect, sessão em cookie, CSRF por origem (sem cookie, sem CSRF) e o repositório de usuário em memória.

## Arquitetura

Hexagonal por módulo, como no esqueleto: `domain/` (modelo, regras e ports) · `application/` (casos de uso) · `infrastructure/` (Drizzle, SQS, FCM) · `presentation/` (controllers, DTOs, policies).

**Módulos**

| Módulo | Responsabilidade |
|---|---|
| `auth` | Login Google, tokens, convites |
| `operations` | Operação, membros, papéis, configuração Pix |
| `registry` | Responsáveis, escolas, alunos |
| `contracts` | Contratos, encerramento, reajuste |
| `billing` | Geração de mensalidades, ajustes, cancelamento, situação, painel |
| `payments` | Lançamento, estorno, sugestões de baixa |
| `notifications` | Dispositivos, resumo diário, push via FCM |
| `messaging` | Outbox, publicação e consumo de fila |
| `health` | Liveness e readiness |

**Stack**

| Peça | Escolha | Observação |
|---|---|---|
| Banco | Postgres | |
| Acesso a dados | Drizzle + `drizzle-kit` para migrations | `@nestjs/drizzle` é first-party mas está em 0.0.x; se atrapalhar, usar o Drizzle direto num provider |
| Validação | Zod com `StandardSchemaValidationPipe` do Nest 12 | O mesmo schema gera o OpenAPI |
| Autorização | `@nestjs/authorization` (0.1.x) | |
| Outbox | `@nestjs/outbox` com `PostgresOutboxStore` via `fromDrizzle` (0.1.x) | |
| Idempotência HTTP | `@nestjs/idempotency` (0.0.x) | No lançamento de pagamento |
| Fila | AWS SQS, ElasticMQ no local | Via `@aws-sdk/client-sqs` atrás de um port |
| Push | Firebase Cloud Messaging via `firebase-admin` | |

Os pacotes first-party do Nest 12 em 0.x são novos: cada um entra atrás de um port do domínio, para poder ser trocado sem mexer nas regras.

## Fila e eventos

O volume não exige fila. Ela está aqui como estudo e pelo único lugar onde é o padrão certo: receber algo de fora (webhook de Pix, sugestão do Android), responder rápido e processar depois, com retry.

**Por que outbox.** "Gravar o pagamento e publicar o evento" são duas escritas em sistemas diferentes. Se o processo cair entre as duas, o evento some ou sai sem o pagamento existir. Com o outbox, o evento é gravado na mesma transação do pagamento, e um relay publica depois do commit, com retry e dead-letter.

```
caso de uso ── transação Postgres ─┬─ INSERT payments
                                   └─ outbox.add(tx, payment.registered)
                                        │
                         relay (após o commit, com retry)
                                        │
                                        v
                                   SQS standard ── DLQ (após 5 tentativas)
                                        │
                                   worker (long polling 20 s)
                                        │
                       handler idempotente (inbox do outbox deduplica)
                                        │
                                        v
                                  FCM (push)
```

**Mensagens**

| Tópico | Quem publica | Quem consome |
|---|---|---|
| `charges.generate-due` | gatilho diário | gera as mensalidades que faltam (ver [Jobs](#jobs-agendados)) |
| `notifications.daily-digest` | gatilho diário | monta e envia o resumo para cada membro |
| `payment.registered` | lançamento de pagamento | push para os outros membros da operação |
| `payment.suggested` | sugestão vinda do Android | casa com mensalidade e pede confirmação por push |
| `pix.received` | webhook de PSP (fase opcional) | baixa automática |

**Port.** O domínio conhece só `MessagePublisher`/`MessageConsumer`. Adaptadores: SQS em produção, ElasticMQ (compatível com SQS) no `docker-compose`, e em memória nos testes.

**Worker.** O mesmo código da API, com outro ponto de entrada (`dist/worker.js`), que só consome a fila. Em host pequeno pode rodar no mesmo processo da API, ligado por variável de ambiente.

## Jobs agendados

Hospedagem gratuita costuma "dormir" sem tráfego, e aí um `@Cron` dentro do app não roda. Por isso o relógio fica fora:

- Um agendador externo gratuito (GitHub Actions agendado ou cron-job.org) chama `POST /internal/daily-tick` todo dia às 7h de Brasília, com um segredo no header.
- A rota só enfileira `charges.generate-due` e `notifications.daily-digest` e responde 202.

**Geração de mensalidades, à prova de falha**

- Para cada contrato ativo, gera **todas** as competências que faltam da entrada até o mês atual, não só o mês corrente. Se o gatilho falhar uma semana, o próximo corrige sozinho.
- Cada mensalidade entra com `INSERT ... ON CONFLICT (contract_id, reference_month) DO NOTHING`. Rodar duas vezes, ou em duas instâncias ao mesmo tempo, dá o mesmo resultado. A restrição única do banco resolve a concorrência, sem lock e sem flag de "já rodou".
- O app também chama a geração ao abrir o painel, pelo mesmo caminho idempotente. O dado fica certo mesmo sem o gatilho.

## Notificações push

Quem recebe: os aparelhos dos membros da operação. Os pais não recebem nada.

| Push | Quando | Para quem | Agrupamento |
|---|---|---|---|
| Resumo diário | Uma vez por dia, às 8h | Todos os membros | Um único push: "2 vencem até sexta, 4 em atraso (R$ 740)". Não envia se não houver nada. |
| Pagamento lançado | Na hora | Os **outros** membros (quem lançou não recebe) | Mesma `tag` Android por tipo: um push novo substitui o anterior na bandeja em vez de empilhar |
| Possível pagamento | Na hora, ao chegar sugestão do Android ou PSP | Todos os membros | Um por pagamento, com ação "confirmar" |

**Regras**

- O resumo não grava "já avisei": é recalculado da situação das mensalidades. Pagou, some do resumo seguinte.
- O toque abre a tela certa (deep link para atrasos ou para o pagamento).
- Token FCM que volta inválido no envio é apagado de `devices`, para a lista não crescer com aparelhos mortos.
- O app registra o token no login e quando o FCM o renova (`POST /devices`).

## Pix

**Fase 1: copia e cola estático (grátis).** Com a chave Pix da operação, o valor em aberto e o nome e cidade do recebedor, a API monta o BR Code (padrão EMV do Banco Central) da mensalidade. O app mostra o QR e o "copia e cola" para compartilhar. O dinheiro cai na conta de sempre e a baixa é manual. Ninguém avisa o sistema que o Pix caiu.

**Fase 2: sugestão pela notificação do banco (grátis, só Android).** Um `NotificationListenerService` no app lê as notificações de **uma lista fixa** de apps de banco ("Pix recebido de MARIA SILVA R$ 185,00").

- O app extrai só valor, nome do pagador e horário. O texto completo nunca sai do aparelho.
- Manda isso para `POST /payments/suggestions` com um `external_id` (hash da notificação), o que deduplica a mesma notificação.
- A API casa a sugestão com a mensalidade em aberto, pelo nome normalizado do responsável e pelo valor igual ao saldo.
- A sugestão gera um push "possível pagamento: confirmar?". **Nunca dá baixa sozinha.** O texto da notificação muda quando o banco quer, e irmãos com o mesmo valor ficam ambíguos.

**Fase opcional: PSP com webhook (pago).** Cobrança Pix dinâmica com `txid` = id da mensalidade. O PSP chama `POST /webhooks/pix/{psp}`, a API confere a assinatura, enfileira e responde 200, e o worker dá baixa pelo `txid`. Efí, Asaas e Mercado Pago oferecem isso, mas cobram por Pix recebido (alguns com cota gratuita mensal). Conferir antes de escolher.

As três fases entram pelo mesmo caso de uso de "pagamento recebido". Trocar a origem não mexe nas regras.

## API

Prefixo `/api/v1`, exceto `health` e as rotas internas. Toda rota exige token, exceto as marcadas como públicas. Parâmetro dinâmico sempre no fim do caminho.

| Método e rota | Papel | Descrição |
|---|---|---|
| `POST /auth/google` | pública | Troca o ID token do Google por tokens da API |
| `POST /auth/token/refresh` | pública | Novo par de tokens |
| `POST /auth/token/revoke` | pública | Logout |
| `GET /me` | membro | Usuário, operação e papel |
| `GET /operation/members` | membro | Membros |
| `POST /operation/invitations` | admin | Convida um e-mail com papel |
| `PATCH /operation/members/role/:id` | admin | Muda o papel |
| `DELETE /operation/members/:id` | admin | Remove membro |
| `PUT /operation/pix` | admin | Chave Pix, nome e cidade do recebedor |
| `GET, POST /guardians` · `GET, PATCH /guardians/:id` | membro | Responsáveis |
| `GET, POST /schools` · `PATCH /schools/:id` | membro | Escolas |
| `GET, POST /students` · `GET, PATCH /students/:id` | membro | Alunos (filtro por escola e período) |
| `POST /contracts` | admin | Cria contrato (valor opcional do primeiro mês) |
| `PATCH /contracts/:id` | admin | Muda mensalidade ou vencimento (vale para as próximas) |
| `POST /contracts/termination/:id` | admin | Encerra no mês de saída |
| `GET /charges` | membro | Filtros: situação, competência, responsável, escola |
| `PATCH /charges/amount/:id` | admin | Ajusta o valor com motivo |
| `POST /charges/cancellation/:id` | admin | Cancela com motivo |
| `POST /charges/generation` | membro | Gera as competências que faltam (idempotente) |
| `GET /charges/pix/:id` | membro | BR Code e QR da mensalidade (fase 1) |
| `POST /payments` | membro | Lança pagamento (`Idempotency-Key`) |
| `POST /payments/reversal/:id` | admin | Estorna com motivo |
| `GET /payments` | membro | Histórico com filtros |
| `POST /payments/suggestions` | membro | Sugestão vinda do Android (fase 2) |
| `POST /payments/suggestions/confirmation/:id` | membro | Confirma a sugestão como pagamento |
| `GET /dashboard` | membro | A receber no mês, recebido, em atraso, quem deve |
| `POST /devices` · `DELETE /devices` | membro | Registra ou remove token FCM |
| `POST /internal/daily-tick` | segredo | Gatilho do agendador externo |
| `POST /webhooks/pix/:psp` | assinatura | Webhook de PSP (fase opcional) |
| `GET /health` · `GET /health/readiness` | pública | Liveness e prontidão (banco e fila) |

O OpenAPI gerado pelo Nest é o contrato com o app: o repositório mobile gera o client TypeScript a partir dele (`openapi-typescript` ou `orval`). Renomear um campo aqui quebra o build de lá, em vez de virar `undefined` em produção.

## Observabilidade

Herdada do esqueleto: traces OpenTelemetry por OTLP, métricas Prometheus na porta 9464, e logs pino em JSON com `trace_id`. Destino gratuito: **Grafana Cloud free**, que recebe OTLP direto (traces, métricas e logs) dentro das cotas do plano.

**Métricas de negócio**

- `charges_generated_total`
- `payments_registered_total{origin}`
- `payments_reversed_total`
- `push_sent_total{type,result}`
- `queue_messages_total{topic,result}`
- `daily_tick_last_success_timestamp`

**Alertas (Grafana, grátis)**

- O gatilho diário não rodou há mais de 26 horas.
- Mensagem na DLQ.
- Taxa de falha de push acima do normal.

**Trace ponta a ponta.** O contexto do trace vai nos atributos da mensagem SQS, e o worker continua o mesmo trace. Um pagamento aparece do `POST` até o push.

**Logs sem dados pessoais.** Nome, telefone e endereço de aluno ou responsável não vão para log. Usa-se o id.

## Infraestrutura gratuita

Limites e regras de plano gratuito mudam. Conferir na hora de configurar.

| Peça | Opção | Atenção |
|---|---|---|
| Postgres | Neon free ou Supabase free | Supabase pausa o projeto depois de dias sem uso |
| API e worker | Oracle Cloud Always Free (VM) | Não dorme, o que é bom para o consumidor da fila. Dá mais trabalho de configurar. |
| API (alternativa) | Render ou Koyeb free | Dorme sem tráfego e a primeira request demora. O consumidor da fila para enquanto dorme. |
| Fila | AWS SQS | 1 milhão de requisições/mês no free tier permanente. Long polling de 20 s gasta cerca de 130 mil/mês por consumidor. A conta AWS pede cartão: criar alarme de billing em US$ 1. |
| Fila local | ElasticMQ no `docker-compose` | Compatível com a API do SQS |
| Push | Firebase Cloud Messaging | Gratuito |
| Login | Google Identity | Gratuito |
| Observabilidade | Grafana Cloud free | Cotas de série, log e trace por mês |
| Agendador | GitHub Actions `schedule` ou cron-job.org | Actions pode atrasar alguns minutos, o que não importa aqui |
| Backup | GitHub Actions com `pg_dump` diário, criptografado (`age`), guardado fora do banco | Plano free de banco não é backup |
| APK | `eas build --local` ou `npx expo run:android` | Não gasta a cota de build na nuvem |

## Segurança e LGPD

- **Dados de menores.** Nome, escola, período e endereço de uma criança juntos dizem onde ela está a cada hora. Só membros da operação veem, e não existe rota pública com esses dados.
- **Mínimo necessário.** Nada de CPF, data de nascimento ou foto do aluno. Do responsável, só nome e telefone, e opcionalmente e-mail.
- **Isolamento.** Toda consulta filtra pela operação do usuário, com teste A×B por recurso.
- **Tokens no aparelho.** No `expo-secure-store`, nunca no AsyncStorage.
- **Entrada.** Só por convite. Login Google sem convite recebe 403.
- **Rotas internas.** `/internal/*` exige segredo no header. Webhook confere a assinatura do PSP.
- **Logs.** Sem dados pessoais, sem token, sem query string (herdado do esqueleto).
- **Aluno que sai.** O contrato encerrado mantém o histórico financeiro. Os dados de endereço do aluno podem ser apagados (anonimizados) depois de um prazo a definir, sem perder mensalidades e pagamentos.
- **Backup** criptografado e fora do provedor do banco.

## Testes

Vitest, cobertura mínima de 80% nas quatro métricas (herdado). Casos que precisam existir:

**Regras**

- Vencimento no dia 31 em fevereiro, abril e em ano bissexto.
- Primeiro mês com valor acordado e sem valor (cheio).
- Entrada depois do dia de vencimento (RN-14).
- Reajuste não altera mensalidades já geradas.
- Encerramento para a geração.

**Geração**

- Rodar duas vezes não duplica.
- Duas execuções concorrentes geram uma mensalidade por competência.
- Gatilho parado por um mês: o próximo gera o que faltou.

**Situação**

- Paga, parcial, vencendo, atrasada, cancelada e estornada, com o fuso de São Paulo virando o dia.

**Pagamento**

- Acima do saldo recebe 422.
- `Idempotency-Key` repetida não duplica.
- Estorno devolve a mensalidade para em aberto.

**Autorização**

- Matriz de papéis completa.
- Operação A não acessa B.
- E-mail sem convite recebe 403.

**Mensageria**

- Pagamento e evento na mesma transação: falhou um, não grava nenhum.
- Mensagem entregue duas vezes gera um push.

**Auth**

- Fluxo `POST /auth/google` contra um Google falso (o esqueleto já tem um em `test/support/fake-google.ts`).
- Refresh reusado revoga a família.

## Roadmap

| Fase | Entrega |
|---|---|
| **0. Base** | Postgres + Drizzle + migrations. Auth mobile (`POST /auth/google`, bearer e refresh com store em Postgres). Operação, membros, convites, papéis. Remove sessão em cookie e stores em memória. Seed do primeiro admin. |
| **1. Cadastro** | Responsáveis, escolas, alunos, contratos (com primeiro mês acordado e encerramento). |
| **2. Mensalidades** | Geração idempotente com recuperação de meses perdidos, situação calculada, ajuste e cancelamento, painel. |
| **3. Pagamentos** | Lançamento manual com `Idempotency-Key`, estorno, histórico. |
| **4. Eventos e push** | Outbox, SQS (ElasticMQ local), worker, FCM, gatilho diário externo, resumo diário, push de pagamento para os outros membros. |
| **5. Pix estático** | BR Code e QR por mensalidade. |
| **6. Sugestão Android** | `POST /payments/suggestions`, casamento com mensalidade, confirmação por push. |
| **7. PSP (opcional, pago)** | Webhook com assinatura, baixa automática por `txid`. |

O app acompanha as mesmas fases no repositório mobile.

## Decisões em aberto

- **Hospedagem:** VM que não dorme (Oracle) ou serviço que dorme (Render/Koyeb) com o consumidor rodando só quando acorda.
- **Janela de "vencendo":** 3 dias está assumido.
- **Horário do resumo:** 8h está assumido.
- **Saída no meio do mês:** está coberta pelo ajuste de valor (RN-15). Confirmar se basta.
- **Prazo para anonimizar** o endereço de aluno que saiu.
- **PSP**, se a fase 7 acontecer.
- **Pacotes 0.x do Nest** (`drizzle`, `outbox`, `authorization`, `idempotency`): manter ou trocar por implementação própria atrás do mesmo port, se algum travar.

## Rodando localmente

Hoje roda o esqueleto. O compose ganha Postgres e ElasticMQ na fase 0.

```bash
cp .env.example .env    # preencher GOOGLE_CLIENT_ID e GOOGLE_CLIENT_SECRET
npm install
npm run start:dev       # http://localhost:3000, Swagger em /docs
npm test                # unitários e e2e, sem infraestrutura
npm run test:cov        # piso de 80%
npm run lint
docker compose up --build   # API + Jaeger (http://localhost:16686)
```

A instrumentação OpenTelemetry carrega com `node --import ./dist/instrumentation.js`, já embutido nos scripts e no Dockerfile.
