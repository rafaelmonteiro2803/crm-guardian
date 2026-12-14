import { useState, useEffect } from "react";
import {
  fetchVendas,
  createVenda,
  updateVenda,
  deleteVenda,
  fetchTitulos,
  createTitulo,
  updateTitulo,
  deleteTitulo,
  createOrdemServico,
  fetchOrdemServicoPorVenda,
  updateOrdemServico,
} from "../services/vendasService";

const hoje = () => new Date().toISOString().split("T")[0];

export function useVendas(tenantId, userId, onNovaOS, onAtualizarOS) {
  const [vendas, setVendas] = useState([]);
  const [titulos, setTitulos] = useState([]);

  const carregarVendas = async () => {
    if (!tenantId) return;
    const data = await fetchVendas(tenantId);
    setVendas(data);
  };

  const carregarTitulos = async () => {
    if (!tenantId) return;
    const data = await fetchTitulos(tenantId);
    setTitulos(data);
  };

  useEffect(() => {
    carregarVendas();
    carregarTitulos();
  }, [tenantId]);

  const calcularTotalVenda = (itens, desconto) => {
    const sub = itens.reduce(
      (s, i) => s + parseFloat(i.valor_unitario || 0) * parseFloat(i.quantidade || 1),
      0
    );
    return Math.max(sub - parseFloat(desconto || 0), 0);
  };

  const salvarVenda = async (form, editando, onSuccess) => {
    if (!form.descricao.trim()) {
      alert("Descrição é obrigatória!");
      return;
    }
    if (form.itens.length === 0) {
      alert("É obrigatório adicionar ao menos 1 produto ou serviço!");
      return;
    }
    const valorTotal = calcularTotalVenda(form.itens, form.desconto);
    const payload = {
      cliente_id: form.cliente_id,
      descricao: form.descricao,
      valor: valorTotal,
      data_venda: form.data_venda,
      forma_pagamento: form.forma_pagamento,
      observacoes: form.observacoes,
      desconto: form.desconto === "" ? 0 : parseFloat(form.desconto),
      itens: form.itens,
    };

    if (editando) {
      const updated = await updateVenda(editando.id, payload);
      if (updated) {
        setVendas((prev) => prev.map((v) => (v.id === editando.id ? updated : v)));

        const tituloRelacionado = titulos.find(
          (t) => t.venda_id === editando.id && t.status === "pendente"
        );
        if (tituloRelacionado) {
          const tituloAtualizado = await updateTitulo(tituloRelacionado.id, {
            descricao: updated.descricao,
            valor: updated.valor,
            data_vencimento: updated.data_venda || tituloRelacionado.data_vencimento,
          });
          if (tituloAtualizado) {
            setTitulos((prev) =>
              prev.map((t) => (t.id === tituloRelacionado.id ? tituloAtualizado : t))
            );
          }
        }

        const osRelacionadas = await fetchOrdemServicoPorVenda(editando.id);
        for (const os of osRelacionadas) {
          const osAtualizada = await updateOrdemServico(os.id, {
            descricao: updated.descricao,
            itens: updated.itens || [],
            valor_total: updated.valor,
            cliente_id: updated.cliente_id,
          });
          if (osAtualizada) onAtualizarOS?.(osAtualizada);
        }
      }
    } else {
      const created = await createVenda({ ...payload, user_id: userId, tenant_id: tenantId });
      if (created) {
        setVendas((prev) => [created, ...prev]);

        const novoTitulo = {
          venda_id: created.id,
          descricao: created.descricao,
          valor: created.valor,
          data_emissao: hoje(),
          data_vencimento: created.data_venda || hoje(),
          status: "pendente",
          user_id: userId,
          tenant_id: tenantId,
        };
        const titulo = await createTitulo(novoTitulo);
        if (titulo) setTitulos((prev) => [...prev, titulo]);

        const novaOS = {
          numero_os: "OS" + new Date().getFullYear() + "-" + String(Date.now()).slice(-6),
          venda_id: created.id,
          cliente_id: created.cliente_id,
          descricao: created.descricao,
          itens: created.itens || [],
          valor_total: created.valor,
          status: "aguardando_atendimento",
          data_abertura: created.data_venda || hoje(),
          user_id: userId,
          tenant_id: tenantId,
        };
        const os = await createOrdemServico(novaOS);
        if (os) onNovaOS?.(os);
      }
    }
    onSuccess?.();
  };

  const excluirVenda = async (id) => {
    if (!confirm("Excluir venda?")) return;
    await deleteVenda(id);
    setVendas((prev) => prev.filter((v) => v.id !== id));
  };

  const _criarSaldoTitulo = async (vendaRel, titulosAtuais, dataVencimento) => {
    const totalPago = titulosAtuais
      .filter((t) => t.venda_id === vendaRel.id && t.status === "pago")
      .reduce((a, t) => a + Number(t.valor), 0);
    const saldo = Number(vendaRel.valor) - totalPago;
    if (saldo > 0.01) {
      const descricaoSaldo = `${vendaRel.descricao} (saldo)`;
      const valorSaldoArredondado = parseFloat(saldo.toFixed(2));

      const jáExiste = titulosAtuais.some(
        (t) =>
          t.venda_id === vendaRel.id &&
          t.descricao === descricaoSaldo &&
          parseFloat(t.valor) === valorSaldoArredondado &&
          t.status === "pendente"
      );

      if (jáExiste) return null;

      const ts = {
        venda_id: vendaRel.id,
        descricao: descricaoSaldo,
        valor: valorSaldoArredondado.toFixed(2),
        data_emissao: hoje(),
        data_vencimento: dataVencimento || hoje(),
        status: "pendente",
        user_id: userId,
        tenant_id: tenantId,
      };
      return await createTitulo(ts);
    }
    return null;
  };

  const salvarTitulo = async (form, editando, onSuccess) => {
    if (!form.descricao.trim()) {
      alert("Descrição é obrigatória!");
      return;
    }
    if (!form.venda_id) {
      alert("É obrigatório selecionar uma venda para o título!");
      return;
    }

    const pagarParcial = form.pagarParcial && parseFloat(form.valor_parcial) > 0;
    const valorParcialNum = pagarParcial ? parseFloat(form.valor_parcial) : 0;
    const saldoValor = pagarParcial ? parseFloat(form.valor) - valorParcialNum : 0;

    const dadosTitulo = {
      venda_id: form.venda_id || editando?.venda_id,
      descricao: form.descricao,
      valor: pagarParcial ? valorParcialNum.toFixed(2) : form.valor,
      data_emissao: form.data_emissao,
      data_vencimento: form.data_vencimento,
      status: pagarParcial ? "pago" : form.status,
      user_id: userId,
      tenant_id: tenantId,
      data_pagamento: (form.status === "pago" || pagarParcial) ? (form.data_pagamento || hoje()) : null,
    };

    let titulosAtualizados = [...titulos];
    let tituloSalvo = null;

    if (editando) {
      const updated = await updateTitulo(editando.id, dadosTitulo);
      if (updated) {
        titulosAtualizados = titulosAtualizados.map((t) => (t.id === editando.id ? updated : t));
        tituloSalvo = updated;
      }
    } else {
      const created = await createTitulo(dadosTitulo);
      if (created) {
        titulosAtualizados = [...titulosAtualizados, created];
        tituloSalvo = created;
      }
    }

    if (pagarParcial && saldoValor > 0.01) {
      const tituloSaldo = {
        venda_id: form.venda_id || editando?.venda_id,
        descricao: `${form.descricao} (saldo)`,
        valor: saldoValor.toFixed(2),
        data_emissao: hoje(),
        data_vencimento: form.data_vencimento || hoje(),
        status: "pendente",
        user_id: userId,
        tenant_id: tenantId,
      };
      const saldoCreated = await createTitulo(tituloSaldo);
      if (saldoCreated) titulosAtualizados = [...titulosAtualizados, saldoCreated];
    } else if (!pagarParcial && form.status === "pago" && form.venda_id) {
      const vendaRel = vendas.find((v) => v.id === form.venda_id);
      if (vendaRel) {
        const saldoTitulo = await _criarSaldoTitulo(vendaRel, titulosAtualizados, form.data_vencimento);
        if (saldoTitulo) titulosAtualizados = [...titulosAtualizados, saldoTitulo];
      }
    }

    setTitulos(titulosAtualizados);
    onSuccess?.();

    const isPagamento = dadosTitulo.status === "pago";
    return isPagamento ? tituloSalvo : null;
  };

  const excluirTitulo = async (id) => {
    if (!confirm("Excluir título?")) return;
    await deleteTitulo(id);
    setTitulos((prev) => prev.filter((t) => t.id !== id));
  };

  const marcarComoPago = async (id, dataPagamento) => {
    const updated = await updateTitulo(id, {
      status: "pago",
      data_pagamento: dataPagamento || hoje(),
    });
    if (updated) {
      let nt = titulos.map((t) => (t.id === id ? updated : t));
      if (updated.venda_id) {
        const vendaRel = vendas.find((v) => v.id === updated.venda_id);
        if (vendaRel) {
          const saldoTitulo = await _criarSaldoTitulo(vendaRel, nt, updated.data_vencimento);
          if (saldoTitulo) nt = [...nt, saldoTitulo];
        }
      }
      setTitulos(nt);
    }
    return updated;
  };

  const removerTitulosDuplicados = async () => {
    const duplicados = [];
    const vistos = new Map();

    titulos.forEach((titulo) => {
      const chave = `${titulo.venda_id}|${titulo.descricao}|${parseFloat(titulo.valor).toFixed(2)}|${titulo.data_vencimento}`;
      if (vistos.has(chave)) {
        duplicados.push(titulo);
      } else {
        vistos.set(chave, titulo.id);
      }
    });

    if (duplicados.length > 0) {
      for (const duplicado of duplicados) {
        await deleteTitulo(duplicado.id);
      }
      const titulosAtualizados = titulos.filter((t) => !duplicados.some((d) => d.id === t.id));
      setTitulos(titulosAtualizados);
      return duplicados.length;
    }
    return 0;
  };

  return {
    vendas,
    setVendas,
    titulos,
    setTitulos,
    carregarVendas,
    carregarTitulos,
    salvarVenda,
    excluirVenda,
    salvarTitulo,
    excluirTitulo,
    marcarComoPago,
    removerTitulosDuplicados,
  };
}
