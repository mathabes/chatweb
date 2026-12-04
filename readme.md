## ChatWeb (front básico para testar o `ai-framework`)

### Hospedagem no Portainer (Docker Swarm)

O ChatWeb hospedado roda na stack `chatweb` do ambiente `primary`, atrás do Traefik na rede `network_public`. A imagem está definida em `compose.yaml` e é construída no nó único do Swarm. O endereço é `https://chatweb.zibb.com.br`.

O servidor Node exige login antes de servir o app e as rotas `/v1`. Ele encaminha ao `ai-framework` de produção (`https://api.zibb.com.br`) apenas as rotas usadas pelo ChatWeb. O modo `zibb-teste` é limitado à empresa configurada em `CHATWEB_TEST_COMPANY_ID`. O servidor lê o token de um Docker Secret e o encaminha nas requisições de mensagem. O backend valida o token em `zibb-teste` e no comando `#delete-user` do modo `simple`. O navegador não recebe esse token, a chave da Zibb nem a URL configurada no servidor.

No site publicado, **PROD** é o modo inicial. Para usar o `ai-framework` da sua máquina, inicie o backend na porta `8008` e rode `npm run dev` no ChatWeb atualizado, na porta `5173`. Depois escolha **DEV** no site publicado e permita o acesso a serviços locais se o Chrome ou Edge solicitar. O navegador usa `http://127.0.0.1:5173/chatweb-dev`; essa rota só atende à origem `https://chatweb.zibb.com.br` e o Vite encaminha as chamadas ao backend local, com a credencial local nas mensagens `zibb-teste`.

Segredos externos exigidos pela stack (nomes, nunca valores): `chatweb_password_hash` (hash scrypt do login), `chatweb_session_secret` (assinatura de sessão) e `chatweb_test_token` (token compartilhado com `CHATWEB_TEST_TOKEN` no Railway). A variável `CHATWEB_TEST_COMPANY_ID` deve corresponder a `ZIBB_CHATWEB_TEST_COMPANY_ID` no Railway. A chave `ZIBB_CHATWEB_TEST_API_KEY` fica exclusivamente no serviço `ai-framework` do Railway. Alterações de variáveis no Railway só passam a valer após redeploy desse serviço.

O DNS de `chatweb.zibb.com.br` precisa apontar para o mesmo destino público de `portainer2.zibb.com.br` para o Traefik emitir o certificado. Não publique a porta 3000 diretamente: o contêiner deve ser acessado somente pela rede interna do proxy. Sem DNS e certificado válidos, o login com cookie `Secure` não funciona normalmente no navegador.

### Diagnóstico das conversas hospedadas

No Portainer, abra **Services → chatweb_chatweb → Logs** para consultar uma linha JSON `chatweb_api` por chamada à API. Também é possível consultar pelo terminal com `python scripts/read-portainer-logs.py --request-id <ID>`; a senha é solicitada sem ser gravada. O campo `request_id` corresponde a `requestId` no painel **Detalhes (request/response)** do ChatWeb; em erros HTTP, o ID aparece também na mensagem. Use esse ID, o horário (`at`), `route` e `duration_ms` para localizar a chamada. `tools` mostra o nome, a duração e se cada função falhou; `slow_steps` mostra as etapas mais lentas; `model_ms` mostra a duração total da etapa de IA quando o backend a fornece. `upstream_header_ms` mede o tempo até a resposta do backend, e `upstream_status` distingue erro do backend de erro do proxy. A retenção segue a configuração de logs do Docker no host.

Esses logs não incluem texto das mensagens, telefones, respostas das funções, cookies nem credenciais. O corpo completo e os steps detalhados ficam visíveis somente no painel autenticado do ChatWeb durante a sessão. Para investigar uma falha depois que a página for fechada, consulte também os logs do serviço `ai-framework` no Railway pelo horário da chamada.

Para atualizar a imagem, execute `npm ci` e `VITE_HOSTED=true npm run build` (no PowerShell: `$env:VITE_HOSTED='true'; npm run build`). O `Dockerfile` constrói a aplicação completa; `Dockerfile.runtime` empacota apenas `dist` e `server.mjs` já compilados, como no deploy inicial. Construa uma nova imagem no nó do Swarm antes de atualizar a tag em `compose.yaml`. O Portainer não constrói imagens a partir de `build:` em stacks Swarm. Depois, atualize a stack. Use uma tag nova a cada versão.

Os testes criam customer, thread e possivelmente pedidos reais nas bases de produção. Em `zibb-teste`, uma reserva ou pedido pode afetar a operação da loja; só o disparo de WhatsApp fica desativado.

Front-end simples (Vite + React + TypeScript) com:

- **Tela de abertura**: informa `companyId`, `customerPhone` e (opcional) `customerName`.
- **Tela de conversa**: lista de mensagens + input no rodapé para enviar texto e ver a resposta da IA.

Ele integra com o backend do `ai-framework` usando **`simple`** ou **`zibb-teste`**:

- `POST /v1/messages/{provider}/{company_id}`
- Body mínimo: `{ "message": "...", "customer_phone": "..." }`

`zibb-teste` usa a entrada e a resposta do `simple`. No contexto das funções, ele aparece como `provider=zibb`, de modo que lojas, horários, reserva e registro do pedido usem as integrações reais da Zibb. **O pedido é gravado na Zibb e a janela escolhida é reservada/confirmada de verdade.** Apenas o disparo de mensagens WhatsApp fica desativado. Não exige número conectado. O endpoint é protegido por um token de teste no servidor e só aceita a empresa configurada.
Como no modo `simple`, a conversa cria customer, thread e pedido na base DW. Use dados de teste e identifique os pedidos de teste na operação da loja.

### Testar a Zona Sul sem número conectado

1. Na Zibb, como owner/admin da Zona Sul, abra **Configurações → Desenvolvedor → Chaves e endpoints → Nova chave**. Crie uma chave exclusiva para o ChatWeb. Ela é exibida uma única vez. Não vincule a um bot ou número de WhatsApp.
2. No `ai-framework/.env` **local**, configure `ZIBB_CHATWEB_TEST_API_KEY` com a chave criada na Zibb. `ZIBB_CHATWEB_TEST_COMPANY_ID`, `CHATWEB_TEST_TOKEN` e `AI_FRAMEWORK_BACKGROUND_JOBS=false` já foram preparados nesta máquina. Mantenha as configurações locais já usadas para banco, Redis, OpenAI e Algolia. Não coloque a chave Zibb no front. `ZIBB_CREDENTIAL_ENCRYPTION_KEY` deve ter o mesmo valor do `dw_admin_api` para testar posteriormente a chave oficial. As rotinas automáticas de encerramento de threads e renovação geral de reservas ficam desligadas no processo local; reservas da conversa continuam funcionando.
3. Inicie o `ai-framework` **na sua máquina**, dentro da pasta do projeto, com `uv run uvicorn app.api.main:app --host 127.0.0.1 --port 8008 --reload`. Confirme `http://127.0.0.1:8008/health_check` antes de iniciar o ChatWeb.
4. O arquivo local `chatweb/.env.local` já contém `CHATWEB_TEST_TOKEN` com o mesmo valor do `ai-framework/.env`. **Não** use prefixo `VITE_` para segredos. Reinicie o Vite se alterar qualquer um dos arquivos `.env`.
5. Inicie o ChatWeb com `npm install` e `npm run dev`. Escolha **API: DEV (proxy → 127.0.0.1:8008)**, **Tipo de teste: Zibb (pedido real, sem disparo de mensagens)** e **Company: Zona Sul**. Informe telefone e nome de teste; o CPF é solicitado na conversa. A requisição passa pelo proxy Vite para o backend local, que chama Zibb e `dw_admin_api` em produção.
6. Na conversa, informe um endereço coberto pela Matriz, selecione a loja retornada, consulte e escolha uma janela, adicione produtos e finalize com pagamento offline. Confirme o resultado pelo `external_id` retornado e pelo pedido criado na Zibb. Uma compra de teste ocupa a janela e aparece no painel de pedidos.

No ChatWeb local, `zibb-teste` permite selecionar DEV ou PROD no campo **API**. PROD usa o proxy do Vite para `https://api.zibb.com.br` e usa `CHATWEB_TEST_TOKEN` do servidor local por padrão. Se o token do Railway for diferente, configure `CHATWEB_PROD_TEST_TOKEN` em `chatweb/.env.local` com o valor que o Railway usa em `CHATWEB_TEST_TOKEN` e reinicie o Vite. No site publicado, o modo PROD usa o Docker Secret da stack. Quando o número for conectado, a ativação normal do **Chatbot DW** na Zibb enviará outra chave ao `dw_admin_api`; o provider real `zibb` usará essa chave no banco. A chave manual de teste poderá ser removida do `.env` local e revogada na Zibb; o ChatWeb continuará apto a testar reservas e pedidos com a chave oficial, mantendo a autenticação separada do teste.

### Requisitos

- Node.js 18+ (recomendado)
- Backend `ai-framework` rodando em `http://127.0.0.1:8008`

### Como rodar

No diretório `chatweb/`:

```bash
npm install
npm run dev
```

Abra o navegador no endereço impresso pelo Vite (normalmente `http://localhost:5173`).

### Proxy (evita CORS no dev)

O projeto já vem com proxy no `vite.config.ts`:

- DEV encaminha `/v1/...` para `http://127.0.0.1:8008`.
- PROD encaminha `/prod-api/v1/...` para `https://api.zibb.com.br/v1/...`.

Se seu backend estiver em outra URL/porta, ajuste o `target` em `vite.config.ts`.

### Fluxo de uso

1. Preencha o formulário inicial:
   - **Tipo de teste**: escolha `Simple` ou `Zibb (pedido real, sem disparo de mensagens)`
   - **Company ID**: UUID da empresa no seu banco
   - **Telefone**: use somente dígitos (ex: `5511999999999`)
   - **Nome (opcional)**: ajuda a criar o customer no provider `simple`
2. Clique em **Iniciar conversa**
3. Envie mensagens no chat (Enter envia, Shift+Enter quebra linha)

### Observações

- Os dois modos criam o customer automaticamente se não existir (por `customer_phone`).
- A UI tenta renderizar a resposta usando `data.disparo.answer` (array normalizado) e faz fallback para `data.assistant_response.answer`.

