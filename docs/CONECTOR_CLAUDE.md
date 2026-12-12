# Conector do Claude (MCP)

O `server.js` expõe um servidor MCP em `/mcp`. Com ele, o Claude (claude.ai, apps e Claude Duet) consulta o CRM com o login de um usuário do sistema.

## Como funciona

- **Login:** OAuth 2.1. Ao adicionar o conector, o Claude abre uma página do próprio CRM pedindo e-mail e senha. O login é feito no Supabase, igual ao do app.
- **Permissões:** o token entregue ao Claude é a sessão do Supabase do usuário. Todas as consultas passam pelo RLS, então o Claude só vê as empresas (tenants) das quais o usuário é membro.
- **Somente leitura:** nenhuma ferramenta altera dados.

## Ferramentas

| Ferramenta | O que faz |
|---|---|
| `listar_empresas` | Empresas que o usuário acessa |
| `resumo_financeiro` | A receber e a pagar: em aberto, vencido, vence nos próximos dias, recebido/pago no mês |
| `listar_titulos` | Títulos a receber, com filtros por status, cliente, vencimento e data de pagamento |
| `buscar_clientes` | Clientes por nome, telefone ou e-mail, com total comprado e saldo devedor |
| `extrato_cliente` | Vendas do cliente com títulos, saldo devedor por venda e último pagamento |
| `listar_vendas` | Vendas de um período, com total |
| `listar_oportunidades` | Pipeline por estágio |
| `listar_contas_a_pagar` | Parcelas de contas a pagar |

Todas aceitam `tenant_id` opcional. Sem ele, usa a primeira empresa do usuário, como o app faz.

## Configuração do servidor

Variáveis de ambiente no lugar onde o `npm start` roda (por exemplo, Secrets do Replit):

| Variável | Valor |
|---|---|
| `MCP_PUBLIC_URL` | Endereço público HTTPS do sistema, sem barra no final. Ex.: `https://crm.seudominio.com.br` |
| `MCP_OAUTH_SECRET` | Texto aleatório longo, usado para assinar os dados do login. Gere com `openssl rand -base64 48`. Se mudar, o conector precisa ser reconectado. |
| `SUPABASE_URL` / `SUPABASE_ANON_KEY` | Os mesmos valores de `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` (essas também são aceitas) |
| `APP_TIMEZONE` | Opcional. Fuso usado para "hoje" e "vencido". Padrão `America/Sao_Paulo` |

Sem `MCP_PUBLIC_URL` e `MCP_OAUTH_SECRET`, o conector fica desligado e o app funciona como antes.

O servidor precisa estar acessível pela internet em HTTPS (o Claude se conecta a partir da nuvem).

## Adicionar no Claude

1. No claude.ai: **Configurações → Conectores → Adicionar conector personalizado**.
2. Nome: `Guardian CRM`. URL: `https://<seu-domínio>/mcp`.
3. Clique em **Conectar**, entre com o e-mail e a senha do CRM.
4. Os conectores da conta Claude ficam disponíveis no Claude Duet.

## Observações

- Os códigos de autorização ficam na memória do servidor por 5 minutos. Se o servidor reiniciar no meio de um login, basta conectar de novo.
- O cadastro do cliente OAuth não depende de banco: os dados vão assinados no próprio `client_id`, então sobrevivem a reinícios.
