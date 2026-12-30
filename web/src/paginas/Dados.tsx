import { Download, FileDown, Upload } from 'lucide-react';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { dataBr, reais } from '../../../shared/numeros.ts';
import { CAMPOS, casarColunas, lerLinhas, NOME_DADO, type TipoCel, type TipoDado } from '../../../shared/planilha.ts';
import type { Permissao } from '../../../shared/permissoes.ts';
import { Abas, avisar, avisarErro, Campo, Cartao, Faixa, hojeIso, Lista, Marcar, Pagina, Vazio } from '../componentes/base.tsx';
import { api, baixarArquivo, lerCsv, lerTexto, paraCsv, pegar } from '../lib/api.ts';
import { usePode } from '../lib/sessao.tsx';

const REGRAS: Record<TipoDado, { ver: Permissao; editar: Permissao; importa: string; exporta: string; volta: string }> = {
  clientes: { ver: 'clientes.ver', editar: 'clientes.editar', volta: '/clientes', importa: 'Quem já está cadastrado (mesmo CPF ou CNPJ, ou mesmo nome e telefone) fica como está.', exporta: 'Cadastro completo. O que cada cliente deve sai em Contas a receber.' },
  produtos: { ver: 'produtos.ver', editar: 'produtos.editar', volta: '/produtos', importa: 'Produto que já existe (mesmo código ou código de barras) é atualizado, sem mexer no estoque nem nas embalagens dele.', exporta: 'Preços, custo, estoque, embalagens e dados fiscais.' },
  pagar: { ver: 'financeiro.ver', editar: 'financeiro.editar', volta: '/contas-a-pagar', importa: 'Entra só o que falta pagar. Conta paga ou repetida é ignorada, e fornecedor novo é cadastrado.', exporta: 'Boletos e contas dos fornecedores, com vencimento e código do boleto.' },
  receber: { ver: 'financeiro.ver', editar: 'financeiro.editar', volta: '/contas-a-receber', importa: 'Entra só o que falta receber. Importe os clientes antes: a conta é ligada ao cadastro pelo CPF, CNPJ ou nome.', exporta: 'O que os clientes devem, parcela por parcela.' },
};
const FORMATO: Partial<Record<TipoCel, [number, number]>> = { dinheiro: [100, 2], custo: [10_000, 4], qtd: [1000, 3] };
const paraTexto = (tipo: TipoCel | undefined, v: unknown) => {
  if (v === null || v === undefined) return '';
  const f = FORMATO[tipo ?? 'texto'];
  if (f && typeof v === 'number') return (v / f[0]).toFixed(f[1]).replace('.', ',');
  return tipo === 'data' ? dataBr(String(v)) : String(v);
};
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export function Dados({ fixo }: { fixo?: TipoDado }) {
  const pode = usePode();
  const [ps, setPs] = useSearchParams();
  const tipos = (Object.keys(REGRAS) as TipoDado[]).filter((t) => pode(REGRAS[t].editar) || (pode('dados.exportar') && pode(REGRAS[t].ver)));
  const pedido = fixo ?? (ps.get('tipo') as TipoDado);
  const tipo = tipos.includes(pedido) ? pedido : tipos[0];
  if (!tipo) return <Pagina titulo="Importar e exportar"><Vazio>Seu usuário não tem acesso a nenhum destes dados.</Vazio></Pagina>;
  return (
    <Pagina voltar={fixo ? true : undefined} titulo="Importar e exportar" sub="Planilhas do Excel ou CSV. O arquivo exportado aqui pode ser importado de volta sem ajustes.">
      {!fixo && <Abas valor={tipo} aoMudar={(t) => setPs({ tipo: t }, { replace: true })} opcoes={tipos.map((t) => [t, NOME_DADO[t]] as const)} />}
      {pode('dados.exportar') && pode(REGRAS[tipo].ver) && <Exportar key={`e${tipo}`} tipo={tipo} />}
      {pode(REGRAS[tipo].editar) && <Importar key={`i${tipo}`} tipo={tipo} />}
    </Pagina>
  );
}

function Exportar({ tipo }: { tipo: TipoDado }) {
  const [tudo, setTudo] = useState(false);
  const [indo, setIndo] = useState(false);
  const contas = tipo === 'pagar' || tipo === 'receber';
  const baixar = async (formato: 'xlsx' | 'csv') => {
    setIndo(true);
    try {
      const l = await api<any[]>('POST', '/exportar', { tipo, tudo });
      if (!l.length) return avisarErro('Não há nada para exportar.');
      // Custo e limite nem chegam para quem não pode ver: a coluna não aparece vazia.
      const cols = CAMPOS[tipo].filter((c) => c.so !== 'importar' && l.some((x) => c.k in x));
      const nome = `${NOME_DADO[tipo].toLowerCase().replaceAll(' ', '-')}-${hojeIso()}.${formato}`;
      if (formato === 'xlsx') { const { paraXlsx } = await import('../../../shared/xlsx.ts'); baixarArquivo(nome, paraXlsx(NOME_DADO[tipo], cols, l.map((x) => cols.map((c) => x[c.k]))), XLSX); }
      else baixarArquivo(nome, paraCsv([cols.map((c) => c.nome), ...l.map((x) => cols.map((c) => paraTexto(c.tipo, x[c.k])))]));
      avisar(`${l.length} ${l.length === 1 ? 'linha exportada' : 'linhas exportadas'}.`);
    } catch (e) { avisarErro(e); } finally { setIndo(false); }
  };
  return (
    <Cartao titulo={`Exportar ${NOME_DADO[tipo].toLowerCase()}`}><div className="pilha">
      <p className="fraco">{REGRAS[tipo].exporta} Guarde o arquivo com cuidado: a exportação fica registrada na auditoria.</p>
      {contas && <Marcar valor={tudo} aoMudar={setTudo}>Incluir as que já foram pagas</Marcar>}
      <div className="linha"><button className="bt pri" disabled={indo} onClick={() => void baixar('xlsx')}><Download size={16} />{indo ? 'Aguarde…' : 'Baixar para o Excel'}</button><button className="bt" disabled={indo} onClick={() => void baixar('csv')}>Baixar em CSV</button></div>
    </div></Cartao>
  );
}

type Resultado = { novos: number; atualizados: number; pulados?: number; criados?: string[]; total?: number; erros: { linha: number; erro: string }[] };
function Importar({ tipo }: { tipo: TipoDado }) {
  const campos = CAMPOS[tipo];
  const nav = useNavigate();
  const [tab, setTab] = useState<string[][] | null>(null);
  const [mapa, setMapa] = useState<Record<string, number>>({});
  const [r, setR] = useState<Resultado | null>(null);
  const [indo, setIndo] = useState(false);
  const conta = tipo === 'pagar' || tipo === 'receber';
  const abrir = async (f?: File) => {
    if (!f) return;
    setTab(null); setR(null);
    try {
      if (/\.xls$/i.test(f.name)) return avisarErro('Este é o formato antigo do Excel. Abra a planilha e use “Salvar como”, em .xlsx ou CSV.');
      const t = /\.xlsx$/i.test(f.name) ? (await import('../../../shared/xlsx.ts')).lerXlsx(new Uint8Array(await f.arrayBuffer())) : lerCsv(await lerTexto(f));
      if (t.length < 2) return avisarErro('O arquivo está vazio.');
      setTab(t); setMapa(casarColunas(tipo, t[0]!));
    } catch (e) { avisarErro(e); }
  };
  const modelo = async () => { const { paraXlsx } = await import('../../../shared/xlsx.ts'); baixarArquivo(`modelo-${NOME_DADO[tipo].toLowerCase().replaceAll(' ', '-')}.xlsx`, paraXlsx(NOME_DADO[tipo], campos, []), XLSX); };
  const enviar = async (simular: boolean) => {
    const falta = campos.find((c) => c.obrigatorio && !(mapa[c.k]! >= 0));
    if (falta) return avisarErro(`Diga qual coluna tem: ${falta.nome}.`);
    setIndo(true);
    try {
      const x = await api<Resultado>('POST', conta ? '/titulos/importar' : `/${tipo}/importar`, { ...(conta ? { tipo } : {}), simular, linhas: lerLinhas(tipo, tab!, mapa) });
      if (simular) return setR(x);
      avisar(`${x.novos} ${x.novos === 1 ? 'novo registro' : 'novos registros'}, ${x.atualizados} já existiam.`);
      const rep = tipo === 'produtos' ? await pegar<any[]>('/produtos/repetidos') : [];
      nav(rep.length ? '/produtos/repetidos' : REGRAS[tipo].volta);
    } catch (e) { avisarErro(e); } finally { setIndo(false); }
  };
  return (
    <>
      <Cartao titulo={`Importar ${NOME_DADO[tipo].toLowerCase()}`}><div className="pilha"><p className="fraco">Serve para trazer os dados do MaxData ou de outro sistema. {REGRAS[tipo].importa}</p>
        <div className="linha"><input type="file" accept=".xlsx,.csv,.txt,.xls" className="ent" style={{ maxWidth: 420 }} aria-label="Arquivo para importar" onChange={(e) => void abrir(e.target.files?.[0])} /><button className="bt" onClick={() => void modelo()}><FileDown size={16} />Baixar modelo</button></div></div></Cartao>
      {tab && <><Cartao titulo={`Confira as colunas (${tab.length - 1} ${tab.length === 2 ? 'linha' : 'linhas'})`}><div className="form">{campos.map((c) => <Campo key={c.k} rotulo={<>{c.nome}{c.obrigatorio && ' (obrigatório)'}</>} classe="c4" dica={mapa[c.k]! >= 0 && <>Exemplo: {tab.slice(1).find((l) => l[mapa[c.k]!]?.trim())?.[mapa[c.k]!] ?? 'vazio'}</>}><Lista vazio="Não importar" valor={mapa[c.k]! >= 0 ? mapa[c.k]! : ''} aoMudar={(v) => { setMapa({ ...mapa, [c.k]: v === '' ? -1 : Number(v) }); setR(null); }} opcoes={tab[0]!.map((h, i) => [i, h || `Coluna ${i + 1}`])} /></Campo>)}</div></Cartao>
        <Cartao titulo="Teste e importe"><div className="pilha"><p className="fraco">O teste mostra o resultado sem gravar nada.</p>
          {r && <><Faixa tipo={r.erros.length ? 'alerta' : 'bom'}>{r.novos} {r.novos === 1 ? 'novo' : 'novos'}{r.total !== undefined && r.novos > 0 && ` (${reais(r.total)})`}, {r.atualizados} já no sistema{r.pulados ? `, ${r.pulados} já pagas ou canceladas` : ''}, {r.erros.length} com erro.{!!r.criados?.length && ` Fornecedores que serão cadastrados: ${r.criados.slice(0, 8).join(', ')}${r.criados.length > 8 ? ` e mais ${r.criados.length - 8}` : ''}.`}</Faixa>
            {r.erros.length > 0 && <div className="rolagem" style={{ maxHeight: 240 }}><table><tbody>{r.erros.slice(0, 200).map((e) => <tr key={e.linha + e.erro}><td>Linha {e.linha}</td><td>{e.erro}</td></tr>)}</tbody></table></div>}</>}
          <div className="linha"><button className="bt" disabled={indo} onClick={() => void enviar(true)}>Testar</button><button className="bt pri" disabled={indo || !r || r.novos + (tipo === 'produtos' ? r.atualizados : 0) === 0} onClick={() => void enviar(false)}><Upload size={16} />{indo ? 'Aguarde…' : r?.erros.length ? 'Importar as linhas sem erro' : 'Importar'}</button></div></div></Cartao></>}
    </>
  );
}
