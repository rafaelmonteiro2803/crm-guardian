/**
 * MCP Server para Gestão de Pagamento de Títulos
 * Integra fluxo de venda com pagamento de títulos (total ou parcial)
 */

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createClient } from "@supabase/supabase-js";

const supabase = createClient(
  process.env.VITE_SUPABASE_URL,
  process.env.VITE_SUPABASE_ANON_KEY
);

const server = new Server(
  {
    name: "titulo-payments-mcp",
    version: "1.0.0",
  },
  {
    capabilities: {
      tools: {},
    },
  }
);

// ============================================
// FERRAMENTAS MCP
// ============================================

/**
 * 1. CONSULTAR TÍTULOS PENDENTES
 * Lista todos os títulos pendentes de um cliente
 */
server.setRequestHandler(
  "tools/call",
  async (request, { _RequestSchema }) => {
    const { name, arguments: args } = request.params;

    // 1. Listar títulos pendentes
    if (name === "listar_titulos_pendentes") {
      try {
        const { cliente_id, tenant_id } = args;

        const { data: titulos, error } = await supabase
          .from("titulos")
          .select(
            `
            id,
            cliente_id,
            venda_id,
            descricao,
            valor,
            valor_pago,
            saldo,
            data_vencimento,
            status,
            created_at
          `
          )
          .eq("cliente_id", cliente_id)
          .eq("tenant_id", tenant_id)
          .eq("status", "pendente")
          .order("data_vencimento", { ascending: true });

        if (error) throw error;

        return {
          content: [
            {
              type: "text",
              text: `📋 Títulos Pendentes - Cliente ${cliente_id}\n\n${
                titulos.length === 0
                  ? "✅ Nenhum título pendente"
                  : titulos
                      .map(
                        (t, i) =>
                          `${i + 1}. ${t.descricao}\n   ID: ${t.id}\n   Valor: R$ ${parseFloat(t.valor).toFixed(2)}\n   Vencimento: ${t.data_vencimento}\n   Status: ${t.status}`
                      )
                      .join("\n\n")
              }`,
            },
          ],
        };
      } catch (error) {
        return {
          content: [{ type: "text", text: `❌ Erro: ${error.message}` }],
          isError: true,
        };
      }
    }

    // 2. Consultar detalhes de um título
    if (name === "consultar_titulo") {
      try {
        const { titulo_id, tenant_id } = args;

        const { data: titulo, error } = await supabase
          .from("titulos")
          .select(
            `
            *,
            vendas:venda_id(
              id,
              data_venda,
              cliente_id,
              descricao,
              valor_total
            )
          `
          )
          .eq("id", titulo_id)
          .eq("tenant_id", tenant_id)
          .single();

        if (error) throw error;

        const detalhes = `
📄 DETALHES DO TÍTULO
═══════════════════════════════════════════
ID: ${titulo.id}
Descrição: ${titulo.descricao}
Valor Total: R$ ${parseFloat(titulo.valor).toFixed(2)}
Valor Pago: R$ ${parseFloat(titulo.valor_pago || 0).toFixed(2)}
Saldo: R$ ${parseFloat(titulo.saldo || titulo.valor).toFixed(2)}
Status: ${titulo.status}
Vencimento: ${titulo.data_vencimento}
Data de Emissão: ${titulo.created_at}

Venda Relacionada:
  - ID: ${titulo.vendas?.id}
  - Data: ${titulo.vendas?.data_venda}
  - Valor Total: R$ ${parseFloat(titulo.vendas?.valor_total || 0).toFixed(2)}
═══════════════════════════════════════════
        `;

        return {
          content: [{ type: "text", text: detalhes }],
        };
      } catch (error) {
        return {
          content: [{ type: "text", text: `❌ Erro: ${error.message}` }],
          isError: true,
        };
      }
    }

    // 3. Realizar pagamento de título (total ou parcial)
    if (name === "registrar_pagamento") {
      try {
        const { titulo_id, tenant_id, valor_pagamento, tipo_pagamento } = args;

        // Buscar título atual
        const { data: titulo, error: fetchError } = await supabase
          .from("titulos")
          .select("*")
          .eq("id", titulo_id)
          .eq("tenant_id", tenant_id)
          .single();

        if (fetchError) throw fetchError;

        const valorTotal = parseFloat(titulo.valor);
        const valorJaPago = parseFloat(titulo.valor_pago || 0);
        const saldoAtual = valorTotal - valorJaPago;
        const valorPagando = parseFloat(valor_pagamento);

        // Validações
        if (valorPagando <= 0) {
          throw new Error("Valor de pagamento deve ser maior que 0");
        }

        if (valorPagando > saldoAtual) {
          throw new Error(
            `Valor de pagamento (R$ ${valorPagando.toFixed(2)}) não pode ser maior que o saldo (R$ ${saldoAtual.toFixed(2)})`
          );
        }

        // Calcular novo saldo
        const novoValorPago = valorJaPago + valorPagando;
        const novoSaldo = valorTotal - novoValorPago;
        const novoStatus =
          novoSaldo <= 0 ? "pago" : tipo_pagamento === "parcial" ? "pendente" : "pago";

        // Registrar pagamento
        const { data: pagamento, error: payError } = await supabase
          .from("titulos")
          .update({
            valor_pago: novoValorPago,
            saldo: novoSaldo,
            status: novoStatus,
            data_pagamento: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          })
          .eq("id", titulo_id)
          .select();

        if (payError) throw payError;

        // Se for parcial, criar novo título para o saldo
        if (novoSaldo > 0 && tipo_pagamento === "parcial") {
          const { error: novoTituloError } = await supabase
            .from("titulos")
            .insert([
              {
                tenant_id,
                cliente_id: titulo.cliente_id,
                venda_id: titulo.venda_id,
                descricao: `${titulo.descricao} (saldo)`,
                valor: novoSaldo,
                valor_pago: 0,
                saldo: novoSaldo,
                data_vencimento: titulo.data_vencimento,
                status: "pendente",
              },
            ]);

          if (novoTituloError) throw novoTituloError;
        }

        const resultado = `
✅ PAGAMENTO REGISTRADO COM SUCESSO
═══════════════════════════════════════════
Título ID: ${titulo_id}
Valor Pago: R$ ${valorPagando.toFixed(2)}
Novo Saldo: R$ ${novoSaldo.toFixed(2)}
Status Atual: ${novoStatus}
${
  novoSaldo > 0
    ? `\n⚠️  Novo título criado para saldo de R$ ${novoSaldo.toFixed(2)}`
    : "\n✅ Título quitado!"
}
═══════════════════════════════════════════
        `;

        return {
          content: [{ type: "text", text: resultado }],
        };
      } catch (error) {
        return {
          content: [{ type: "text", text: `❌ Erro: ${error.message}` }],
          isError: true,
        };
      }
    }

    // 4. Processar venda com fluxo de pagamento
    if (name === "processar_venda_com_pagamento") {
      try {
        const {
          tenant_id,
          cliente_id,
          descricao_venda,
          valor_venda,
          cliente_pagara_total,
        } = args;

        let resultado = `
📝 PROCESSANDO VENDA
═══════════════════════════════════════════
Valor da Venda: R$ ${parseFloat(valor_venda).toFixed(2)}
Cliente: ${cliente_id}
Pagamento: ${cliente_pagara_total ? "TOTAL AGORA" : "PARCELADO/POSTERIOR"}
        `;

        if (cliente_pagara_total) {
          // Pagamento total na venda
          resultado += `

✅ VENDA COM PAGAMENTO TOTAL
   - Título será criado como PAGO
   - Sem saldo pendente
          `;

          // Criar título já pago
          const { data: titulo, error } = await supabase
            .from("titulos")
            .insert([
              {
                tenant_id,
                cliente_id,
                descricao: descricao_venda,
                valor: valor_venda,
                valor_pago: valor_venda,
                saldo: 0,
                status: "pago",
                data_vencimento: new Date().toISOString(),
              },
            ])
            .select();

          if (error) throw error;

          resultado += `
   - Título criado: ${titulo[0].id}
          `;
        } else {
          // Pagamento pendente
          resultado += `

⏳ VENDA COM PAGAMENTO PENDENTE
   - Título será criado como PENDENTE
   - Cliente terá saldo a pagar
          `;

          // Criar título pendente
          const { data: titulo, error } = await supabase
            .from("titulos")
            .insert([
              {
                tenant_id,
                cliente_id,
                descricao: descricao_venda,
                valor: valor_venda,
                valor_pago: 0,
                saldo: valor_venda,
                status: "pendente",
                data_vencimento: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(), // 30 dias
              },
            ])
            .select();

          if (error) throw error;

          resultado += `
   - Título criado: ${titulo[0].id}
   - Vencimento: ${titulo[0].data_vencimento}
   - Saldo a cobrar: R$ ${parseFloat(valor_venda).toFixed(2)}
          `;
        }

        resultado += `
═══════════════════════════════════════════
        `;

        return {
          content: [{ type: "text", text: resultado }],
        };
      } catch (error) {
        return {
          content: [{ type: "text", text: `❌ Erro: ${error.message}` }],
          isError: true,
        };
      }
    }

    // 5. Gerar relatório de títulos por cliente
    if (name === "relatorio_titulos_cliente") {
      try {
        const { cliente_id, tenant_id } = args;

        const { data: titulos, error } = await supabase
          .from("titulos")
          .select("*")
          .eq("cliente_id", cliente_id)
          .eq("tenant_id", tenant_id)
          .order("data_vencimento", { ascending: false });

        if (error) throw error;

        const totalPendente = titulos
          .filter((t) => t.status === "pendente")
          .reduce((sum, t) => sum + parseFloat(t.saldo || t.valor), 0);

        const totalPago = titulos
          .filter((t) => t.status === "pago")
          .reduce((sum, t) => sum + parseFloat(t.valor_pago || 0), 0);

        const totalGeral = titulos.reduce(
          (sum, t) => sum + parseFloat(t.valor),
          0
        );

        const relatorio = `
📊 RELATÓRIO DE TÍTULOS - CLIENTE ${cliente_id}
═══════════════════════════════════════════
Total Geral: R$ ${totalGeral.toFixed(2)}
✅ Pago: R$ ${totalPago.toFixed(2)}
⏳ Pendente: R$ ${totalPendente.toFixed(2)}

TÍTULOS:
${
  titulos
    .map(
      (t) =>
        `${t.status === "pago" ? "✅" : "⏳"} ${t.descricao}
   Valor: R$ ${parseFloat(t.valor).toFixed(2)}
   Pago: R$ ${parseFloat(t.valor_pago || 0).toFixed(2)}
   Saldo: R$ ${parseFloat(t.saldo || 0).toFixed(2)}
   Vencimento: ${t.data_vencimento}`
    )
    .join("\n\n")
}
═══════════════════════════════════════════
        `;

        return {
          content: [{ type: "text", text: relatorio }],
        };
      } catch (error) {
        return {
          content: [{ type: "text", text: `❌ Erro: ${error.message}` }],
          isError: true,
        };
      }
    }

    return {
      content: [{ type: "text", text: `❌ Ferramenta desconhecida: ${name}` }],
      isError: true,
    };
  }
);

// ============================================
// LISTAR FERRAMENTAS DISPONÍVEIS
// ============================================

server.setRequestHandler("tools/list", async () => {
  return {
    tools: [
      {
        name: "listar_titulos_pendentes",
        description:
          "Lista todos os títulos pendentes de um cliente específico",
        inputSchema: {
          type: "object",
          properties: {
            cliente_id: {
              type: "string",
              description: "ID do cliente",
            },
            tenant_id: {
              type: "string",
              description: "ID do tenant/organização",
            },
          },
          required: ["cliente_id", "tenant_id"],
        },
      },
      {
        name: "consultar_titulo",
        description: "Obtém detalhes completos de um título específico",
        inputSchema: {
          type: "object",
          properties: {
            titulo_id: {
              type: "string",
              description: "ID do título",
            },
            tenant_id: {
              type: "string",
              description: "ID do tenant/organização",
            },
          },
          required: ["titulo_id", "tenant_id"],
        },
      },
      {
        name: "registrar_pagamento",
        description:
          "Registra um pagamento de título (total ou parcial) e cria novo título para saldo se necessário",
        inputSchema: {
          type: "object",
          properties: {
            titulo_id: {
              type: "string",
              description: "ID do título a pagar",
            },
            tenant_id: {
              type: "string",
              description: "ID do tenant/organização",
            },
            valor_pagamento: {
              type: "number",
              description: "Valor a pagar",
            },
            tipo_pagamento: {
              type: "string",
              enum: ["total", "parcial"],
              description: "Se é pagamento total ou parcial",
            },
          },
          required: [
            "titulo_id",
            "tenant_id",
            "valor_pagamento",
            "tipo_pagamento",
          ],
        },
      },
      {
        name: "processar_venda_com_pagamento",
        description:
          "Processa uma venda e cria título com fluxo de pagamento (total ou pendente)",
        inputSchema: {
          type: "object",
          properties: {
            tenant_id: {
              type: "string",
              description: "ID do tenant/organização",
            },
            cliente_id: {
              type: "string",
              description: "ID do cliente",
            },
            descricao_venda: {
              type: "string",
              description: "Descrição da venda",
            },
            valor_venda: {
              type: "number",
              description: "Valor total da venda",
            },
            cliente_pagara_total: {
              type: "boolean",
              description: "Se cliente pagará total ou deixará pendente",
            },
          },
          required: [
            "tenant_id",
            "cliente_id",
            "descricao_venda",
            "valor_venda",
            "cliente_pagara_total",
          ],
        },
      },
      {
        name: "relatorio_titulos_cliente",
        description:
          "Gera relatório completo de títulos de um cliente (total, pago, pendente)",
        inputSchema: {
          type: "object",
          properties: {
            cliente_id: {
              type: "string",
              description: "ID do cliente",
            },
            tenant_id: {
              type: "string",
              description: "ID do tenant/organização",
            },
          },
          required: ["cliente_id", "tenant_id"],
        },
      },
    ],
  };
});

// ============================================
// INICIAR SERVIDOR MCP
// ============================================

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.log("✅ MCP Título Payments Server iniciado");
}

main().catch(console.error);
