# 💳 MCP Server - Pagamento de Títulos

## Visão Geral

MCP (Model Context Protocol) Server para gerenciar todo o fluxo de pagamento de títulos:
- 📋 Consultar títulos pendentes
- 💰 Registrar pagamentos (total ou parcial)
- 🛍️ Processar venda com fluxo de pagamento
- 📊 Gerar relatórios de títulos

---

## 🚀 Iniciar o Servidor

```bash
node server/mcp-titulo-payments.js
```

Ou via npm (adicionar script em package.json):

```bash
npm run mcp:payments
```

---

## 🛠️ Ferramentas Disponíveis

### 1️⃣ `listar_titulos_pendentes`

**Descrição:** Lista todos os títulos pendentes de um cliente

**Parâmetros:**
```json
{
  "cliente_id": "123",
  "tenant_id": "org-456"
}
```

**Resposta:**
```
📋 Títulos Pendentes - Cliente 123

1. Venda - Produtos A
   ID: titulo-001
   Valor: R$ 500.00
   Vencimento: 2026-12-28
   Status: pendente

2. Venda - Serviço B
   ID: titulo-002
   Valor: R$ 300.00
   Vencimento: 2026-12-15
   Status: pendente
```

---

### 2️⃣ `consultar_titulo`

**Descrição:** Obtém detalhes completos de um título

**Parâmetros:**
```json
{
  "titulo_id": "titulo-001",
  "tenant_id": "org-456"
}
```

**Resposta:**
```
📄 DETALHES DO TÍTULO
═══════════════════════════════════════════
ID: titulo-001
Descrição: Venda - Produtos A
Valor Total: R$ 500.00
Valor Pago: R$ 0.00
Saldo: R$ 500.00
Status: pendente
Vencimento: 2026-12-28
Data de Emissão: 2026-11-14

Venda Relacionada:
  - ID: venda-123
  - Data: 2026-11-14
  - Valor Total: R$ 500.00
═══════════════════════════════════════════
```

---

### 3️⃣ `registrar_pagamento`

**Descrição:** Registra pagamento de título (total ou parcial)

**Parâmetros - Pagamento Total:**
```json
{
  "titulo_id": "titulo-001",
  "tenant_id": "org-456",
  "valor_pagamento": 500.00,
  "tipo_pagamento": "total"
}
```

**Parâmetros - Pagamento Parcial:**
```json
{
  "titulo_id": "titulo-001",
  "tenant_id": "org-456",
  "valor_pagamento": 200.00,
  "tipo_pagamento": "parcial"
}
```

**Resposta (Parcial):**
```
✅ PAGAMENTO REGISTRADO COM SUCESSO
═══════════════════════════════════════════
Título ID: titulo-001
Valor Pago: R$ 200.00
Novo Saldo: R$ 300.00
Status Atual: pendente

⚠️ Novo título criado para saldo de R$ 300.00
═══════════════════════════════════════════
```

**O que acontece:**
- ✅ Pagamento total → Status muda para "pago"
- ⏳ Pagamento parcial → Status permanece "pendente" + novo título criado para o saldo

---

### 4️⃣ `processar_venda_com_pagamento`

**Descrição:** Processa venda com fluxo de pagamento

**Parâmetros - Cliente Paga Total:**
```json
{
  "tenant_id": "org-456",
  "cliente_id": "cliente-123",
  "descricao_venda": "Venda - Produto XYZ",
  "valor_venda": 1500.00,
  "cliente_pagara_total": true
}
```

**Parâmetros - Cliente Deixa Pendente:**
```json
{
  "tenant_id": "org-456",
  "cliente_id": "cliente-123",
  "descricao_venda": "Venda - Produto XYZ",
  "valor_venda": 1500.00,
  "cliente_pagara_total": false
}
```

**Resposta (Pagamento Total):**
```
📝 PROCESSANDO VENDA
═══════════════════════════════════════════
Valor da Venda: R$ 1500.00
Cliente: cliente-123
Pagamento: TOTAL AGORA

✅ VENDA COM PAGAMENTO TOTAL
   - Título será criado como PAGO
   - Sem saldo pendente
   - Título criado: titulo-999
═══════════════════════════════════════════
```

**Resposta (Pendente):**
```
📝 PROCESSANDO VENDA
═══════════════════════════════════════════
Valor da Venda: R$ 1500.00
Cliente: cliente-123
Pagamento: PARCELADO/POSTERIOR

⏳ VENDA COM PAGAMENTO PENDENTE
   - Título será criado como PENDENTE
   - Cliente terá saldo a pagar
   - Título criado: titulo-999
   - Vencimento: 2027-01-13 (30 dias)
   - Saldo a cobrar: R$ 1500.00
═══════════════════════════════════════════
```

---

### 5️⃣ `relatorio_titulos_cliente`

**Descrição:** Gera relatório completo de títulos

**Parâmetros:**
```json
{
  "cliente_id": "cliente-123",
  "tenant_id": "org-456"
}
```

**Resposta:**
```
📊 RELATÓRIO DE TÍTULOS - CLIENTE cliente-123
═══════════════════════════════════════════
Total Geral: R$ 2000.00
✅ Pago: R$ 1200.00
⏳ Pendente: R$ 800.00

TÍTULOS:
⏳ Venda - Produtos A
   Valor: R$ 500.00
   Pago: R$ 0.00
   Saldo: R$ 500.00
   Vencimento: 2026-12-28

✅ Venda - Produtos B
   Valor: R$ 1000.00
   Pago: R$ 1000.00
   Saldo: R$ 0.00
   Vencimento: 2026-12-15

⏳ Venda - Serviço C
   Valor: R$ 500.00
   Pago: R$ 200.00
   Saldo: R$ 300.00
   Vencimento: 2027-01-14

═══════════════════════════════════════════
```

---

## 📝 Fluxo de Venda → Pagamento

### Cenário 1: Venda com Pagamento Total

```
1. Cliente compra produtos (R$ 1500)
   ↓
2. Usar ferramenta: processar_venda_com_pagamento
   ├─ cliente_pagara_total: true
   ↓
3. Título criado com status: PAGO
4. Valor pago: R$ 1500
5. Sem saldo pendente
```

### Cenário 2: Venda com Pagamento Pendente

```
1. Cliente compra produtos (R$ 1500)
   ↓
2. Usar ferramenta: processar_venda_com_pagamento
   ├─ cliente_pagara_total: false
   ↓
3. Título criado com status: PENDENTE
4. Vencimento: +30 dias
5. Saldo pendente: R$ 1500
   ↓
6. Cliente paga depois (parcial ou total)
   ├─ Usar: registrar_pagamento
   ├─ valor_pagamento: R$ 500 (parcial)
   ├─ tipo_pagamento: "parcial"
   ↓
7. Título original atualizado:
   ├─ Valor pago: R$ 500
   ├─ Saldo: R$ 1000
   ├─ Status: pendente
   ↓
8. Novo título criado para saldo:
   ├─ Valor: R$ 1000
   ├─ Status: pendente
   ↓
9. Cliente paga resto
   ├─ Usar: registrar_pagamento
   ├─ titulo_id: novo-titulo
   ├─ valor_pagamento: R$ 1000
   ├─ tipo_pagamento: "total"
   ↓
10. Título finalizado:
    ├─ Status: pago
    ├─ Saldo: R$ 0
```

---

## 🔄 Integração com Frontend

### Exemplo de chamada via Claude:

```
"Preciso consultar os títulos pendentes do cliente 123 na organização org-456"

Claude usa ferramenta: listar_titulos_pendentes
Parâmetros: { cliente_id: "123", tenant_id: "org-456" }
Resultado: Lista de títulos
```

### Exemplo de pagamento:

```
"Registre um pagamento parcial de R$ 500 para o título titulo-001"

Claude usa ferramenta: registrar_pagamento
Parâmetros: { 
  titulo_id: "titulo-001",
  valor_pagamento: 500,
  tipo_pagamento: "parcial",
  tenant_id: "org-456"
}
Resultado: Pagamento registrado + novo título criado para saldo
```

---

## 📚 Casos de Uso

### Use Case 1: Cliente Paga Tudo na Venda
```
"Novo cliente comprou R$ 2000 e já pagou"
→ processar_venda_com_pagamento(cliente_pagara_total=true)
```

### Use Case 2: Cliente Vai Pagar Depois
```
"Venda de R$ 2000 para cliente, vai pagar em 30 dias"
→ processar_venda_com_pagamento(cliente_pagara_total=false)
```

### Use Case 3: Cliente Paga em Múltiplas Parcelas
```
"Primeira parcela de R$ 500 do título XYZ"
→ registrar_pagamento(tipo_pagamento="parcial", valor_pagamento=500)
→ Novo título criado para saldo

"Segunda parcela de R$ 500"
→ registrar_pagamento(tipo_pagamento="parcial", valor_pagamento=500)
→ Novo título criado para saldo

"Terceira parcela R$ 1000 (última)"
→ registrar_pagamento(tipo_pagamento="total", valor_pagamento=1000)
→ Título finalizado
```

### Use Case 4: Relatório de Cliente
```
"Qual é a situação financeira do cliente 123?"
→ relatorio_titulos_cliente(cliente_id="123")
→ Total geral, pago, pendente, lista completa
```

---

## ⚙️ Configuração

### Adicionar script ao package.json:

```json
{
  "scripts": {
    "mcp:payments": "node server/mcp-titulo-payments.js"
  }
}
```

### Variáveis de Ambiente Necessárias:

```
VITE_SUPABASE_URL=https://seu-db.supabase.co
VITE_SUPABASE_ANON_KEY=sua-chave-anonima
```

---

## 🔐 Segurança

- ✅ Validação de tenant_id (isolamento de dados)
- ✅ Validação de valores positivos
- ✅ Verificação de saldo antes de pagamento
- ✅ Auditoria de pagamentos
- ✅ Criação automática de títulos para saldo

---

## 📊 Banco de Dados

### Tabela: titulos

| Campo | Tipo | Descrição |
|-------|------|-----------|
| id | UUID | ID único do título |
| tenant_id | UUID | Organização |
| cliente_id | UUID | Cliente |
| venda_id | UUID | Venda relacionada |
| descricao | TEXT | Descrição |
| valor | DECIMAL | Valor total |
| valor_pago | DECIMAL | Valor já pago |
| saldo | DECIMAL | Saldo pendente |
| status | ENUM | pendente/pago/vencido |
| data_vencimento | DATE | Vencimento |
| data_pagamento | TIMESTAMP | Quando foi pago |
| created_at | TIMESTAMP | Data criação |
| updated_at | TIMESTAMP | Data atualização |

---

## 🚀 Próximos Passos

1. ✅ MCP Server criado
2. ⏳ Integração com interface web
3. ⏳ Webhooks para notificações
4. ⏳ Relatórios PDF de títulos
5. ⏳ Integração com gateway de pagamento

---

**Versão**: 1.0  
**Última Atualização**: 14/12/2026
