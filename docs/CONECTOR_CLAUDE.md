# Conector do Claude (MCP)

O `server.js` expõe um servidor MCP em `/mcp`. Com ele, o Claude (claude.ai, apps e Claude Duet) consulta o CRM com o login de um usuário do sistema.

## Como funciona

- **Login:** OAuth 2.1. Ao adicionar o conector, o Claude abre uma página do próprio CRM pedindo e-mail e senha. O login é feito no Supabase, igual ao do app.
- **Empresa:** depois do login, se o usuário tiver mais de uma empresa (tenant), ele escolhe com qual a conexão vai trabalhar. Com uma só, ela é usada direto. Todas as ferramentas ficam presas a essa empresa; para trocar, desconecte e conecte de novo no Claude.
- **Permissões:** o token entregue ao Claude é a sessão do Supabase do usuário, com a empresa escolhida assinada junto. Todas as consultas passam pelo RLS.
- **Escrita limitada:** só `cadastrar_cliente` e `incluir_venda` gravam dados. As duas pedem que o Claude confirme com o usuário antes. Nada é editado ou excluído.

## Ferramentas

| Ferramenta | O que faz |
|---|---|
| `empresa_conectada` | Empresa e usuário desta conexão |
| `resumo_financeiro` | A receber e a pagar: em aberto, vencido, vence nos próximos dias, recebido/pago no mês |
| `listar_titulos` | Títulos a receber, com filtros por status, cliente, vencimento e data de pagamento |
| `buscar_clientes` | Clientes por nome, telefone ou e-mail, com total comprado e saldo devedor |
| `extrato_cliente` | Vendas do cliente com títulos, saldo devedor por venda e último pagamento |
| `listar_vendas` | Vendas de um período, com total |
| `listar_oportunidades` | Pipeline por estágio |
| `listar_contas_a_pagar` | Parcelas de contas a pagar |
| `listar_produtos` | Produtos e serviços com preço base, para montar a venda |
| `cadastrar_cliente` | Cadastra cliente novo; recusa se já houver um parecido (nome, CPF ou telefone) até o usuário confirmar |
| `incluir_venda` | Registra a venda como a tela de Vendas: venda + título a receber pendente + ordem de serviço |

### Incluir uma venda pelo Claude

1. O Claude procura o cliente com `buscar_clientes`.
2. Se não existir, cadastra com `cadastrar_cliente` (pede os dados e confirma antes).
3. Monta os itens com `listar_produtos` (preço base, ou o valor informado).
4. Mostra o resumo (cliente, itens, desconto, total, pagamento, vencimento) e só grava depois da sua confirmação.

O título a receber vence na data da venda, a menos que outra data seja informada. Se o título não puder ser criado, a venda é desfeita.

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
