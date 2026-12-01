// Repositório IndexedDB (navegador). Uma transação readwrite por caso de uso: mudança de negócio + idempotência +
// evento pendente entram juntos. Regra: dentro de fn só se aguarda operações do próprio tx (nada de fetch/timer),
// senão o IndexedDB fecha a transação no meio.
import { STORES, NOMES_STORES } from './stores.js';

const NOME_DB = 'prime-mock';
const VERSAO = 20; // 2: store credenciais; 3: execucoes, mensagens e limites (motor de automações v2); 4: agendamento v3; 5: painel v2; 6: Agenda e Escala; 7: alterações depois do envio; 8: autorização de CEP; 9: rascunhos; 10: alertas e prazos de Clientes; 11: perfil da cliente e detalhe do imóvel; 12: módulo Pacotes; 13: financeiro da cliente; 14: contratos e reclamações; 15: links de aceite; 16: anexos; 17: Configurações da Prime e histórico; 18: pedidos de dados (LGPD); 19: recebimentos parciais; 20: adicionais de alimentação

function req(r) {
  return new Promise((ok, erro) => { r.onsuccess = () => ok(r.result); r.onerror = () => erro(r.error); });
}

export function abrirBanco(nome = NOME_DB) {
  return new Promise((ok, erro) => {
    const r = indexedDB.open(nome, VERSAO);
    r.onupgradeneeded = () => {
      const db = r.result;
      for (const n of NOMES_STORES) {
        if (db.objectStoreNames.contains(n)) continue;
        const st = db.createObjectStore(n, { keyPath: STORES[n].chave });
        for (const i of STORES[n].indices) st.createIndex(i, i, { unique: false });
      }
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => erro(r.error);
    r.onblocked = () => erro(new Error('Banco local bloqueado por outra aba'));
  });
}

export async function criarRepoIndexedDB(nome = NOME_DB) {
  const db = await abrirBanco(nome);

  function executar(stores, modo, fn) {
    return new Promise((ok, erro) => {
      let t;
      try { t = db.transaction(stores || NOMES_STORES, modo); } catch (e) { erro(e); return; }
      let resultado;
      let falha;
      t.oncomplete = () => (falha ? erro(falha) : ok(resultado));
      t.onabort = () => erro(falha || t.error || new Error('Transação abortada'));
      t.onerror = () => {}; // tratado no onabort
      const tx = {
        get: (s, id) => req(t.objectStore(s).get(id)),
        put: (s, obj) => req(t.objectStore(s).put(obj)).then(() => obj),
        del: (s, id) => req(t.objectStore(s).delete(id)),
        limpar: (s) => req(t.objectStore(s).clear()),
        todos: (s) => req(t.objectStore(s).getAll()),
        por: (s, indice, valor) => req(t.objectStore(s).index(indice).getAll(valor)),
      };
      Promise.resolve()
        .then(() => fn(tx))
        .then((r) => { resultado = r; })
        .catch((e) => { falha = e; try { t.abort(); } catch { /* já finalizada */ } });
    });
  }

  return {
    tipo: 'indexeddb',
    transacao: (stores, fn) => executar(stores, 'readwrite', fn),
    leitura: (stores, fn) => executar(stores, 'readonly', fn),
    fechar: () => db.close(),
  };
}
