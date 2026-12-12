// Ferramentas (somente leitura) expostas ao Claude pelo conector MCP.
// Cada chamada usa o token do usuário, então o RLS do Supabase limita
// os dados aos tenants dos quais ele é membro.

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
const tenantParam = z
  .string()
  .optional()
  .describe("ID da empresa (tenant). Se omitido, usa a primeira empresa do usuário. Veja listar_empresas.");

const leitura = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };

async function contexto(extra, tenantId) {
  const token = extra.authInfo?.token;
  if (!token) throw new Error("Sem autenticação");
  const db = createUserClient(token);
  const userId = extra.authInfo.extra?.userId;

  let query = db.from("tenant_members").select("tenant_id, role, tenants(id, nome)").eq("user_id", userId);
  if (tenantId) query = query.eq("tenant_id", tenantId);
  const { data, error } = await query.limit(1);
  if (error) throw error;
  if (!data?.length) throw new Error(tenantId ? "Empresa não encontrada para este usuário." : "Usuário sem empresa vinculada.");
  return { db, tenantId: data[0].tenant_id, empresa: data[0].tenants?.nome || "" };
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
    return erro(`Erro ao consultar o CRM: ${e.message || e}`);
  }
};

export function registrarFerramentas(server) {
  server.registerTool(
    "listar_empresas",
    {
      title: "Listar empresas",
      description: "Lista as empresas (tenants) às quais o usuário conectado tem acesso, com o papel dele em cada uma.",
      inputSchema: {},
      annotations: leitura,
    },
    comTratamento(async (_args, extra) => {
      const db = createUserClient(extra.authInfo.token);
      const { data, error } = await db
        .from("tenant_members")
        .select("tenant_id, role, tenants(nome)")
        .eq("user_id", extra.authInfo.extra?.userId);
      if (error) throw error;
      return resposta((data || []).map((m) => ({ tenant_id: m.tenant_id, empresa: m.tenants?.nome, papel: m.role })));
    })
  );

  server.registerTool(
    "resumo_financeiro",
    {
      title: "Resumo financeiro",
      description:
        "Visão geral do contas a receber (títulos de vendas) e do contas a pagar: totais pagos, pendentes e vencidos, recebido no mês atual e o que vence nos próximos dias.",
      inputSchema: {
        tenant_id: tenantParam,
        dias_a_frente: z.number().int().min(1).max(90).optional().describe("Janela de 'vence em breve', em dias (padrão 7)."),
      },
      annotations: leitura,
    },
    comTratamento(async ({ tenant_id, dias_a_frente = 7 }, extra) => {
      const { db, tenantId, empresa } = await contexto(extra, tenant_id);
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
        tenant_id: tenantParam,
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
      const { db, tenantId, empresa } = await contexto(extra, args.tenant_id);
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
        tenant_id: tenantParam,
        busca: z.string().min(1).describe("Parte do nome, telefone ou e-mail."),
      },
      annotations: leitura,
    },
    comTratamento(async ({ tenant_id, busca }, extra) => {
      const { db, tenantId, empresa } = await contexto(extra, tenant_id);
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
        tenant_id: tenantParam,
        cliente_id: z.string().optional(),
        nome: z.string().optional().describe("Nome do cliente, se não tiver o ID. Precisa identificar um único cliente."),
      },
      annotations: leitura,
    },
    comTratamento(async ({ tenant_id, cliente_id, nome }, extra) => {
      if (!cliente_id && !nome) return erro("Informe cliente_id ou nome.");
      const { db, tenantId, empresa } = await contexto(extra, tenant_id);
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
        tenant_id: tenantParam,
        de: dataISO.optional().describe("Data inicial (padrão: primeiro dia do mês atual)."),
        ate: dataISO.optional().describe("Data final (padrão: hoje)."),
        cliente: z.string().optional().describe("Parte do nome do cliente."),
        limite: z.number().int().min(1).max(500).optional().describe("Máximo de vendas retornadas (padrão 100)."),
      },
      annotations: leitura,
    },
    comTratamento(async ({ tenant_id, de, ate, cliente, limite = 100 }, extra) => {
      const { db, tenantId, empresa } = await contexto(extra, tenant_id);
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
        tenant_id: tenantParam,
        estagio: z.string().optional().describe("Filtra por estágio (ex.: prospecção, negociação, ganho, perdido)."),
      },
      annotations: leitura,
    },
    comTratamento(async ({ tenant_id, estagio }, extra) => {
      const { db, tenantId, empresa } = await contexto(extra, tenant_id);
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
        tenant_id: tenantParam,
        status: z.enum(["em_aberto", "vencido", "pago", "todos"]).optional().describe("Padrão: em_aberto (inclui vencidas)."),
        vencimento_de: dataISO.optional(),
        vencimento_ate: dataISO.optional(),
      },
      annotations: leitura,
    },
    comTratamento(async ({ tenant_id, status = "em_aberto", vencimento_de, vencimento_ate }, extra) => {
      const { db, tenantId, empresa } = await contexto(extra, tenant_id);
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
}
