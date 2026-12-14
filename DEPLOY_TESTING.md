# 🧪 Sistema de Testes de Integridade para Deploy

## Visão Geral

O CRM Guardian possui um sistema automatizado de validação de integridade que roda **antes de cada deploy** para garantir que:

✅ Todas as tabelas estão acessíveis  
✅ Não há dados corrompidos ou inválidos  
✅ Relacionamentos entre dados estão íntegros  
✅ Não há duplicatas críticas  
✅ Variáveis de ambiente estão configuradas  
✅ Build foi bem-sucedido  

Se algum teste falhar, o deploy é **bloqueado automaticamente**.

---

## 📋 Testes Executados

### 1. Conexão com Supabase
Valida que o servidor consegue se conectar ao backend Supabase.

### 2. Existência de Tabelas Críticas
Verifica se todas as tabelas obrigatórias existem:
- `tenants` - Organizações
- `users` - Usuários
- `clientes` - Clientes do CRM
- `vendas` - Vendas registradas
- `titulos` - Títulos/contas a receber
- `produtos` - Produtos/serviços

### 3. Relacionamentos de Dados
Detecta inconsistências como:
- ❌ Vendas sem tenant
- ❌ Títulos sem venda relacionada
- ⚠️ Dados órfãos

### 4. Validação de Duplicatas de Títulos
Procura por títulos duplicados que necessitam limpeza manual.

### 5. Integridade de Valores Financeiros
Garante que não há:
- ❌ Vendas com valor negativo
- ❌ Títulos com valor negativo
- ❌ Descontos maiores que o total

### 6. Build do Frontend
Valida que o build foi bem-sucedido e há arquivos em `dist/`.

### 7. Variáveis de Ambiente
Verifica que todas as variáveis obrigatórias estão configuradas:
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY`

### 8. Existência de Dados Críticos
Valida que há pelo menos um tenant e usuários no sistema.

### 9. Políticas de Segurança (RLS)
Avisa se Row Level Security pode não estar configurado corretamente.

---

## 🚀 Como Usar

### Localmente (Teste antes de fazer push)

```bash
# Executar apenas testes de integridade
npm run test:integrity

# Executar pré-deploy completo (lint + build + testes)
npm run pre-deploy
```

### No Render (Deploy Automático)

1. **Criar serviço no Render**
   - Conectar repositório GitHub
   - Usar `render.yaml` como configuração
   - Configurar variáveis de ambiente no dashboard

2. **Deploy automático**
   - Cada push para `main` inicia o deploy
   - **Pré-deploy**: Testes de integridade
   - Se passar → Deploy continua
   - Se falhar → Deploy bloqueado ❌

3. **Monitorar logs**
   - Dashboard do Render mostra logs dos testes
   - Verá cada teste executado e seu resultado

---

## 📊 Exemplo de Saída

### ✅ Todos os testes passando:

```
═══════════════════════════════════════════════════════════
🧪 INICIANDO TESTES DE INTEGRIDADE DO SISTEMA
═══════════════════════════════════════════════════════════

🔍 Executando: Conexão com Supabase
✅ PASSOU: Conexão com Supabase

🔍 Executando: Tabelas críticas existem
✅ PASSOU: Tabelas críticas existem

...

═══════════════════════════════════════════════════════════
📊 RESUMO: 10 ✅ | 0 ❌
═══════════════════════════════════════════════════════════

✅ VALIDAÇÃO COMPLETA: Sistema pronto para deploy
```

### ❌ Teste falhando (Deploy bloqueado):

```
═══════════════════════════════════════════════════════════
🧪 INICIANDO TESTES DE INTEGRIDADE DO SISTEMA
═══════════════════════════════════════════════════════════

🔍 Executando: Conexão com Supabase
✅ PASSOU: Conexão com Supabase

🔍 Executando: Validação de duplicatas de títulos
❌ FALHOU: Validação de duplicatas de títulos
   Erro: Encontradas 5 títulos duplicados

═══════════════════════════════════════════════════════════
📊 RESUMO: 5 ✅ | 1 ❌
═══════════════════════════════════════════════════════════

❌ DEPLOY BLOQUEADO: Falhas detectadas na validação de integridade
```

---

## 🔧 Configuração no Render

1. **Variáveis de Ambiente**
   - Ir para: Projeto → Environment
   - Adicionar:
     ```
     VITE_SUPABASE_URL=https://seu-url.supabase.co
     VITE_SUPABASE_ANON_KEY=sua-chave-anon
     NODE_ENV=production
     ```

2. **Build Command**
   - Deve ser: `npm run pre-deploy`
   - (Já configurado em `render.yaml`)

3. **Start Command**
   - Deve ser: `npm start`
   - (Já configurado em `render.yaml`)

---

## 📝 Adicionando Novos Testes

Para adicionar um novo teste de integridade:

1. Abrir `tests/integrity-check.js`
2. Adicionar nova validação:

```javascript
test('Nome do teste', async () => {
  // Sua lógica aqui
  if (erroDetectado) {
    throw new Error('Descrição do erro');
  }
});
```

3. Fazer deploy normalmente - o novo teste rodará automaticamente

---

## ⚠️ Troubleshooting

### "DEPLOY BLOQUEADO: Falhas detectadas"

1. Verificar logs no dashboard do Render
2. Executar localmente: `npm run pre-deploy`
3. Corrigir o problema
4. Fazer push novo

### "Variável de ambiente não configurada"

1. Ir para Render → Projeto → Environment
2. Adicionar as variáveis obrigatórias
3. Fazer deploy novamente

### "Build não encontrado em ./dist"

1. Executar localmente: `npm run build`
2. Verificar se há erros no build
3. Corrigir e fazer push

### "Nenhuma tabela acessível"

1. Verificar credentials do Supabase
2. Verificar se banco de dados está online
3. Verificar Row Level Security (RLS)

---

## 📚 Referências

- [Render Documentation](https://render.com/docs)
- [Supabase Status](https://status.supabase.com)
- [Deploy no Render com Node.js](https://render.com/docs/deploy-node-express-app)

---

**Última atualização**: 14/12/2026  
**Versão**: 1.0
