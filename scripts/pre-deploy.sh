#!/bin/bash

# Script de Pré-Deploy
# Executa testes de integridade antes de fazer deploy

set -e  # Sai se qualquer comando falhar

echo "════════════════════════════════════════════════════════════"
echo "🚀 INICIANDO PRÉ-DEPLOY"
echo "════════════════════════════════════════════════════════════"

# 1. Instalar dependências (se necessário)
echo ""
echo "📦 Verificando dependências..."
npm ci --prefer-offline --no-audit

# 2. Lint e testes de code quality (se houver)
echo ""
echo "🔍 Verificando code quality..."
if [ -f package.json ] && grep -q '"lint"' package.json; then
  echo "   Executando lint..."
  npm run lint || true  # Não bloqueia se lint falhar
else
  echo "   ✓ Nenhum linter configurado"
fi

# 3. Build da aplicação
echo ""
echo "🏗️  Construindo aplicação..."
npm run build

# 4. Testes de integridade do sistema
echo ""
echo "✅ Iniciando testes de integridade do sistema..."
node tests/integrity-check.js

echo ""
echo "════════════════════════════════════════════════════════════"
echo "✅ PRÉ-DEPLOY COMPLETO - PRONTO PARA DEPLOY"
echo "════════════════════════════════════════════════════════════"
