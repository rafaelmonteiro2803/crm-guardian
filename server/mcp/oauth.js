// Servidor OAuth 2.1 do conector MCP.
// O login é feito no próprio Supabase (e-mail e senha do CRM) e, em seguida,
// o usuário escolhe a empresa (tenant) com a qual a conexão vai trabalhar.
// Os tokens entregues ao Claude são a sessão do Supabase do usuário com o
// tenant escolhido assinado na frente ("<tenant assinado>~<token supabase>"),
// então todas as consultas passam pelo RLS normal e ficam presas ao tenant.
//
// O registro de clientes é sem estado: os dados do cliente vão assinados
// dentro do próprio client_id, para sobreviver a reinícios do servidor.

import crypto from "crypto";
import { InvalidGrantError, InvalidTokenError } from "@modelcontextprotocol/sdk/server/auth/errors.js";
import { createAnonClient, createUserClient } from "./supabase.js";

const CODE_TTL_MS = 5 * 60 * 1000;
const LOGIN_TTL_MS = 15 * 60 * 1000;
const SEP = "~";

const b64 = (buf) => Buffer.from(buf).toString("base64url");
const fromB64 = (s) => Buffer.from(s, "base64url").toString("utf8");

export function createOAuthProvider({ secret }) {
  const hmac = (value) => crypto.createHmac("sha256", secret).update(value).digest("base64url");

  const sign = (obj) => {
    const payload = b64(JSON.stringify(obj));
    return `${payload}.${hmac(payload)}`;
  };

  const verify = (token) => {
    const [payload, sig] = String(token || "").split(".");
    if (!payload || !sig) return null;
    const expected = hmac(payload);
    if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
    try {
      return JSON.parse(fromB64(payload));
    } catch {
      return null;
    }
  };

  // Códigos de autorização e logins aguardando a escolha da empresa
  // ficam em memória por poucos minutos
  const codes = new Map();
  const selecoes = new Map();
  const limparCodigos = () => {
    const agora = Date.now();
    for (const mapa of [codes, selecoes]) for (const [k, item] of mapa) if (item.expiresAt < agora) mapa.delete(k);
  };

  // Junta e separa o tenant escolhido e o token do Supabase
  const embrulhar = (tenantId, tokenSupabase) => `${sign({ t: tenantId })}${SEP}${tokenSupabase}`;
  const desembrulhar = (token) => {
    const i = String(token || "").indexOf(SEP);
    if (i < 0) return null;
    const dados = verify(token.slice(0, i));
    return dados?.t ? { tenantId: dados.t, tokenSupabase: token.slice(i + 1) } : null;
  };

  const clientsStore = {
    getClient(clientId) {
      const meta = verify(clientId);
      if (!meta) return undefined;
      const client = { ...meta, client_id: clientId };
      if (meta.token_endpoint_auth_method && meta.token_endpoint_auth_method !== "none") {
        client.client_secret = hmac(`secret:${clientId}`);
        client.client_secret_expires_at = 0;
      }
      return client;
    },
    registerClient(client) {
      const { client_secret, client_secret_expires_at, client_id, client_id_issued_at, ...meta } = client;
      const id = sign(meta);
      const registrado = { ...meta, client_id: id, client_id_issued_at };
      if (client_secret) {
        registrado.client_secret = hmac(`secret:${id}`);
        registrado.client_secret_expires_at = 0;
      }
      return registrado;
    },
  };

  const tokensDaSessao = (session, tenantId) => ({
    access_token: embrulhar(tenantId, session.access_token),
    token_type: "bearer",
    expires_in: session.expires_in,
    refresh_token: embrulhar(tenantId, session.refresh_token),
  });

  const provider = {
    clientsStore,

    async authorize(client, params, res) {
      const pedido = sign({
        clientId: client.client_id,
        clientName: client.client_name || "Claude",
        redirectUri: params.redirectUri,
        codeChallenge: params.codeChallenge,
        state: params.state,
        resource: params.resource?.href,
        exp: Date.now() + LOGIN_TTL_MS,
      });
      res.type("html").send(paginaLogin({ pedido, clientName: client.client_name }));
    },

    async challengeForAuthorizationCode(client, code) {
      const item = codes.get(code);
      if (!item || item.clientId !== client.client_id || item.expiresAt < Date.now()) {
        throw new InvalidGrantError("Código de autorização inválido ou expirado");
      }
      return item.codeChallenge;
    },

    async exchangeAuthorizationCode(client, code, _verifier, redirectUri) {
      limparCodigos();
      const item = codes.get(code);
      codes.delete(code);
      if (!item || item.clientId !== client.client_id) throw new InvalidGrantError("Código de autorização inválido ou expirado");
      if (redirectUri && redirectUri !== item.redirectUri) throw new InvalidGrantError("redirect_uri não confere");
      return tokensDaSessao(item.session, item.tenantId);
    },

    async exchangeRefreshToken(_client, refreshToken) {
      const partes = desembrulhar(refreshToken);
      if (!partes) throw new InvalidGrantError("Refresh token inválido; conecte de novo");
      const { data, error } = await createAnonClient().auth.refreshSession({ refresh_token: partes.tokenSupabase });
      if (error || !data.session) throw new InvalidGrantError("Refresh token inválido ou expirado");
      return tokensDaSessao(data.session, partes.tenantId);
    },

    async verifyAccessToken(token) {
      const partes = desembrulhar(token);
      if (!partes) throw new InvalidTokenError("Token inválido");
      const { data, error } = await createAnonClient().auth.getUser(partes.tokenSupabase);
      if (error || !data.user) throw new InvalidTokenError("Token inválido ou expirado");
      let expiresAt;
      try {
        expiresAt = JSON.parse(fromB64(partes.tokenSupabase.split(".")[1])).exp;
      } catch {
        expiresAt = undefined;
      }
      return {
        token,
        clientId: "supabase",
        scopes: [],
        expiresAt,
        extra: { userId: data.user.id, email: data.user.email, tenantId: partes.tenantId, tokenSupabase: partes.tokenSupabase },
      };
    },
  };

  const expirado = (res) =>
    res.status(400).type("html").send(paginaErro("O pedido de login expirou. Volte ao Claude e conecte de novo."));

  // Gera o código de autorização e devolve o usuário ao Claude
  const concluir = (res, dados, session, tenantId) => {
    const code = crypto.randomBytes(32).toString("base64url");
    codes.set(code, {
      clientId: dados.clientId,
      redirectUri: dados.redirectUri,
      codeChallenge: dados.codeChallenge,
      session,
      tenantId,
      expiresAt: Date.now() + CODE_TTL_MS,
    });
    const destino = new URL(dados.redirectUri);
    destino.searchParams.set("code", code);
    if (dados.state) destino.searchParams.set("state", dados.state);
    res.redirect(302, destino.href);
  };

  // Etapa 1: e-mail e senha, validados no Supabase
  const handleLogin = async (req, res) => {
    const { pedido, email, senha } = req.body || {};
    const dados = verify(pedido);
    if (!dados || dados.exp < Date.now()) return expirado(res);

    const { data, error } = await createAnonClient().auth.signInWithPassword({ email, password: senha });
    if (error || !data.session) {
      return res.status(401).type("html").send(paginaLogin({ pedido, clientName: dados.clientName, email, erro: "E-mail ou senha inválidos." }));
    }

    const { data: membros, error: erroMembros } = await createUserClient(data.session.access_token)
      .from("tenant_members")
      .select("tenant_id, role, tenants(nome)")
      .eq("user_id", data.user.id);
    const empresas = (membros || [])
      .map((m) => ({ id: m.tenant_id, nome: m.tenants?.nome || m.tenant_id, papel: m.role }))
      .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
    if (erroMembros || !empresas.length) {
      return res.status(403).type("html").send(paginaErro("Este usuário não está vinculado a nenhuma empresa no CRM."));
    }

    limparCodigos();
    if (empresas.length === 1) return concluir(res, dados, data.session, empresas[0].id);

    const selecao = crypto.randomBytes(32).toString("base64url");
    selecoes.set(selecao, { dados, session: data.session, empresas, expiresAt: Date.now() + LOGIN_TTL_MS });
    res.type("html").send(paginaEmpresas({ selecao, empresas, clientName: dados.clientName }));
  };

  // Etapa 2: escolha da empresa com a qual a conexão vai trabalhar
  const handleEmpresa = (req, res) => {
    const { selecao, tenant_id } = req.body || {};
    limparCodigos();
    const item = selecoes.get(selecao);
    if (!item) return expirado(res);
    if (!item.empresas.some((e) => e.id === tenant_id)) {
      return res.status(400).type("html").send(paginaEmpresas({ selecao, empresas: item.empresas, clientName: item.dados.clientName, erro: "Escolha uma empresa." }));
    }
    selecoes.delete(selecao);
    concluir(res, item.dados, item.session, tenant_id);
  };

  return { provider, handleLogin, handleEmpresa };
}

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const layout = (conteudo) => `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Guardian CRM - Conectar</title>
<style>
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; background: #f9fafb; font-family: system-ui, sans-serif; color: #1f2937; }
  .card { background: #fff; border: 1px solid #e5e7eb; border-radius: 8px; padding: 24px; width: 100%; max-width: 340px; margin: 16px; }
  h1 { font-size: 16px; margin: 0 0 4px; }
  p { font-size: 13px; color: #6b7280; margin: 0 0 16px; }
  label { display: block; font-size: 12px; color: #4b5563; margin-bottom: 4px; }
  input { width: 100%; box-sizing: border-box; border: 1px solid #e5e7eb; border-radius: 4px; padding: 8px 10px; font-size: 14px; margin-bottom: 12px; }
  button { width: 100%; background: #1f2937; color: #fff; border: 0; border-radius: 4px; padding: 9px; font-size: 13px; cursor: pointer; }
  .empresa { display: flex; align-items: center; gap: 8px; border: 1px solid #e5e7eb; border-radius: 4px; padding: 8px 10px; margin-bottom: 8px; font-size: 13px; color: #1f2937; cursor: pointer; }
  .empresa input { width: auto; margin: 0; }
  .empresa span { margin-left: auto; font-size: 11px; color: #9ca3af; }
  .lista { margin-bottom: 12px; }
  .erro { background: #fef2f2; border: 1px solid #fecaca; color: #b91c1c; font-size: 12px; padding: 8px; border-radius: 4px; margin-bottom: 12px; }
</style>
</head>
<body><div class="card">${conteudo}</div></body>
</html>`;

const paginaLogin = ({ pedido, clientName, email = "", erro = "" }) =>
  layout(`
  <h1>Conectar ao Guardian CRM</h1>
  <p>${esc(clientName || "Claude")} quer consultar os dados do CRM com o seu usuário. Entre com o seu login do sistema.</p>
  ${erro ? `<div class="erro">${esc(erro)}</div>` : ""}
  <form method="post" action="/oauth/login">
    <input type="hidden" name="pedido" value="${esc(pedido)}">
    <label for="email">E-mail</label>
    <input id="email" name="email" type="email" required autocomplete="username" value="${esc(email)}">
    <label for="senha">Senha</label>
    <input id="senha" name="senha" type="password" required autocomplete="current-password">
    <button type="submit">Entrar e autorizar</button>
  </form>`);

const paginaEmpresas = ({ selecao, empresas, clientName, erro = "" }) =>
  layout(`
  <h1>Escolha a empresa</h1>
  <p>${esc(clientName || "Claude")} vai trabalhar somente com a empresa escolhida. Para usar outra, conecte de novo.</p>
  ${erro ? `<div class="erro">${esc(erro)}</div>` : ""}
  <form method="post" action="/oauth/empresa">
    <input type="hidden" name="selecao" value="${esc(selecao)}">
    <div class="lista">
      ${empresas
        .map(
          (e, i) => `<label class="empresa"><input type="radio" name="tenant_id" value="${esc(e.id)}" ${i === 0 ? "required" : ""}>${esc(e.nome)}<span>${esc(e.papel || "")}</span></label>`
        )
        .join("")}
    </div>
    <button type="submit">Conectar</button>
  </form>`);

const paginaErro = (mensagem) => layout(`<h1>Não foi possível conectar</h1><p>${esc(mensagem)}</p>`);
