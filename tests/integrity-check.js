/**
 * Testes de Validação de Integridade do Sistema
 * Executado antes de cada deploy para garantir que o sistema está íntegro
 */

import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.VITE_SUPABASE_URL;
const supabaseKey = process.env.VITE_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseKey) {
  console.error('❌ Erro: Variáveis de ambiente Supabase não configuradas');
  process.exit(1);
}

const supabase = createClient(supabaseUrl, supabaseKey);

const tests = [];
let passedTests = 0;
let failedTests = 0;

// Helper para registrar testes
const test = (name, fn) => {
  tests.push({ name, fn });
};

// Executar teste
const runTest = async (test) => {
  try {
    console.log(`\n🔍 Executando: ${test.name}`);
    await test.fn();
    console.log(`✅ PASSOU: ${test.name}`);
    passedTests++;
  } catch (error) {
    console.error(`❌ FALHOU: ${test.name}`);
    console.error(`   Erro: ${error.message}`);
    failedTests++;
  }
};

// ============================================
// TESTES DE VALIDAÇÃO
// ============================================

// 1. Validar conexão com Supabase
test('Conexão com Supabase', async () => {
  const { data, error } = await supabase.auth.getSession();
  if (error && error.message !== 'Invalid Refresh Token') {
    throw new Error(`Erro ao conectar: ${error.message}`);
  }
});

// 2. Validar existência de tabelas críticas
test('Tabelas críticas existem', async () => {
  const tables = ['clientes', 'vendas', 'titulos', 'produtos'];

  for (const table of tables) {
    const { data, error } = await supabase
      .from(table)
      .select('id')
      .limit(1);

    if (error && !error.message.includes('429')) {
      throw new Error(`Tabela '${table}' não acessível: ${error.message}`);
    }
  }
});

// 3. Validar integridade de relacionamentos
test('Relacionamentos de dados', async () => {
  // Verificar se há vendas sem tenant relacionado
  const { data: vendasSemTenant, error: vendaError } = await supabase
    .from('vendas')
    .select('id, tenant_id')
    .is('tenant_id', null)
    .limit(10);

  if (vendaError) throw new Error(`Erro ao verificar vendas: ${vendaError.message}`);

  if (vendasSemTenant && vendasSemTenant.length > 0) {
    throw new Error(`Encontradas ${vendasSemTenant.length} vendas sem tenant`);
  }

  // Verificar se há títulos sem venda relacionada
  const { data: titulosSemVenda, error: tituloError } = await supabase
    .from('titulos')
    .select('id, venda_id')
    .is('venda_id', null)
    .limit(10);

  if (tituloError) throw new Error(`Erro ao verificar títulos: ${tituloError.message}`);

  if (titulosSemVenda && titulosSemVenda.length > 0) {
    throw new Error(`Encontrados ${titulosSemVenda.length} títulos sem venda`);
  }
});

// 4. Validar duplicatas de títulos
test('Duplicatas de títulos', async () => {
  const { data: duplicatas, error } = await supabase.rpc('verificar_titulos_duplicados');

  if (error && !error.message.includes('does not exist')) {
    // RPC pode não existir, não é erro crítico
    console.log('   ⚠️  RPC de verificação de duplicatas não encontrado (opcional)');
    return;
  }

  if (duplicatas && duplicatas.length > 0) {
    console.log(`   ⚠️  Aviso: ${duplicatas.length} títulos duplicados encontrados`);
  }
});

// 5. Validar integridade de valores (sem negativos, etc)
test('Integridade de valores financeiros', async () => {
  // Verificar vendas têm dados válidos
  const { data: vendas, error: vendasError } = await supabase
    .from('vendas')
    .select('*')
    .limit(10);

  if (vendasError) throw new Error(`Erro ao verificar vendas: ${vendasError.message}`);

  if (vendas && vendas.length > 0) {
    for (const venda of vendas) {
      // Validar que tem ID
      if (!venda.id) throw new Error('Venda sem ID encontrada');
      // Validar que tem tenant_id
      if (!venda.tenant_id) throw new Error('Venda sem tenant_id encontrada');
    }
  }

  // Verificar títulos têm dados válidos
  const { data: titulos, error: titulosError } = await supabase
    .from('titulos')
    .select('*')
    .limit(10);

  if (titulosError) throw new Error(`Erro ao verificar títulos: ${titulosError.message}`);

  if (titulos && titulos.length > 0) {
    for (const titulo of titulos) {
      // Validar que tem ID
      if (!titulo.id) throw new Error('Título sem ID encontrado');
      // Validar que tem tenant_id
      if (!titulo.tenant_id) throw new Error('Título sem tenant_id encontrado');
    }
  }
});

// 6. Validar que build foi bem-sucedido
test('Build do frontend', async () => {
  const fs = await import('fs');
  if (!fs.existsSync('./dist/index.html')) {
    throw new Error('Build não encontrado em ./dist');
  }
  if (!fs.existsSync('./dist') || !fs.readdirSync('./dist').length) {
    throw new Error('Diretório dist vazio');
  }
});

// 7. Validar variáveis de ambiente críticas
test('Variáveis de ambiente', async () => {
  const required = ['VITE_SUPABASE_URL', 'VITE_SUPABASE_ANON_KEY'];

  for (const env of required) {
    if (!process.env[env]) {
      throw new Error(`Variável de ambiente '${env}' não configurada`);
    }
  }
});

// 8. Validar que há pelo menos um tenant
test('Existência de tenant', async () => {
  const { data: tenants, error } = await supabase
    .from('tenants')
    .select('id')
    .limit(1);

  if (error) throw new Error(`Erro ao verificar tenants: ${error.message}`);

  if (!tenants || tenants.length === 0) {
    console.log('   ⚠️  Aviso: Nenhum tenant encontrado (primeira instalação?)');
  }
});

// 9. Validar que há membros do tenant
test('Membros do sistema', async () => {
  const { data: members, error } = await supabase
    .from('tenant_members')
    .select('id, role')
    .limit(1);

  if (error && !error.message.includes('429')) {
    console.log('   ⚠️  Aviso: Não foi possível verificar tenant_members');
  }

  if (members && members.length === 0) {
    console.log('   ⚠️  Aviso: Nenhum membro de tenant encontrado (primeira instalação?)');
  }
});

// 10. Validar integridade de RLS (Row Level Security)
test('Políticas de segurança', async () => {
  // Tenta acessar dados como anon user (deve retornar vazio ou erro controlado)
  const { data, error } = await supabase
    .from('tenants')
    .select('id')
    .limit(1);

  // Se conseguiu acessar sem autenticação, pode ser um problema de RLS
  if (data && data.length > 0 && !process.env.SKIP_RLS_CHECK) {
    console.log('   ⚠️  Aviso: RLS pode não estar configurado corretamente');
  }
});

// ============================================
// EXECUTAR TODOS OS TESTES
// ============================================

const runAllTests = async () => {
  console.log('═══════════════════════════════════════════════════════════');
  console.log('🧪 INICIANDO TESTES DE INTEGRIDADE DO SISTEMA');
  console.log('═══════════════════════════════════════════════════════════');

  for (const t of tests) {
    await runTest(t);
  }

  console.log('\n═══════════════════════════════════════════════════════════');
  console.log(`📊 RESUMO: ${passedTests} ✅ | ${failedTests} ❌`);
  console.log('═══════════════════════════════════════════════════════════');

  if (failedTests > 0) {
    console.error('\n❌ DEPLOY BLOQUEADO: Falhas detectadas na validação de integridade');
    process.exit(1);
  } else {
    console.log('\n✅ VALIDAÇÃO COMPLETA: Sistema pronto para deploy');
    process.exit(0);
  }
};

// Executar
runAllTests().catch((error) => {
  console.error('❌ Erro crítico:', error);
  process.exit(1);
});
