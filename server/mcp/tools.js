// Ferramentas expostas ao Claude pelo conector MCP: consultas e, para escrita,
// só o cadastro de cliente e a inclusão de venda.
// Cada chamada usa o token do usuário (o RLS do Supabase se aplica) e fica
// presa à empresa (tenant) escolhida no login da conexão.

import { z } from "zod";
import { createUserClient } from "./supabase.js";

const FUSO = process.env.APP_TIMEZONE || "America/Sao_Paulo";

// Data de hoje (yyyy-mm-dd) no fuso do negócio, não no do servidor
const hoje = () => new Intl.DateTimeFormat("en-CA", { timeZone: FUSO }).format(new Date());
const somarDias = (iso, dias) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
};

const num = (v) => Math.round(parseFloat(v || 0) * 100) / 100;
const soma = (lista, campo = "valor") => num(lista.reduce((s, x) => s + parseFloat(x[campo] || 0), 0));
const emAberto = (t) => t.status !== "pago" && t.status !== "conciliado" && t.status !== "cancelado";
const statusTitulo = (t, dataHoje) => {
  if (!emAberto(t)) return t.status;
  return t.data_vencimento && t.data_vencimento < dataHoje ? "vencido" : "pendente";
};

const resposta = (dados) => ({ content: [{ type: "text", text: JSON.stringify(dados, null, 2) }] });
const erro = (mensagem) => ({ content: [{ type: "text", text: mensagem }], isError: true });

const dataISO = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use o formato AAAA-MM-DD");

const leitura = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const escrita = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };

const FORMAS_PAGAMENTO_VENDA = ["à vista", "parcelado", "boleto", "cartão", "pix"];

const soDigitos = (v) => String(v || "").replace(/\D/g, "");
// Mesmo formato de CPF usado na tela de clientes (000.000.000-00)
const formatarCpf = (v) => {
  const d = soDigitos(v).slice(0, 11);
  return d.length === 11 ? d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4") : d;
};
const normalizar = (v) =>
  String(v || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();

// Cliente do Supabase do usuário e empresa da conexão (confere se ele ainda é membro)
async function contexto(extra) {
  const { tokenSupabase, tenantId, userId } = extra.authInfo?.extra || {};
  if (!tokenSupabase || !tenantId) throw new Error("Sem autenticação");
  const db = createUserClient(tokenSupabase);

  const { data, error } = await db
    .from("tenant_members")
    .select("role, tenants(nome)")
    .eq("user_id", userId)
    .eq("tenant_id", tenantId)
    .limit(1);
  if (error) throw error;
  if (!data?.length) throw new Error("O usuário não tem mais acesso à empresa desta conexão. Conecte de novo.");
  return { db, tenantId, empresa: data[0].tenants?.nome || "", papel: data[0].role };
}

async function carregar(db, tabela, tenantId, ajustar = (q) => q) {
  const { data, error } = await ajustar(db.from(tabela).select("*").eq("tenant_id", tenantId));
  if (error) throw error;
  return data || [];
}

const mapaPorId = (lista) => Object.fromEntries(lista.map((x) => [x.id, x]));

const comTratamento = (fn) => async (args, extra) => {
  try {
    return await fn(args, extra);
  } catch (e) {
    return erro(`Erro no CRM: ${e.message || e}`);
  }
};

export function registrarFerramentas(server) {
  server.registerTool(
    "empresa_conectada",
    {
      title: "Empresa conectada",
      description:
        "Mostra a empresa (tenant) com a qual esta conexão trabalha e o usuário conectado. Todas as ferramentas consultam só essa empresa; para usar outra, o usuário precisa reconectar o conector e escolher a empresa no login.",
      inputSchema: {},
      annotations: leitura,
    },
    comTratamento(async (_args, extra) => {
      const { tenantId, empresa, papel } = await contexto(extra);
      return resposta({ empresa, tenant_id: tenantId, papel, usuario: extra.authInfo.extra?.email || null });
    })
  );

  server.registerTool(
    "resumo_financeiro",
    {
      title: "Resumo financeiro",
      description:
        "Visão geral do contas a receber (títulos de vendas) e do contas a pagar: totais pagos, pendentes e vencidos, recebido no mês atual e o que vence nos próximos dias.",
      inputSchema: {
        dias_a_frente: z.number().int().min(1).max(90).optional().describe("Janela de 'vence em breve', em dias (padrão 7)."),
      },
      annotations: leitura,
    },
    comTratamento(async ({ dias_a_frente = 7 }, extra) => {
      const { db, tenantId, empresa } = await contexto(extra);
      const [titulos, parcelas] = await Promise.all([
        carregar(db, "titulos", tenantId),
        carregar(db, "contas_pagar_parcelas", tenantId),
      ]);
      const dHoje = hoje();
      const limite = somarDias(dHoje, dias_a_frente);
      const inicioMes = `${dHoje.slice(0, 7)}-01`;

      const abertos = titulos.filter(emAberto);
      const vencidos = abertos.filter((t) => t.data_vencimento < dHoje);
      const aVencer = abertos.filter((t) => t.data_vencimento >= dHoje && t.data_vencimento <= limite);
      const pagosMes = titulos.filter((t) => !emAberto(t) && t.status !== "cancelado" && t.data_pagamento >= inicioMes && t.data_pagamento <= dHoje);

      const pAbertas = parcelas.filter((p) => p.status === "em_aberto" || p.status === "vencido");
      const pVencidas = pAbertas.filter((p) => p.data_vencimento < dHoje);
      const pAVencer = pAbertas.filter((p) => p.data_vencimento >= dHoje && p.data_vencimento <= limite);
      const pPagasMes = parcelas.filter((p) => p.status === "pago" && p.data_pagamento >= inicioMes && p.data_pagamento <= dHoje);

      return resposta({
        empresa,
        data_referencia: dHoje,
        contas_a_receber: {
          em_aberto: { valor: soma(abertos), quantidade: abertos.length },
          vencido: { valor: soma(vencidos), quantidade: vencidos.length },
          vence_nos_proximos_dias: { dias: dias_a_frente, valor: soma(aVencer), quantidade: aVencer.length },
          recebido_no_mes: { valor: soma(pagosMes), quantidade: pagosMes.length },
        },
        contas_a_pagar: {
          em_aberto: { valor: soma(pAbertas), quantidade: pAbertas.length },
          vencido: { valor: soma(pVencidas), quantidade: pVencidas.length },
          vence_nos_proximos_dias: { dias: dias_a_frente, valor: soma(pAVencer), quantidade: pAVencer.length },
          pago_no_mes: { valor: soma(pPagasMes, "valor_pago"), quantidade: pPagasMes.length },
        },
      });
    })
  );

  server.registerTool(
    "listar_titulos",
    {
      title: "Listar títulos a receber",
      description:
        "Lista títulos (parcelas a receber das vendas) com cliente, venda, vencimento, data de pagamento e status. Status 'vencido' = pendente com vencimento anterior a hoje.",
      inputSchema: {
        status: z.enum(["em_aberto", "pendente", "vencido", "pago", "conciliado", "todos"]).optional().describe("Padrão: em_aberto (pendentes + vencidos)."),
        cliente: z.string().optional().describe("Parte do nome do cliente."),
        vencimento_de: dataISO.optional(),
        vencimento_ate: dataISO.optional(),
        pagamento_de: dataISO.optional(),
        pagamento_ate: dataISO.optional(),
        limite: z.number().int().min(1).max(500).optional().describe("Máximo de títulos retornados (padrão 100)."),
      },
      annotations: leitura,
    },
    comTratamento(async (args, extra) => {
      const { status = "em_aberto", cliente, vencimento_de, vencimento_ate, pagamento_de, pagamento_ate, limite = 100 } = args;
      const { db, tenantId, empresa } = await contexto(extra);
      const [titulos, vendas, clientes] = await Promise.all([
        carregar(db, "titulos", tenantId, (q) => q.order("data_vencimento", { ascending: true })),
        carregar(db, "vendas", tenantId),
        carregar(db, "clientes", tenantId),
      ]);
      const vendasPorId = mapaPorId(vendas);
      const clientesPorId = mapaPorId(clientes);
      const dHoje = hoje();
      const filtroCliente = cliente?.toLowerCase();

      const lista = titulos
        .map((t) => {
          const venda = vendasPorId[t.venda_id];
          const cli = venda ? clientesPorId[venda.cliente_id] : null;
          return {
            id: t.id,
            cliente: cli?.nome || null,
            cliente_id: cli?.id || null,
            venda: venda?.descricao || null,
            descricao: t.descricao,
            valor: num(t.valor),
            data_emissao: t.data_emissao,
            data_vencimento: t.data_vencimento,
            data_pagamento: t.data_pagamento || null,
            status: statusTitulo(t, dHoje),
          };
        })
        .filter((t) => {
          if (status === "em_aberto" && t.status !== "pendente" && t.status !== "vencido") return false;
          if (status !== "em_aberto" && status !== "todos" && t.status !== status) return false;
          if (filtroCliente && !(t.cliente || "").toLowerCase().includes(filtroCliente)) return false;
          if (vencimento_de && t.data_vencimento < vencimento_de) return false;
          if (vencimento_ate && t.data_vencimento > vencimento_ate) return false;
          if (pagamento_de && (!t.data_pagamento || t.data_pagamento < pagamento_de)) return false;
          if (pagamento_ate && (!t.data_pagamento || t.data_pagamento > pagamento_ate)) return false;
          return true;
        });

      return resposta({
        empresa,
        total_encontrado: lista.length,
        valor_total: soma(lista),
        titulos: lista.slice(0, limite),
        ...(lista.length > limite ? { aviso: `Mostrando ${limite} de ${lista.length}. Refine os filtros ou aumente o limite.` } : {}),
      });
    })
  );

  server.registerTool(
    "buscar_clientes",
    {
      title: "Buscar clientes",
      description: "Busca clientes por nome, telefone ou e-mail e mostra contato, quantidade de vendas, total comprado e saldo devedor.",
      inputSchema: {
        busca: z.string().min(1).describe("Parte do nome, telefone ou e-mail."),
      },
      annotations: leitura,
    },
    comTratamento(async ({ busca }, extra) => {
      const { db, tenantId, empresa } = await contexto(extra);
      const [clientes, vendas, titulos] = await Promise.all([
        carregar(db, "clientes", tenantId),
        carregar(db, "vendas", tenantId),
        carregar(db, "titulos", tenantId),
      ]);
      const termo = busca.toLowerCase();
      const vendasPorId = mapaPorId(vendas);

      const encontrados = clientes
        .filter((c) => [c.nome, c.telefone, c.email].some((v) => (v || "").toLowerCase().includes(termo)))
        .slice(0, 50)
        .map((c) => {
          const vendasCli = vendas.filter((v) => v.cliente_id === c.id);
          const abertos = titulos.filter((t) => emAberto(t) && vendasPorId[t.venda_id]?.cliente_id === c.id);
          return {
            id: c.id,
            nome: c.nome,
            telefone: c.telefone || null,
            email: c.email || null,
            empresa_cliente: c.empresa || null,
            quantidade_vendas: vendasCli.length,
            total_comprado: soma(vendasCli),
            saldo_devedor: soma(abertos),
          };
        });

      return resposta({ empresa, clientes: encontrados });
    })
  );

  server.registerTool(
    "extrato_cliente",
    {
      title: "Extrato do cliente",
      description:
        "Vendas de um cliente com os títulos de cada venda, o saldo devedor por venda e o total devedor. Informe cliente_id (de buscar_clientes) ou o nome.",
      inputSchema: {
        cliente_id: z.string().optional(),
        nome: z.string().optional().describe("Nome do cliente, se não tiver o ID. Precisa identificar um único cliente."),
      },
      annotations: leitura,
    },
    comTratamento(async ({ cliente_id, nome }, extra) => {
      if (!cliente_id && !nome) return erro("Informe cliente_id ou nome.");
      const { db, tenantId, empresa } = await contexto(extra);
      const clientes = await carregar(db, "clientes", tenantId);

      let cli = cliente_id ? clientes.find((c) => c.id === cliente_id) : null;
      if (!cli && nome) {
        const termo = nome.toLowerCase();
        const exatos = clientes.filter((c) => (c.nome || "").toLowerCase() === termo);
        const parciais = clientes.filter((c) => (c.nome || "").toLowerCase().includes(termo));
        const candidatos = exatos.length ? exatos : parciais;
        if (candidatos.length > 1) {
          return resposta({ aviso: "Mais de um cliente encontrado; use cliente_id.", candidatos: candidatos.slice(0, 20).map((c) => ({ id: c.id, nome: c.nome })) });
        }
        cli = candidatos[0];
      }
      if (!cli) return erro("Cliente não encontrado.");

      const vendas = await carregar(db, "vendas", tenantId, (q) => q.eq("cliente_id", cli.id).order("data_venda", { ascending: true }));
      const ids = vendas.map((v) => v.id);
      const titulos = ids.length ? await carregar(db, "titulos", tenantId, (q) => q.in("venda_id", ids)) : [];
      const dHoje = hoje();

      const vendasDetalhe = vendas.map((v) => {
        const tv = titulos.filter((t) => t.venda_id === v.id).sort((a, b) => (a.data_vencimento || "").localeCompare(b.data_vencimento || ""));
        return {
          id: v.id,
          data: v.data_venda,
          descricao: v.descricao,
          forma_pagamento: v.forma_pagamento || null,
          valor: num(v.valor),
          saldo_devedor: soma(tv.filter(emAberto)),
          titulos: tv.map((t) => ({
            descricao: t.descricao,
            valor: num(t.valor),
            data_vencimento: t.data_vencimento,
            data_pagamento: t.data_pagamento || null,
            status: statusTitulo(t, dHoje),
          })),
        };
      });

      const pagamentos = titulos.map((t) => t.data_pagamento).filter(Boolean).sort();
      return resposta({
        empresa,
        cliente: { id: cli.id, nome: cli.nome, telefone: cli.telefone || null, email: cli.email || null },
        total_comprado: soma(vendas),
        total_devedor: num(vendasDetalhe.reduce((s, v) => s + v.saldo_devedor, 0)),
        ultimo_pagamento: pagamentos[pagamentos.length - 1] || null,
        vendas: vendasDetalhe,
      });
    })
  );

  server.registerTool(
    "listar_vendas",
    {
      title: "Listar vendas",
      description: "Lista vendas em um período (por data da venda), com cliente, valor e forma de pagamento, e o total do período.",
      inputSchema: {
        de: dataISO.optional().describe("Data inicial (padrão: primeiro dia do mês atual)."),
        ate: dataISO.optional().describe("Data final (padrão: hoje)."),
        cliente: z.string().optional().describe("Parte do nome do cliente."),
        limite: z.number().int().min(1).max(500).optional().describe("Máximo de vendas retornadas (padrão 100)."),
      },
      annotations: leitura,
    },
    comTratamento(async ({ de, ate, cliente, limite = 100 }, extra) => {
      const { db, tenantId, empresa } = await contexto(extra);
      const dHoje = hoje();
      const inicio = de || `${dHoje.slice(0, 7)}-01`;
      const fim = ate || dHoje;
      const [vendas, clientes] = await Promise.all([
        carregar(db, "vendas", tenantId, (q) => q.gte("data_venda", inicio).lte("data_venda", `${fim}T23:59:59`).order("data_venda", { ascending: false })),
        carregar(db, "clientes", tenantId),
      ]);
      const clientesPorId = mapaPorId(clientes);
      const filtro = cliente?.toLowerCase();

      const lista = vendas
        .map((v) => ({
          id: v.id,
          data: v.data_venda,
          cliente: clientesPorId[v.cliente_id]?.nome || null,
          descricao: v.descricao,
          forma_pagamento: v.forma_pagamento || null,
          valor: num(v.valor),
        }))
        .filter((v) => !filtro || (v.cliente || "").toLowerCase().includes(filtro));

      return resposta({
        empresa,
        periodo: { de: inicio, ate: fim },
        quantidade: lista.length,
        valor_total: soma(lista),
        vendas: lista.slice(0, limite),
      });
    })
  );

  server.registerTool(
    "listar_oportunidades",
    {
      title: "Listar oportunidades",
      description: "Lista oportunidades do pipeline de vendas com cliente, estágio, valor e data de início.",
      inputSchema: {
        estagio: z.string().optional().describe("Filtra por estágio (ex.: prospecção, negociação, ganho, perdido)."),
      },
      annotations: leitura,
    },
    comTratamento(async ({ estagio }, extra) => {
      const { db, tenantId, empresa } = await contexto(extra);
      const [ops, clientes] = await Promise.all([
        carregar(db, "oportunidades", tenantId, (q) => q.order("created_at", { ascending: false })),
        carregar(db, "clientes", tenantId),
      ]);
      const clientesPorId = mapaPorId(clientes);
      const lista = ops
        .filter((o) => !estagio || (o.estagio || "").toLowerCase() === estagio.toLowerCase())
        .map((o) => ({
          id: o.id,
          titulo: o.titulo,
          cliente: clientesPorId[o.cliente_id]?.nome || null,
          estagio: o.estagio,
          valor: num(o.valor),
          data_inicio: o.data_inicio || null,
        }));

      const porEstagio = {};
      lista.forEach((o) => {
        porEstagio[o.estagio] ??= { quantidade: 0, valor: 0 };
        porEstagio[o.estagio].quantidade += 1;
        porEstagio[o.estagio].valor = num(porEstagio[o.estagio].valor + o.valor);
      });

      return resposta({ empresa, por_estagio: porEstagio, oportunidades: lista.slice(0, 200) });
    })
  );

  server.registerTool(
    "listar_contas_a_pagar",
    {
      title: "Listar contas a pagar",
      description: "Lista parcelas de contas a pagar com descrição, fornecedor, vencimento, status e valores.",
      inputSchema: {
        status: z.enum(["em_aberto", "vencido", "pago", "todos"]).optional().describe("Padrão: em_aberto (inclui vencidas)."),
        vencimento_de: dataISO.optional(),
        vencimento_ate: dataISO.optional(),
      },
      annotations: leitura,
    },
    comTratamento(async ({ status = "em_aberto", vencimento_de, vencimento_ate }, extra) => {
      const { db, tenantId, empresa } = await contexto(extra);
      const [parcelas, contas, fornecedores] = await Promise.all([
        carregar(db, "contas_pagar_parcelas", tenantId, (q) => q.order("data_vencimento", { ascending: true })),
        carregar(db, "contas_pagar", tenantId),
        carregar(db, "fornecedores", tenantId),
      ]);
      const contasPorId = mapaPorId(contas);
      const fornPorId = mapaPorId(fornecedores);
      const dHoje = hoje();

      const lista = parcelas
        .map((p) => {
          const conta = contasPorId[p.conta_pagar_id];
          const aberta = p.status === "em_aberto" || p.status === "vencido";
          return {
            id: p.id,
            descricao: conta?.descricao || null,
            fornecedor: fornPorId[conta?.fornecedor_id]?.nome || null,
            parcela: p.numero_parcela,
            valor: num(p.valor),
            data_vencimento: p.data_vencimento,
            data_pagamento: p.data_pagamento || null,
            valor_pago: p.valor_pago != null ? num(p.valor_pago) : null,
            status: aberta ? (p.data_vencimento < dHoje ? "vencido" : "em_aberto") : p.status,
          };
        })
        .filter((p) => {
          if (status === "em_aberto" && p.status !== "em_aberto" && p.status !== "vencido") return false;
          if (status !== "em_aberto" && status !== "todos" && p.status !== status) return false;
          if (vencimento_de && p.data_vencimento < vencimento_de) return false;
          if (vencimento_ate && p.data_vencimento > vencimento_ate) return false;
          return true;
        });

      return resposta({ empresa, quantidade: lista.length, valor_total: soma(lista), parcelas: lista.slice(0, 200) });
    })
  );

  server.registerTool(
    "listar_produtos",
    {
      title: "Listar produtos e serviços",
      description: "Lista os produtos e serviços cadastrados (id, nome, tipo, categoria, preço base). Use para montar os itens de incluir_venda.",
      inputSchema: {
        busca: z.string().optional().describe("Parte do nome do produto ou serviço."),
        incluir_inativos: z.boolean().optional().describe("Padrão: false."),
      },
      annotations: leitura,
    },
    comTratamento(async ({ busca, incluir_inativos = false }, extra) => {
      const { db, tenantId, empresa } = await contexto(extra);
      const produtos = await carregar(db, "produtos", tenantId, (q) => q.order("nome", { ascending: true }));
      const termo = normalizar(busca);
      const lista = produtos
        .filter((p) => incluir_inativos || p.ativo !== false)
        .filter((p) => !termo || normalizar(p.nome).includes(termo))
        .map((p) => ({ id: p.id, nome: p.nome, tipo: p.tipo || null, categoria: p.categoria || null, preco_base: num(p.preco_base), ativo: p.ativo !== false }));
      return resposta({ empresa, produtos: lista.slice(0, 200) });
    })
  );

  server.registerTool(
    "cadastrar_cliente",
    {
      title: "Cadastrar cliente",
      description:
        "Cadastra um cliente novo. Antes, use buscar_clientes para garantir que ele ainda não existe. Se houver cliente parecido (mesmo nome, CPF ou telefone), o cadastro não é feito e os parecidos são devolvidos; confirme com o usuário e só então repita com confirmar_duplicado=true. Confirme os dados com o usuário antes de cadastrar.",
      inputSchema: {
        nome: z.string().trim().min(1).describe("Nome completo do cliente."),
        telefone: z.string().optional(),
        email: z.string().email().optional(),
        cpf: z.string().optional().describe("Com ou sem pontuação."),
        empresa: z.string().optional().describe("Empresa onde o cliente trabalha (opcional)."),
        data_nascimento: dataISO.optional(),
        observacoes: z.string().optional(),
        confirmar_duplicado: z.boolean().optional().describe("Só use true depois de o usuário confirmar que é outra pessoa."),
      },
      annotations: escrita,
    },
    comTratamento(async (args, extra) => {
      const { db, tenantId, empresa } = await contexto(extra);
      const cpf = args.cpf ? formatarCpf(args.cpf) : null;
      if (cpf && soDigitos(cpf).length !== 11) return erro("CPF deve ter 11 dígitos.");

      if (!args.confirmar_duplicado) {
        const clientes = await carregar(db, "clientes", tenantId);
        const nome = normalizar(args.nome);
        const tel = soDigitos(args.telefone);
        const parecidos = clientes.filter(
          (c) =>
            normalizar(c.nome) === nome ||
            (cpf && soDigitos(c.cpf) === soDigitos(cpf)) ||
            (tel.length >= 8 && soDigitos(c.telefone).endsWith(tel.slice(-8)))
        );
        if (parecidos.length) {
          return resposta({
            cadastrado: false,
            aviso: "Já existe cliente parecido. Confirme com o usuário se é a mesma pessoa; se não for, repita com confirmar_duplicado=true.",
            parecidos: parecidos.slice(0, 10).map((c) => ({ id: c.id, nome: c.nome, telefone: c.telefone || null, cpf: c.cpf || null, email: c.email || null })),
          });
        }
      }

      const payload = {
        nome: args.nome.trim(),
        cpf,
        email: args.email || null,
        telefone: args.telefone || null,
        empresa: args.empresa || null,
        data_nascimento: args.data_nascimento || null,
        observacoes: args.observacoes || null,
        user_id: extra.authInfo.extra?.userId,
        tenant_id: tenantId,
      };
      const { data, error } = await db.from("clientes").insert([payload]).select();
      if (error) throw error;
      const c = data[0];
      return resposta({ cadastrado: true, empresa, cliente: { id: c.id, nome: c.nome, telefone: c.telefone, email: c.email, cpf: c.cpf } });
    })
  );

  server.registerTool(
    "incluir_venda",
    {
      title: "Incluir venda",
      description:
        "Registra uma venda, como a tela de Vendas do CRM: cria a venda, um título a receber pendente com o valor total e uma ordem de serviço. " +
        "Fluxo: 1) buscar_clientes para achar o cliente_id; se não existir, cadastrar_cliente primeiro; 2) listar_produtos para os itens; " +
        "3) mostre ao usuário cliente, itens, desconto, total, forma de pagamento e vencimento, e só chame após a confirmação.",
      inputSchema: {
        cliente_id: z.string().min(1).describe("ID do cliente (de buscar_clientes ou cadastrar_cliente)."),
        descricao: z.string().trim().min(1).describe("Descrição da venda (ex.: 'Botox Maria')."),
        itens: z
          .array(
            z.object({
              produto_id: z.string().min(1).describe("ID de listar_produtos."),
              quantidade: z.number().positive().optional().describe("Padrão 1."),
              valor_unitario: z.number().nonnegative().optional().describe("Padrão: preço base do produto."),
            })
          )
          .min(1)
          .describe("Pelo menos 1 produto ou serviço."),
        desconto: z.number().nonnegative().optional().describe("Desconto em reais sobre o total."),
        forma_pagamento: z.enum(FORMAS_PAGAMENTO_VENDA).optional().describe("Padrão: à vista."),
        data_venda: dataISO.optional().describe("Padrão: hoje."),
        data_vencimento: dataISO.optional().describe("Vencimento do título a receber. Padrão: a data da venda."),
        observacoes: z.string().optional(),
      },
      annotations: escrita,
    },
    comTratamento(async (args, extra) => {
      const { db, tenantId, empresa } = await contexto(extra);
      const userId = extra.authInfo.extra?.userId;

      const { data: clientes, error: erroCli } = await db.from("clientes").select("id, nome").eq("tenant_id", tenantId).eq("id", args.cliente_id).limit(1);
      if (erroCli) throw erroCli;
      const cliente = clientes?.[0];
      if (!cliente) return erro("Cliente não encontrado nesta empresa. Use buscar_clientes ou cadastrar_cliente.");

      const ids = [...new Set(args.itens.map((i) => i.produto_id))];
      const { data: produtos, error: erroProd } = await db.from("produtos").select("id, nome, preco_base").eq("tenant_id", tenantId).in("id", ids);
      if (erroProd) throw erroProd;
      const produtosPorId = mapaPorId(produtos || []);
      const faltando = ids.filter((id) => !produtosPorId[id]);
      if (faltando.length) return erro(`Produto(s) não encontrado(s) nesta empresa: ${faltando.join(", ")}. Use listar_produtos.`);

      // Mesmo formato de itens gravado pela tela de Vendas
      const itens = args.itens.map((i) => {
        const p = produtosPorId[i.produto_id];
        return { produto_id: p.id, nome: p.nome, quantidade: i.quantidade ?? 1, valor_unitario: i.valor_unitario ?? num(p.preco_base) };
      });
      const subtotal = num(itens.reduce((s, i) => s + i.valor_unitario * i.quantidade, 0));
      const desconto = num(args.desconto || 0);
      if (desconto > subtotal) return erro(`Desconto (R$ ${desconto}) maior que o subtotal (R$ ${subtotal}).`);
      const valor = num(subtotal - desconto);
      const dataVenda = args.data_venda || hoje();

      const { data: vendasCriadas, error: erroVenda } = await db
        .from("vendas")
        .insert([
          {
            cliente_id: cliente.id,
            descricao: args.descricao.trim(),
            valor,
            data_venda: dataVenda,
            forma_pagamento: args.forma_pagamento || "à vista",
            observacoes: args.observacoes || "",
            desconto,
            itens,
            user_id: userId,
            tenant_id: tenantId,
          },
        ])
        .select();
      if (erroVenda) throw erroVenda;
      const venda = vendasCriadas[0];

      const { data: titulos, error: erroTitulo } = await db
        .from("titulos")
        .insert([
          {
            venda_id: venda.id,
            descricao: venda.descricao,
            valor: venda.valor,
            data_emissao: hoje(),
            data_vencimento: args.data_vencimento || dataVenda,
            status: "pendente",
            user_id: userId,
            tenant_id: tenantId,
          },
        ])
        .select();
      if (erroTitulo) {
        // Sem título a venda ficaria sem contas a receber: desfaz
        await db.from("vendas").delete().eq("id", venda.id);
        throw new Error(`Não foi possível criar o título a receber (${erroTitulo.message}); a venda foi desfeita.`);
      }

      const avisos = [];
      const { data: ordens, error: erroOS } = await db
        .from("ordens_servico")
        .insert([
          {
            numero_os: "OS" + new Date().getFullYear() + "-" + String(Date.now()).slice(-6),
            venda_id: venda.id,
            cliente_id: cliente.id,
            descricao: venda.descricao,
            itens,
            valor_total: venda.valor,
            status: "aguardando_atendimento",
            data_abertura: dataVenda,
            user_id: userId,
            tenant_id: tenantId,
          },
        ])
        .select();
      if (erroOS) avisos.push(`Venda e título criados, mas a ordem de serviço falhou: ${erroOS.message}`);

      return resposta({
        incluida: true,
        empresa,
        venda: {
          id: venda.id,
          cliente: cliente.nome,
          descricao: venda.descricao,
          data: dataVenda,
          forma_pagamento: venda.forma_pagamento,
          itens,
          subtotal,
          desconto,
          total: valor,
        },
        titulo: { id: titulos[0].id, valor: num(titulos[0].valor), data_vencimento: titulos[0].data_vencimento, status: "pendente" },
        ordem_servico: ordens?.[0] ? { id: ordens[0].id, numero: ordens[0].numero_os } : null,
        ...(avisos.length ? { avisos } : {}),
      });
    })
  );

  // ============================================
  // FERRAMENTAS DE PAGAMENTO DE TÍTULOS
  // ============================================

  server.registerTool(
    "listar_titulos_cliente",
    {
      title: "Listar títulos do cliente",
      description: "Lista todos os títulos (a receber) de um cliente específico, mostrando valores, prazos e status",
      inputSchema: z.object({
        cliente_id: z.string().describe("ID do cliente"),
        status_filtro: z
          .enum(["todos", "pendente", "pago", "vencido"])
          .optional()
          .describe("Filtrar por status (padrão: todos)"),
      }),
      annotations: leitura,
    },
    comTratamento(async (args, extra) => {
      const { db, tenantId, empresa } = await contexto(extra);
      let query = db.from("titulos").select("*").eq("tenant_id", tenantId).eq("cliente_id", args.cliente_id);

      if (args.status_filtro && args.status_filtro !== "todos") {
        query = query.eq("status", args.status_filtro);
      }

      const { data: titulos, error } = await query.order("data_vencimento", { ascending: false });
      if (error) throw error;

      const dataHoje = hoje();
      const comStatus = titulos.map((t) => ({
        ...t,
        status_atual: statusTitulo(t, dataHoje),
        valor: num(t.valor),
        valor_pago: num(t.valor_pago || 0),
        saldo: num((t.valor || 0) - (t.valor_pago || 0)),
      }));

      const totalPendente = soma(comStatus.filter((t) => emAberto(t)), "saldo");
      const totalPago = soma(comStatus.filter((t) => !emAberto(t)), "valor_pago");

      return resposta({
        empresa,
        cliente_id: args.cliente_id,
        resumo: { total_geral: soma(comStatus, "valor"), total_pago: totalPago, total_pendente: totalPendente },
        titulos: comStatus,
      });
    })
  );

  server.registerTool(
    "registrar_pagamento_titulo",
    {
      title: "Registrar pagamento de título",
      description: "Registra um pagamento (total ou parcial) de um título. Se parcial, cria novo título para o saldo",
      inputSchema: z.object({
        titulo_id: z.string().describe("ID do título a pagar"),
        valor_pagamento: z.number().describe("Valor a pagar"),
        tipo: z.enum(["total", "parcial"]).describe("Se é pagamento total ou parcial"),
        data_pagamento: dataISO.optional().describe("Data do pagamento (padrão: hoje)"),
      }),
      annotations: escrita,
    },
    comTratamento(async (args, extra) => {
      const { db, tenantId, userId } = await contexto(extra);

      const { data: titulo, error: fetchError } = await db
        .from("titulos")
        .select("*")
        .eq("id", args.titulo_id)
        .eq("tenant_id", tenantId)
        .single();
      if (fetchError) throw fetchError;
      if (!titulo) throw new Error("Título não encontrado");

      const valorTotal = num(titulo.valor);
      const valorJaPago = num(titulo.valor_pago || 0);
      const saldoAtual = valorTotal - valorJaPago;
      const valorPagando = num(args.valor_pagamento);

      if (valorPagando <= 0) throw new Error("Valor deve ser maior que zero");
      if (valorPagando > saldoAtual) throw new Error(`Valor ${valorPagando} excede saldo de ${saldoAtual}`);

      const novoValorPago = valorJaPago + valorPagando;
      const novoSaldo = valorTotal - novoValorPago;
      const novoStatus = novoSaldo <= 0 ? "pago" : "pendente";
      const dataPagamento = args.data_pagamento || hoje();

      const { error: updateError } = await db
        .from("titulos")
        .update({
          valor_pago: novoValorPago,
          status: novoStatus,
          data_pagamento: novoSaldo <= 0 ? dataPagamento : null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", args.titulo_id);
      if (updateError) throw updateError;

      let novoTitulo = null;
      if (novoSaldo > 0 && args.tipo === "parcial") {
        const { data: novoT, error: novoError } = await db
          .from("titulos")
          .insert([
            {
              cliente_id: titulo.cliente_id,
              venda_id: titulo.venda_id,
              descricao: `${titulo.descricao} (saldo)`,
              valor: novoSaldo,
              data_vencimento: titulo.data_vencimento,
              status: "pendente",
              user_id: userId,
              tenant_id: tenantId,
            },
          ])
          .select();
        if (novoError) throw novoError;
        novoTitulo = novoT?.[0];
      }

      return resposta({
        sucesso: true,
        titulo_original: {
          id: titulo.id,
          valor_original: valorTotal,
          valor_pago_agora: valorPagando,
          valor_pago_total: novoValorPago,
          saldo_restante: novoSaldo,
          status: novoStatus,
        },
        ...(novoTitulo ? { novo_titulo_saldo: { id: novoTitulo.id, valor: novoSaldo, status: "pendente" } } : {}),
      });
    })
  );

  server.registerTool(
    "processar_venda_pagamento",
    {
      title: "Processar venda com fluxo de pagamento",
      description: "Processa venda interrogando se cliente pagará total ou deixará pendente",
      inputSchema: z.object({
        cliente_id: z.string().describe("ID do cliente"),
        descricao_venda: z.string().describe("Descrição da venda"),
        valor_venda: z.number().describe("Valor total da venda"),
        cliente_pagara_total: z.boolean().describe("true=cliente paga agora, false=deixa pendente"),
        data_vencimento: dataISO.optional().describe("Data vencimento (padrão: 30 dias)"),
      }),
      annotations: escrita,
    },
    comTratamento(async (args, extra) => {
      const { db, tenantId, userId } = await contexto(extra);

      const valorVenda = num(args.valor_venda);
      const dataVencimento = args.data_vencimento || somarDias(hoje(), 30);

      const statusTitulo = args.cliente_pagara_total ? "pago" : "pendente";
      const valorPago = args.cliente_pagara_total ? valorVenda : 0;

      const { data: titulos, error } = await db
        .from("titulos")
        .insert([
          {
            cliente_id: args.cliente_id,
            descricao: args.descricao_venda,
            valor: valorVenda,
            valor_pago: valorPago,
            status: statusTitulo,
            data_vencimento: dataVencimento,
            data_pagamento: args.cliente_pagara_total ? hoje() : null,
            user_id: userId,
            tenant_id: tenantId,
          },
        ])
        .select();
      if (error) throw error;

      return resposta({
        titulo_criado: {
          id: titulos[0].id,
          valor: valorVenda,
          status: statusTitulo,
          data_vencimento: dataVencimento,
          saldo: args.cliente_pagara_total ? 0 : valorVenda,
        },
        fluxo: args.cliente_pagara_total
          ? "Pagamento total realizado na venda"
          : `Titulo pendente criado. Vencimento: ${dataVencimento}`,
      });
    })
  );

  server.registerTool(
    "relatorio_cliente_financeiro",
    {
      title: "Relatório financeiro do cliente",
      description: "Gera relatório completo mostrando todos os títulos, totais e saldo",
      inputSchema: z.object({
        cliente_id: z.string().describe("ID do cliente"),
      }),
      annotations: leitura,
    },
    comTratamento(async (args, extra) => {
      const { db, tenantId } = await contexto(extra);

      const { data: titulos, error } = await db
        .from("titulos")
        .select("*")
        .eq("tenant_id", tenantId)
        .eq("cliente_id", args.cliente_id)
        .order("data_vencimento", { ascending: false });
      if (error) throw error;

      const dataHoje = hoje();
      const comStatus = titulos.map((t) => ({
        id: t.id,
        descricao: t.descricao,
        valor: num(t.valor),
        valor_pago: num(t.valor_pago || 0),
        saldo: num((t.valor || 0) - (t.valor_pago || 0)),
        status: statusTitulo(t, dataHoje),
        data_vencimento: t.data_vencimento,
      }));

      const totalValor = soma(comStatus, "valor");
      const totalPago = soma(comStatus, "valor_pago");
      const totalSaldo = soma(comStatus, "saldo");
      const vencidos = comStatus.filter((t) => t.status === "vencido").length;

      return resposta({
        cliente_id: args.cliente_id,
        resumo: {
          total_vendas: totalValor,
          total_pago: totalPago,
          total_pendente: totalSaldo,
          titulos_vencidos: vencidos,
        },
        titulos: comStatus,
      });
    })
  );
}
