// Conector MCP do Guardian CRM (para Claude, Claude Duet etc.).
// Endpoint: <MCP_PUBLIC_URL>/mcp, com login OAuth pelo usuário do CRM.

import express from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { mcpAuthRouter, getOAuthProtectedResourceMetadataUrl } from "@modelcontextprotocol/sdk/server/auth/router.js";
import { requireBearerAuth } from "@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js";
import { createOAuthProvider } from "./oauth.js";
import { registrarFerramentas } from "./tools.js";
import { supabaseConfigurado } from "./supabase.js";

export function montarMcp(app) {
  const publicUrl = process.env.MCP_PUBLIC_URL;
  const secret = process.env.MCP_OAUTH_SECRET;
  if (!publicUrl || !secret || !supabaseConfigurado()) {
    console.log("ℹ️  Conector MCP desativado (defina MCP_PUBLIC_URL, MCP_OAUTH_SECRET e as variáveis do Supabase)");
    return;
  }

  const baseUrl = new URL(publicUrl);
  const mcpUrl = new URL("/mcp", baseUrl);
  const { provider, handleLogin, handleEmpresa } = createOAuthProvider({ secret });

  app.use(
    mcpAuthRouter({
      provider,
      issuerUrl: baseUrl,
      resourceServerUrl: mcpUrl,
      resourceName: "Guardian CRM",
    })
  );
  app.post("/oauth/login", express.urlencoded({ extended: false }), handleLogin);
  app.post("/oauth/empresa", express.urlencoded({ extended: false }), handleEmpresa);

  const auth = requireBearerAuth({
    verifier: provider,
    resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(mcpUrl),
  });

  // Modo sem sessão: um servidor MCP novo por requisição
  app.post("/mcp", auth, express.json({ limit: "1mb" }), async (req, res) => {
    const server = new McpServer({ name: "guardian-crm", version: "1.0.0" });
    registrarFerramentas(server);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on("close", () => {
      transport.close();
      server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (e) {
      console.error("❌ Erro no MCP:", e);
      if (!res.headersSent) {
        res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "Erro interno" }, id: null });
      }
    }
  });

  const naoPermitido = (req, res) =>
    res.status(405).json({ jsonrpc: "2.0", error: { code: -32000, message: "Método não permitido" }, id: null });
  app.get("/mcp", auth, naoPermitido);
  app.delete("/mcp", auth, naoPermitido);

  console.log(`🤖 Conector MCP ativo em ${mcpUrl.href}`);
}
