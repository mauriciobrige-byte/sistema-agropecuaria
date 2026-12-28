import { dvEan } from '../shared/documentos.ts';
import { somaDias, totalItem } from '../shared/numeros.ts';
import { type Embalagem, type Forma, precoVenda } from '../shared/regras.ts';
import { cifrar, montarUsuario, proximoCodigo, SQL_USUARIO } from './autenticacao.ts';
import { contar, gerar } from './servicos/conferencia.ts';
import { type Banco, type Linha, normaliza } from './banco.ts';
import { gravarConfig, lerConfig } from './config.ts';
import { agora, Contexto, hoje } from './nucleo.ts';
import * as caixa from './servicos/caixa.ts';
import { definirMeta } from './servicos/metas.ts';
import { salvarProduto } from './servicos/compras.ts';
import { entrar, estoqueBaixo, sinalizar } from './servicos/estoque.ts';
import { cancelar, enviarAoCaixa, finalizar } from './servicos/vendas.ts';
import { escrever } from './servicos/chat.ts';
import { conferir, fechar } from './servicos/fechamento.ts';

/** Sorteio com semente fixa: a demonstração sai sempre igual. */
function sorteador(s: number) {
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function cpf(n: number) {
  let c = String(n).padStart(9, '0');
  for (const k of [9, 10]) {
    let s = 0;
    for (let i = 0; i < k; i++) s += Number(c[i]) * (k + 1 - i);
    c += ((s * 10) % 11) % 10;
  }
  return c;
}

// nome, categoria, unidade, preço, custo, estoque, extras
const PRODUTOS: [string, string, string, number, number, number, Linha?][] = [
  ['Ração Bovinos Engorda 18% 40kg', 'Rações', 'SC', 9890, 7800, 85, { estoque_min: 30000, preco_atacado: 9490, qtd_atacado: 10000, favorito: 1, local: 'Depósito A', ncm: '23099010' }],
  ['Ração Poedeiras 40kg', 'Rações', 'SC', 9490, 7450, 42, { estoque_min: 20000, local: 'Depósito A', ncm: '23099010', ciclo_dias: 30, ciclo_texto: 'A ração das poedeiras deve estar acabando' }],
  ['Ração Cães Adultos Carne', 'Rações', 'KG', 890, 472, 700, { estoque_min: 250000, fracionado: 1, codigo_balanca: '101', favorito: 1, local: 'Depósito B', ncm: '23091000', ciclo_dias: 35, ciclo_texto: 'A ração do cachorro deve estar acabando', embalagens: [['Saco 10 kg', 'SC', 10000, 7490], ['Saco 25 kg', 'SC', 25000, 15990]] }],
  ['Milho em Grão', 'Rações', 'KG', 220, 118, 3000, { estoque_min: 1000000, fracionado: 1, codigo_balanca: '102', favorito: 1, local: 'Depósito A', ncm: '10059010', embalagens: [['Saco 10 kg', 'SC', 10000, null], ['Saco 25 kg', 'SC', 25000, 4290], ['Saco 50 kg', 'SC', 50000, 7490]] }],
  ['Sal Mineral 80 25kg', 'Rações', 'SC', 11990, 9100, 36, { estoque_min: 15000, favorito: 1, local: 'Depósito A', ncm: '23099020', ciclo_dias: 45, ciclo_texto: 'O sal mineral do gado deve estar acabando' }],
  ['Farelo de Soja 46% 50kg', 'Rações', 'SC', 14900, 12300, 8, { estoque_min: 15000, local: 'Depósito A', ncm: '23040010' }],
  ['Vermífugo Ivermectina 1% 500ml', 'Medicamentos veterinários', 'FR', 7990, 4900, 24, { estoque_min: 8000, controla_lote: 1, principio_ativo: 'Ivermectina', registro_mapa: 'MAPA 0000/01', carencia: 'Carne: 35 dias. Não usar em vacas leiteiras.', local: 'Vitrine 1', favorito: 1, ncm: '30049069', lote: 'IV2309', val: 240, ciclo_dias: 90, ciclo_texto: 'Está na hora de repetir o vermífugo do rebanho' }],
  ['Vacina Clostridial 50 doses', 'Medicamentos veterinários', 'FR', 6490, 4300, 18, { estoque_min: 10000, controla_lote: 1, registro_mapa: 'MAPA 0000/02', carencia: 'Carne: 21 dias', local: 'Geladeira', ncm: '30024200', lote: 'CL0881', val: 38, ciclo_dias: 180, ciclo_texto: 'Reforço da vacina clostridial' }],
  ['Oxitetraciclina LA 50ml', 'Medicamentos veterinários', 'FR', 3890, 2350, 30, { estoque_min: 10000, controla_lote: 1, exige_receita: 'veterinaria', principio_ativo: 'Oxitetraciclina', registro_mapa: 'MAPA 0000/03', carencia: 'Carne: 28 dias. Leite: 7 dias', local: 'Vitrine 1', ncm: '30042099', lote: 'OX5521', val: 400 }],
  ['Cetamina 10% 50ml', 'Medicamentos veterinários', 'FR', 11900, 7600, 6, { estoque_min: 2000, controla_lote: 1, exige_receita: 'controle_especial', principio_ativo: 'Cetamina', registro_mapa: 'MAPA 0000/04', local: 'Armário com chave', ncm: '30049099', lote: 'CT1102', val: 300 }],
  ['Spray Repelente Mata-bicheira 500ml', 'Medicamentos veterinários', 'FR', 2790, 1650, 40, { estoque_min: 12000, controla_lote: 1, local: 'Vitrine 1', ncm: '38089419', lote: 'SP77', val: 500, favorito: 1 }],
  ['Antipulgas Cães 10 a 20kg', 'Pet', 'UN', 5990, 3700, 15, { estoque_min: 6000, controla_lote: 1, local: 'Vitrine 2', ncm: '30049069', lote: 'AP31', val: 210, ciclo_dias: 30, ciclo_texto: 'Hora de repetir o antipulgas' }],
  ['Herbicida Glifosato 480 20L', 'Defensivos', 'BD', 48900, 39500, 14, { estoque_min: 5000, controla_lote: 1, exige_receita: 'agronomica', principio_ativo: 'Glifosato', registro_mapa: 'MAPA 0000/05', classe: 'Classe 5', local: 'Depósito de defensivos', ncm: '38089324', lote: 'GL2207', val: 600 }],
  ['Inseticida Cipermetrina 1L', 'Defensivos', 'L', 8990, 6400, 9, { estoque_min: 4000, controla_lote: 1, exige_receita: 'agronomica', principio_ativo: 'Cipermetrina', registro_mapa: 'MAPA 0000/06', classe: 'Classe 4', local: 'Depósito de defensivos', ncm: '38089199', lote: 'CP09', val: 25 }],
  ['Semente Braquiária Marandu 20kg', 'Sementes', 'SC', 38900, 29800, 22, { estoque_min: 10000, controla_lote: 1, local: 'Depósito B', ncm: '12092900', lote: 'BR26-1', val: 330 }],
  ['Semente Milho Híbrido 60 mil sementes', 'Sementes', 'SC', 64900, 52000, 11, { estoque_min: 5000, controla_lote: 1, local: 'Depósito B', ncm: '10051000', lote: 'MH14', val: 280 }],
  ['Sementes de Hortaliças Sortidas', 'Sementes', 'UN', 450, 190, 180, { estoque_min: 50000, local: 'Expositor', ncm: '12099100', embalagens: [['Caixa com 50', 'CX', 50000, 19900]] }],
  ['Adubo NPK 10-10-10 50kg', 'Adubos e fertilizantes', 'SC', 21900, 17800, 33, { estoque_min: 15000, local: 'Depósito C', ncm: '31052000', preco_atacado: 20900, qtd_atacado: 10000 }],
  ['Ureia Agrícola 50kg', 'Adubos e fertilizantes', 'SC', 23900, 19900, 12, { estoque_min: 15000, local: 'Depósito C', ncm: '31021010' }],
  ['Arame Farpado 500m', 'Ferragens e cercas', 'RL', 42900, 32500, 16, { estoque_min: 6000, local: 'Pátio', ncm: '73130000' }],
  ['Arame Liso 1000m', 'Ferragens e cercas', 'RL', 69900, 54800, 9, { estoque_min: 4000, local: 'Pátio', ncm: '72172090' }],
  ['Grampo para Cerca 1x9 1kg', 'Ferragens e cercas', 'KG', 1890, 1150, 45, { estoque_min: 15000, fracionado: 1, codigo_balanca: '103', local: 'Prateleira 4', ncm: '73170090' }],
  ['Mangueira Irrigação 1/2" ', 'Irrigação', 'M', 490, 260, 320, { estoque_min: 100000, fracionado: 1, local: 'Prateleira 6', ncm: '39173229' }],
  ['Enxada Larga com Cabo', 'Ferramentas', 'UN', 6490, 3900, 17, { estoque_min: 6000, local: 'Prateleira 3', ncm: '82013000' }],
  ['Facão 18 polegadas', 'Ferramentas', 'UN', 4990, 2900, 21, { estoque_min: 6000, local: 'Prateleira 3', ncm: '82119290' }],
  ['Pulverizador Costal 20L', 'Ferramentas', 'UN', 28900, 19800, 7, { estoque_min: 3000, local: 'Prateleira 5', ncm: '84244100' }],
  ['Botina de Couro', 'Selaria', 'PAR', 12990, 7600, 25, { estoque_min: 10000, local: 'Prateleira 1', ncm: '64039190' }],
  ['Chapéu de Palha', 'Selaria', 'UN', 3990, 1800, 32, { estoque_min: 10000, local: 'Prateleira 1', ncm: '65040090' }],
  ['Cabresto de Corda', 'Selaria', 'UN', 3490, 1700, 19, { estoque_min: 6000, local: 'Prateleira 2', ncm: '42010090' }],
  ['Quirera de Milho 10kg', 'Rações', 'SC', 2990, 1900, 14, { estoque_min: 5000, local: 'Depósito A', ncm: '11031300' }],
  ['Quirera de Milho 25kg', 'Rações', 'SC', 6490, 4500, 22, { estoque_min: 8000, local: 'Depósito A', ncm: '11031300' }],
  ['Quirera de Milho (granel)', 'Rações', 'KG', 320, 180, 60, { fracionado: 1, local: 'Depósito A', ncm: '11031300' }],
  ['Coleira Média', 'Pet', 'UN', 2490, 1100, 26, { estoque_min: 8000, local: 'Vitrine 2', ncm: '42010090' }],
];
const CLIENTES: [string, string, string, string, number, string?][] = [
  ['Antônio Pereira da Silva', 'Fazenda Boa Vista', 'Gado de corte', '99', 800000, 'Marcos (capataz), Jonas'], ['Maria Aparecida Souza', 'Sítio Recanto', 'Aves e hortaliças', '98', 150000],
  ['José Carlos Oliveira', 'Fazenda Santa Rita', 'Gado de leite', '97', 500000, 'Luís (filho)'], ['Francisca Lima', '', 'Pet', '96', 0], ['Pedro Henrique Costa', 'Chácara Primavera', 'Horticultura', '95', 200000],
  ['Raimundo Nonato Alves', 'Sítio Bom Jesus', 'Suínos e aves', '94', 100000], ['Luciana Ferreira', 'Haras Estrela', 'Equinos', '93', 300000], ['Sebastião Rocha', 'Fazenda Três Irmãos', 'Soja e milho', '92', 1500000, 'Edson (gerente)'],
];

/** Vendas antigas, só para os comparativos terem o que mostrar: não passam por caixa nem estoque. */
function historico(bd: Banco, r: () => number, vendedores: number[], livres: Linha[]) {
  // O movimento da loja sobe no plantio e cai no meio do ano.
  const epoca = [1, 0.95, 1.05, 0.9, 0.85, 0.75, 0.7, 0.85, 1.15, 1.3, 1.25, 1.1];
  const comissao = new Map(bd.todos('SELECT id, comissao FROM usuarios').map((x) => [x.id, x.comissao]));
  const custos = new Map(bd.todos('SELECT id, nome, custo4 FROM produtos').map((x) => [x.id, x]));
  const inicio = `${Number(hoje().slice(0, 4)) - 2}-01-01`;
  for (let dia = somaDias(hoje(), -46); dia >= inicio; dia = somaDias(dia, -1)) {
    if (new Date(`${dia}T12:00:00Z`).getUTCDay() === 0) continue;
    const anos = Number(hoje().slice(0, 4)) - Number(dia.slice(0, 4));
    const n = Math.round((3 + r() * 5) * epoca[Number(dia.slice(5, 7)) - 1]! * 0.9 ** anos);
    for (let k = 0; k < n; k++) {
      const vendedor = vendedores[Math.floor(r() * vendedores.length)]!;
      const itens = Array.from({ length: 1 + Math.floor(r() * 3) }, () => livres[Math.floor(r() * livres.length)]!).filter((p) => !p.fracionado);
      if (!itens.length) continue;
      const preco = (p: Linha) => Math.round(p.preco * 0.95 ** anos);
      const total = itens.reduce((s, p) => s + preco(p), 0);
      const custo4 = (p: Linha) => Math.round(custos.get(p.id)!.custo4 * 0.95 ** anos);
      const quando = `${dia} ${String(8 + (k % 10)).padStart(2, '0')}:${String(Math.floor(r() * 60)).padStart(2, '0')}:00`;
      const id = bd.inserir('vendas', { status: 'concluida', vendedor_id: vendedor, usuario_id: vendedor, subtotal: total, total, custo: Math.round(itens.reduce((s, p) => s + custo4(p), 0) / 100), comissao_pct: comissao.get(vendedor), criado_em: quando, concluida_em: quando });
      for (const p of itens) bd.inserir('venda_itens', { venda_id: id, produto_id: p.id, nome: custos.get(p.id)!.nome, unidade: p.unidade, quantidade: 1000, preco_tabela: preco(p), preco: preco(p), bruto: preco(p), total: preco(p), custo4: custo4(p) });
      bd.inserir('venda_pagamentos', { venda_id: id, forma: (['pix', 'dinheiro', 'debito', 'credito'] as const)[Math.floor(r() * 4)]!, valor: total });
    }
  }
}

export function popularDemo(bd: Banco, usuario_id: number) {
  const r = sorteador(7);
  const u = montarUsuario(bd.um(`${SQL_USUARIO} WHERE u.id = ?`, usuario_id)!);
  const c = new Contexto(bd, u);
  const cat = (n: string) => bd.valor('SELECT id FROM categorias WHERE nome = ?', n);
  const pf = bd.valor('SELECT MIN(id) FROM perfis_fiscais');
  const ids = new Map<string, number>();
  PRODUTOS.forEach(([nome, categoria, unidade, preco, custo, est, x = {}], k) => {
    const { embalagens = [], lote, val, ...extra } = x;
    const corpo = `789000${String(k + 1).padStart(6, '0')}`;
    const id = salvarProduto(c, { nome: nome.trim(), categoria_id: cat(categoria), unidade, preco, perfil_fiscal_id: pf, ean: corpo + dvEan(corpo), ...extra,
      embalagens: embalagens.map(([nome, unidade, fator, preco]: [string, string, number, number | null], n: number) => { const e = `7891${String(k + 1).padStart(6, '0')}${String(n).padStart(2, '0')}`; return { nome, unidade, fator, preco, ean: e + dvEan(e) }; }) });
    ids.set(nome, id);
    if (est) entrar(c, id, 'implantacao', { quantidade: est * 1000, custo4: custo * 100, lote, validade: val ? somaDias(hoje(), val) : null }, { obs: 'Estoque inicial' });
  });
  entrar(c, ids.get('Vermífugo Ivermectina 1% 500ml')!, 'implantacao', { quantidade: 3000, custo4: 490000, lote: 'IV2201', validade: somaDias(hoje(), -12) });
  const clientes = CLIENTES.map(([nome, propriedade, atividade, f, limite, autorizados], k) => bd.inserir('clientes', {
    nome, propriedade: propriedade || null, atividade, telefone: `(00) 90000-00${f}`, doc: cpf(100200300 + k * 7919), limite, prazo_dias: 30, autorizados, municipio: 'Cidade Exemplo', uf: 'MT', logradouro: 'Estrada Rural', numero: String(10 + k), bairro: 'Zona Rural', cep: '78000000',
    busca: normaliza(nome, propriedade, `90000-00${f}`), criado_em: agora(),
  }));
  for (const [nome, prazo] of [['Nutri Campo Distribuidora', 5], ['AgroVet Atacado', 8], ['Ferragens do Interior', 12]] as const) {
    const f = bd.inserir('fornecedores', { nome, busca: normaliza(nome), telefone: '(00) 3000-0000', prazo_entrega: prazo, criado_em: agora() });
    const cats = nome.startsWith('Nutri') ? ['Rações', 'Sementes', 'Adubos e fertilizantes'] : nome.startsWith('AgroVet') ? ['Medicamentos veterinários', 'Pet', 'Defensivos'] : ['Ferramentas', 'Ferragens e cercas', 'Selaria', 'Irrigação'];
    bd.exec(`INSERT INTO fornecedor_produtos (fornecedor_id, codigo, produto_id, ultimo_custo4, ultima_compra) SELECT ?, 'F' || p.codigo, p.id, p.ultimo_custo4, ? FROM produtos p JOIN categorias k ON k.id = p.categoria_id WHERE k.nome IN (${cats.map(() => '?').join(',')})`, f, hoje(), ...cats);
  }

  /* Vendas dos últimos 45 dias */
  if (!bd.valor(`SELECT COUNT(*) FROM usuarios WHERE login='ana.demo'`)) {
    for (const [nome, login, perfil, comissao, pin] of [['Ana (exemplo)', 'ana.demo', 'Caixa', 100, '1111'], ['Bruno (exemplo)', 'bruno.demo', 'Vendedor', 200, '2222'], ['Carla (exemplo)', 'carla.demo', 'Estoquista', 0, null]] as const) {
      bd.inserir('usuarios', { nome, codigo: proximoCodigo(bd), login, senha: cifrar(crypto.randomUUID()), pin: pin && cifrar(pin), perfil_id: bd.valor('SELECT id FROM perfis WHERE nome = ?', perfil), comissao, ativo: 1, criado_em: agora() });
    }
  }
  const vendedores = bd.todos(`SELECT id FROM usuarios WHERE login <> 'carla.demo'`).map((x) => x.id as number);
  const livres = bd.todos(`SELECT id, preco, fracionado, unidade FROM produtos WHERE exige_receita = 'nao' AND preco < 45000`);
  for (const [login, meta] of [['ana.demo', 1200000], ['bruno.demo', 900000]] as const) definirMeta(c, bd.valor('SELECT id FROM usuarios WHERE login = ?', login), meta);
  const sacos = bd.todos('SELECT id, produto_id FROM produto_embalagens');
  bd.semTrilha(() => {
  historico(bd, r, vendedores, livres);
  for (let d = 45; d >= 1; d--) {
    const dia = somaDias(hoje(), -d);
    const semana = new Date(`${dia}T12:00:00Z`).getUTCDay();
    if (semana === 0) continue;
    const cx = caixa.abrir(c, 20000);
    const n = Math.round(3 + r() * 5 + (semana === 6 ? 3 : 0));
    for (let k = 0; k < n; k++) {
      const itens = Array.from({ length: 1 + Math.floor(r() * 3) }, () => livres[Math.floor(r() * livres.length)]!)
        .filter((p, i, a) => a.findIndex((x) => x.id === p.id) === i)
        .map((p) => {
          const emb = sacos.filter((e) => e.produto_id === p.id);
          if (emb.length && r() < 0.7) return { produto_id: p.id, embalagem_id: emb[Math.floor(r() * emb.length)]!.id as number, quantidade: 1000 };
          return { produto_id: p.id, quantidade: p.unidade === 'M' ? 5000 + Math.floor(r() * 20) * 1000 : p.fracionado ? 500 + Math.floor(r() * 12) * 250 : 1000 };
        });
      const cliente = r() < 0.55 ? clientes[Math.floor(r() * clientes.length)]! : null;
      let total = 0;
      try {
        bd.transacao(() => {
          total = itens.reduce((s, i) => s + totalItem(precoVenda(livres.find((x) => x.id === i.produto_id) as any, i.embalagem_id ? bd.um('SELECT * FROM produto_embalagens WHERE id = ?', i.embalagem_id) as unknown as Embalagem : null, i.quantidade).preco, i.quantidade), 0);
          const aPrazo = cliente && bd.valor('SELECT limite FROM clientes WHERE id = ?', cliente) > 200000 && r() < 0.35;
          const forma: Forma = aPrazo ? (r() < 0.6 ? 'boleto' : 'carteira') : (['pix', 'dinheiro', 'debito', 'credito', 'pix'] as const)[Math.floor(r() * 5)]!;
          const v = finalizar(c, { itens, cliente_id: cliente, vendedor_id: vendedores[Math.floor(r() * vendedores.length)], pagamentos: [{ forma, valor: total }] });
          const quando = `${dia} ${String(8 + Math.floor((k / n) * 9)).padStart(2, '0')}:${String(Math.floor(r() * 60)).padStart(2, '0')}:00`;
          bd.exec('UPDATE vendas SET criado_em = ?, concluida_em = ? WHERE id = ?', quando, quando, v);
          bd.exec(`UPDATE movimentos SET quando = ? WHERE ref_tipo = 'venda' AND ref_id = ?`, quando, v);
          bd.exec(`UPDATE caixa_movimentos SET quando = ? WHERE ref_tipo = 'venda' AND ref_id = ?`, quando, v);
          bd.exec('UPDATE titulos SET emissao = ?, vencimento = ? WHERE venda_id = ?', dia, somaDias(dia, 30), v);
          bd.exec('UPDATE lembretes SET data = date(data, ?) WHERE venda_id = ?', `-${d} days`, v);
        });
      } catch {
        // Sem saldo ou acima do limite: na demonstração, só pula essa venda.
      }
    }
    const e = caixa.resumo(c, cx).esperado as Record<string, number>;
    fechar(c, { ...e, dinheiro: (e.dinheiro ?? 0) + (d % 9 === 0 ? -500 : 0) }, '');
    bd.exec('UPDATE caixas SET aberto_em = ?, fechado_em = ? WHERE id = ?', `${dia} 07:30:00`, `${dia} 18:05:00`, cx);
  }
  });
  const fin = (n: string) => bd.valor('SELECT id FROM categorias_fin WHERE nome = ?', n);
  for (const [desc, categoria, valor, dia, fixo] of [['Aluguel da loja', 'Aluguel', 280000, 5, 1], ['Conta de luz', 'Energia, água e internet', 64000, 2, 0], ['Internet', 'Energia, água e internet', 12990, 9, 1], ['Contador', 'Contabilidade', 60000, 12, 1], ['Boleto Nutri Campo', 'Compra de mercadorias', 685000, -1, 0]] as const) {
    bd.inserir('titulos', { tipo: 'pagar', descricao: desc, categoria_id: fin(categoria), valor, vencimento: somaDias(hoje(), dia), emissao: hoje(), recorrente: fixo, criado_em: agora() });
  }
  /* Boletos de teste e uma lista de pedidos começada */
  bd.exec(`UPDATE boletos SET criado_em = (SELECT emissao || ' 12:00:00' FROM titulos t WHERE t.id = titulo_id), vencimento = (SELECT t.vencimento FROM titulos t WHERE t.id = titulo_id)`);
  const baixos = (estoqueBaixo(c) as Linha[]).filter((x) => x.sugerido > 0).slice(0, 3);
  const carla = new Contexto(bd, montarUsuario(bd.um(`${SQL_USUARIO} WHERE u.login = 'carla.demo'`)!));
  baixos.forEach((x, i) => sinalizar(carla, { produto_id: x.id, quantidade: x.sugerido, urgente: i === 0 }));
  /* Uma lista de conferência já contada em parte, com diferenças para analisar. A Ana ganha só a permissão de contar, além das do perfil dela. */
  bd.exec(`UPDATE usuarios SET ajustes = ? WHERE login = 'ana.demo'`, JSON.stringify({ mais: ['estoque.inventario'], menos: [] }));
  const ana = new Contexto(bd, montarUsuario(bd.um(`${SQL_USUARIO} WHERE u.login = 'ana.demo'`)!));
  gerar(carla, 10);
  bd.todos(`SELECT x.id, p.estoque FROM conferencias x JOIN produtos p ON p.id = x.produto_id WHERE p.estoque >= 5000 AND p.fracionado = 0 ORDER BY x.id LIMIT 4`)
    .forEach((x, i) => { contar(carla, x.id, x.estoque - [0, 3000, 1000, 0][i]!); if (i === 1) contar(ana, x.id, x.estoque - 3000); });
  /* O dia de hoje: a Ana está no caixa, já conferiu a gaveta uma vez, e o Bruno mandou vendas que ela ainda não aceitou. */
  const bruno = new Contexto(bd, montarUsuario(bd.um(`${SQL_USUARIO} WHERE u.login = 'bruno.demo'`)!));
  const facil = bd.todos(`SELECT id, preco FROM produtos WHERE exige_receita = 'nao' AND fracionado = 0 AND controla_lote = 0 AND estoque >= 8000 AND preco BETWEEN 2000 AND 15000 ORDER BY id LIMIT 6`);
  const um = (k: number, n = 1) => ({ itens: [{ produto_id: facil[k % facil.length]!.id as number, quantidade: n * 1000 }], total: facil[k % facil.length]!.preco * n });
  caixa.abrir(ana, 20000);
  const deHoje = (k: number, forma: Forma, x: object = {}) => { const { total, ...d } = um(k, 1 + (k % 2)); return finalizar(ana, { ...d, vendedor_id: k % 2 ? bruno.usuario.id : ana.usuario.id, pagamentos: [{ forma, valor: total }], ...x }); };
  deHoje(0, 'dinheiro'); deHoje(1, 'pix'); deHoje(2, 'boleto', { cliente_id: clientes[7] }); deHoje(3, 'debito');
  cancelar(ana, deHoje(4, 'dinheiro'), 'Lançada em duplicidade');
  conferir(ana, { dinheiro: caixa.resumo(ana, caixa.caixaAberto(ana)!.id).esperado.dinheiro! }, 'Conferência do meio-dia');
  const espera = [0, 5].map((k) => { const { total, ...d } = um(k, 2); return enviarAoCaixa(bruno, { ...d, cliente_id: k ? clientes[2] : null, pagamentos: [{ forma: k ? 'boleto' : 'pix', valor: total }] }); });
  escrever(bruno, { texto: 'O cliente quer pagar metade no Pix e metade no boleto. Pode?', venda_id: espera[1] });
  // Novidades para a tela inicial.
  const nov = bd.todos('SELECT id, preco FROM produtos WHERE ativo = 1 ORDER BY id LIMIT 6');
  const novidade = (acao: string, k: number, x: object) => bd.inserir('trilha', { quando: agora(-20 * (6 - k)), area: 'estoque', acao, produto_id: nov[k]!.id, usuario_id: carla.usuario.id, ...x });
  novidade('produto.novo', 0, { para: nov[0]!.preco });
  novidade('produto.preco', 1, { de: Math.round(nov[1]!.preco * 0.94), para: nov[1]!.preco });
  novidade('produto.indicacao', 2, { texto: 'Uso diário, conforme o peso do animal.' });
  const v = lerConfig(bd).vendas;
  if (!v.pix_chave) gravarConfig(bd, 'vendas', { ...v, pix_chave: 'exemplo@loja.com.br' });
}
