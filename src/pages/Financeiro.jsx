// v2.1 - Cleanup duplicates feature
import React, { useState } from "react";
import { Icons } from "../components/Icons";
import { DataGrid } from "../components/DataGrid";
import { TituloModal } from "../components/modals/TituloModal";
import { PagarTituloModal } from "../components/modals/PagarTituloModal";

const fmtDataISO = (d) => (d ? d.slice(0, 10).split("-").reverse().join("/") : "-");

export function FinanceiroPage({ titulos, vendas, fmtBRL, onSalvar, onExcluir, onMarcarPago, onRemoverDuplicados, getClienteNome }) {
  const [editando, setEditando] = useState(null);
  const [modalAberto, setModalAberto] = useState(false);
  const [filtroStatus, setFiltroStatus] = useState("nao_pago");
  const [pagando, setPagando] = useState(null);
  const [removendoDuplicados, setRemovendoDuplicados] = useState(false);
  const [duplicadosEncontrados, setDuplicadosEncontrados] = useState([]);
  const [mostrandoDuplicados, setMostrandoDuplicados] = useState(false);

  console.log("FinanceiroPage - onRemoverDuplicados:", typeof onRemoverDuplicados);

  if (typeof onRemoverDuplicados === "undefined") {
    console.warn("⚠️ AVISO: onRemoverDuplicados NÃO está sendo passado!");
  }

  const abrirModal = (titulo = null) => {
    setEditando(titulo);
    setModalAberto(true);
  };

  const fecharModal = () => {
    setEditando(null);
    setModalAberto(false);
  };

  const handleSalvar = (form) => {
    onSalvar(form, editando, fecharModal);
  };

  const handleRemoverDuplicados = async () => {
    setRemovendoDuplicados(true);
    try {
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

      if (duplicados.length === 0) {
        alert("Nenhum título duplicado encontrado!");
        setRemovendoDuplicados(false);
        return;
      }

      setDuplicadosEncontrados(duplicados);
      setMostrandoDuplicados(true);
    } catch (err) {
      alert("Erro ao verificar duplicados: " + err.message);
    } finally {
      setRemovendoDuplicados(false);
    }
  };

  const confirmarRemocaoDuplicados = async () => {
    if (!confirm(`Deseja realmente deletar ${duplicadosEncontrados.length} título(s) duplicado(s)?`)) return;

    setMostrandoDuplicados(false);
    setRemovendoDuplicados(true);
    try {
      const removidos = await onRemoverDuplicados();
      alert(`${removidos} título(s) duplicado(s) removido(s).`);
    } catch (err) {
      alert("Erro ao remover duplicados: " + err.message);
    } finally {
      setRemovendoDuplicados(false);
      setDuplicadosEncontrados([]);
    }
  };

  const isVencido = (t) => t.status === "pendente" && new Date(t.data_vencimento) < new Date();

  const pend = titulos.filter((t) => t.status === "pendente");
  const pagos = titulos.filter((t) => t.status === "pago" || t.status === "conciliado");
  const venc = pend.filter(isVencido);

  const qtdPago = titulos.filter((t) => t.status === "pago").length;
  const qtdConciliado = titulos.filter((t) => t.status === "conciliado").length;
  const qtdPendente = pend.filter((t) => !isVencido(t)).length;
  const qtdVencido = venc.length;

  const titulosFiltrados =
    filtroStatus === "todos"
      ? titulos
      : filtroStatus === "nao_pago"
      ? titulos.filter((t) => t.status !== "pago" && t.status !== "conciliado")
      : filtroStatus === "pago"
      ? titulos.filter((t) => t.status === "pago")
      : filtroStatus === "conciliado"
      ? titulos.filter((t) => t.status === "conciliado")
      : filtroStatus === "pendente"
      ? pend.filter((t) => !isVencido(t))
      : venc;

  const getClienteDoTitulo = (t) => {
    const venda = vendas.find((v) => v.id === t.venda_id);
    return venda && getClienteNome ? getClienteNome(venda.cliente_id) : "-";
  };

  const totalRecebido = pagos.reduce((s, t) => s + parseFloat(t.valor || 0), 0);
  const totalReceber = pend.reduce((s, t) => s + parseFloat(t.valor || 0), 0);
  const totalVencido = venc.reduce((s, t) => s + parseFloat(t.valor || 0), 0);

  const filtros = [
    { key: "nao_pago", label: "Não Pagos", count: qtdPendente + qtdVencido, activeClass: "bg-gray-800 text-white border-gray-800" },
    { key: "pendente", label: "Pendente", count: qtdPendente, activeClass: "bg-yellow-500 text-white border-yellow-500" },
    { key: "vencido", label: "Vencido", count: qtdVencido, activeClass: "bg-red-600 text-white border-red-600" },
    { key: "pago", label: "Pago", count: qtdPago, activeClass: "bg-green-600 text-white border-green-600" },
    { key: "conciliado", label: "Conciliado", count: qtdConciliado, activeClass: "bg-blue-600 text-white border-blue-600" },
    { key: "todos", label: "Todos", count: titulos.length, activeClass: "bg-gray-500 text-white border-gray-500" },
  ];

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-gray-700">Financeiro</h2>
        <div className="flex items-center gap-2">
          <button
            onClick={() => abrirModal()}
            className="inline-flex items-center gap-1 bg-gray-800 hover:bg-gray-700 text-white px-3 py-1.5 rounded text-xs font-medium"
          >
            <Icons.Plus />Novo Título
          </button>
          {onRemoverDuplicados && (
            <button
              onClick={handleRemoverDuplicados}
              disabled={removendoDuplicados}
              title="Remover títulos duplicados (mesmo cliente, data, valor e vencimento)"
              className="inline-flex items-center gap-1 bg-orange-600 hover:bg-orange-700 disabled:bg-orange-400 text-white px-3 py-1.5 rounded text-xs font-medium"
            >
              <Icons.Trash className="w-3 h-3" />Limpar Duplicados
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="bg-white border border-green-200 rounded p-3">
          <span className="text-xs font-medium text-green-700">Pagos</span>
          <p className="text-lg font-semibold text-green-700">R$ {fmtBRL(totalRecebido)}</p>
          <p className="text-[11px] text-green-600">{pagos.length} títulos</p>
        </div>
        <div className="bg-white border border-yellow-200 rounded p-3">
          <span className="text-xs font-medium text-yellow-700">Pendentes</span>
          <p className="text-lg font-semibold text-yellow-700">R$ {fmtBRL(totalReceber)}</p>
          <p className="text-[11px] text-yellow-600">{pend.length} títulos</p>
        </div>
        <div className="bg-white border border-red-200 rounded p-3">
          <span className="text-xs font-medium text-red-700">Vencidos</span>
          <p className="text-lg font-semibold text-red-700">R$ {fmtBRL(totalVencido)}</p>
          <p className="text-[11px] text-red-600">{venc.length} títulos</p>
        </div>
      </div>

      {/* Filtros de status */}
      <div className="flex flex-wrap gap-2">
        {filtros.map(({ key, label, count, activeClass }) => (
          <button
            key={key}
            onClick={() => setFiltroStatus(key)}
            className={`px-3 py-1.5 rounded text-xs font-medium border transition-colors ${
              filtroStatus === key
                ? activeClass
                : "bg-white text-gray-600 border-gray-200 hover:bg-gray-50"
            }`}
          >
            {label}
            <span className={`ml-1 text-[10px] px-1 rounded-full ${filtroStatus === key ? "bg-white/20" : "bg-gray-100"}`}>
              {count}
            </span>
          </button>
        ))}
      </div>

      <DataGrid
        columns={[
          {
            key: "cliente",
            label: "Cliente",
            render: (t) => <span className="font-medium">{getClienteDoTitulo(t)}</span>,
            filterValue: (t) => getClienteDoTitulo(t),
          },
          {
            key: "data_emissao",
            label: "Emissão",
            render: (t) => new Date(t.data_emissao).toLocaleDateString("pt-BR"),
            filterValue: (t) => new Date(t.data_emissao).toLocaleDateString("pt-BR"),
            sortValue: (t) => t.data_emissao,
          },
          {
            key: "data_vencimento",
            label: "Vencimento",
            render: (t) => new Date(t.data_vencimento).toLocaleDateString("pt-BR"),
            filterValue: (t) => new Date(t.data_vencimento).toLocaleDateString("pt-BR"),
            sortValue: (t) => t.data_vencimento,
          },
          {
            key: "data_pagamento",
            label: "Pagamento",
            render: (t) => fmtDataISO(t.data_pagamento),
            filterValue: (t) => fmtDataISO(t.data_pagamento),
            sortValue: (t) => t.data_pagamento || "",
          },
          {
            key: "valor",
            label: "Valor",
            render: (t) => <span className="font-medium">R$ {fmtBRL(t.valor)}</span>,
            sortValue: (t) => parseFloat(t.valor || 0),
          },
          {
            key: "status",
            label: "Status",
            render: (t) => {
              const vencido = isVencido(t);
              if (t.status === "conciliado")
                return <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[11px] bg-green-100 text-green-800"><Icons.CheckCircle className="w-3 h-3" />Conciliado</span>;
              if (t.status === "pago")
                return <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[11px] bg-green-50 text-green-700"><Icons.CheckCircle className="w-3 h-3" />Pago</span>;
              if (vencido)
                return <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[11px] bg-red-50 text-red-700"><Icons.XCircle className="w-3 h-3" />Vencido</span>;
              return <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[11px] bg-yellow-50 text-yellow-700"><Icons.Clock className="w-3 h-3" />Pendente</span>;
            },
            filterValue: (t) => {
              if (t.status === "conciliado") return "Conciliado";
              const vencido = isVencido(t);
              return t.status === "pago" ? "Pago" : vencido ? "Vencido" : "Pendente";
            },
          },
        ]}
        data={titulosFiltrados}
        actions={(t) => (
          <div className="flex items-center gap-1">
            {t.status === "pendente" && (
              <button
                onClick={() => setPagando(t)}
                className="text-green-600 hover:bg-green-50 px-1.5 py-0.5 rounded text-[11px] font-medium"
              >
                Pagar
              </button>
            )}
            <button
              onClick={() => abrirModal(t)}
              className="text-gray-500 hover:text-gray-700 hover:bg-gray-100 p-1 rounded"
            >
              <Icons.Edit />
            </button>
            <button
              onClick={() => onExcluir(t.id)}
              className="text-gray-400 hover:text-red-600 hover:bg-red-50 p-1 rounded"
            >
              <Icons.Trash />
            </button>
          </div>
        )}
        rowClassName={(t) =>
          isVencido(t) ? "bg-red-50/50" : ""
        }
        emptyMessage="Nenhum título encontrado para o filtro selecionado."
      />

      {pagando && (
        <PagarTituloModal
          titulo={pagando}
          fmtBRL={fmtBRL}
          onConfirmar={async (dataPagamento) => {
            await onMarcarPago(pagando.id, dataPagamento);
            setPagando(null);
          }}
          onFechar={() => setPagando(null)}
        />
      )}

      {modalAberto && (
        <TituloModal
          editando={editando}
          vendas={vendas}
          titulos={titulos}
          fmtBRL={fmtBRL}
          onSalvar={handleSalvar}
          onFechar={fecharModal}
        />
      )}

      {mostrandoDuplicados && duplicadosEncontrados.length > 0 && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-lg border border-gray-200 max-w-2xl w-full max-h-[80vh] overflow-hidden flex flex-col">
            <div className="bg-orange-50 border-b border-orange-200 p-4">
              <h3 className="text-sm font-semibold text-orange-800">
                ⚠️ Títulos Duplicados Encontrados: {duplicadosEncontrados.length}
              </h3>
              <p className="text-xs text-orange-700 mt-1">
                Os seguintes registros serão deletados (mantendo apenas 1 cópia):
              </p>
            </div>

            <div className="overflow-y-auto flex-1 p-4">
              <div className="space-y-3">
                {duplicadosEncontrados.map((titulo) => {
                  const venda = vendas.find((v) => v.id === titulo.venda_id);
                  const cliente = venda ? (getClienteNome?.(venda.cliente_id) || "-") : "-";
                  return (
                    <div key={titulo.id} className="bg-orange-50 border border-orange-200 rounded p-3">
                      <div className="grid grid-cols-2 gap-2 text-sm">
                        <div>
                          <span className="text-xs text-gray-500">Cliente:</span>
                          <p className="font-medium text-gray-800">{cliente}</p>
                        </div>
                        <div>
                          <span className="text-xs text-gray-500">Valor:</span>
                          <p className="font-medium text-gray-800">R$ {fmtBRL(titulo.valor)}</p>
                        </div>
                        <div>
                          <span className="text-xs text-gray-500">Descrição:</span>
                          <p className="text-gray-700 truncate">{titulo.descricao}</p>
                        </div>
                        <div>
                          <span className="text-xs text-gray-500">Vencimento:</span>
                          <p className="text-gray-700">{new Date(titulo.data_vencimento).toLocaleDateString("pt-BR")}</p>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="border-t border-gray-200 p-4 flex gap-2 justify-end bg-gray-50">
              <button
                onClick={() => {
                  setMostrandoDuplicados(false);
                  setDuplicadosEncontrados([]);
                }}
                className="px-4 py-2 border border-gray-200 rounded text-sm hover:bg-gray-100"
              >
                Cancelar
              </button>
              <button
                onClick={confirmarRemocaoDuplicados}
                disabled={removendoDuplicados}
                className="px-4 py-2 bg-red-600 hover:bg-red-700 disabled:bg-red-400 text-white rounded text-sm font-medium"
              >
                {removendoDuplicados ? "Removendo..." : "Confirmar Remoção"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
