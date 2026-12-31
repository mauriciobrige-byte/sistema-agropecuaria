# Sistema de gestão para loja agropecuária

Caixa, estoque, vendas a prazo, boletos, compras, financeiro, comissões, receituário e notas fiscais em um só lugar. Roda no computador da loja e é usado pelo navegador, inclusive no celular ligado ao Wi-Fi da loja. Continua vendendo sem internet.

## Experimentar em 2 minutos

Precisa do [Node.js](https://nodejs.org) 22.18 ou mais novo (a versão LTS).

```bash
npm ci
```

```bash
npm run build
```

```bash
npm run demo
```

Abra http://localhost:3333 e entre com o código `101`, senha `demonstracao`. É uma loja fictícia, com vendas de três anos para os comparativos. Para ver o que cada função enxerga, entre com `102` (Ana, caixa), `103` (Bruno, vendas) ou `104` (Carla, estoque), com a mesma senha. Cada `npm run demo` recomeça do zero e não mexe nos dados reais.

**No Windows, sem digitar comandos:** clique duas vezes em `Experimentar.bat`. Ele abre a loja fictícia em http://localhost:3334, separada da loja de verdade.

## Usar na loja (Windows)

1. Instale o Node.js LTS no computador que vai ficar ligado durante o expediente.
2. Copie esta pasta para ele, por exemplo `C:\sistema-loja`.
3. Clique duas vezes em `Iniciar.bat`. Na primeira vez ele baixa o necessário; depois só abre.
4. Crie o usuário do dono. A partir daí, cadastre os funcionários em **Usuários**.

A janela preta precisa ficar aberta. Para abrir junto com o Windows, tecle `Win + R`, digite `shell:startup` e coloque ali um atalho do `Iniciar.bat`.

**Outros caixas e celulares:** em **Conectar celular**, aponte a câmera para o QR Code. A janela preta também mostra o endereço, como `http://192.168.0.10:3333`. Se não abrir, libere o Node.js no firewall do Windows para **redes privadas** e peça para fixar o IP desse computador no roteador. Não exponha essa porta na internet.

**Vários computadores:** instale em um só, o principal, que precisa ficar ligado. Os outros apenas abrem o endereço no navegador. Instalar em cada um criaria um estoque separado em cada máquina.

**Celular fora da loja:** use um programa de rede privada, como Tailscale ou NetBird, no computador principal e no celular, com a mesma conta. O endereço aparece em **Conectar celular > Fora da loja**. Confira o plano: a versão gratuita do Tailscale não é para uso comercial. Nunca abra a porta do sistema no roteador.

**Atualizar para uma versão nova:** em **Configurações > Atualizações**, clique em **Atualizar agora**. Veja [Atualizações](#atualizações).

**Telas de produto:** o botão **Voltar**, no alto, ou a tecla Esc voltam para a tela anterior, com a busca como estava. A situação (ativo ou desativado) fica em **Alterar**.

**Impressão:** cupom de 80 mm, etiquetas e recibos saem pela impressora configurada no navegador. Para não aparecer a janela de impressão a cada venda, abra o Chrome com `--kiosk-printing`.

## O que ele faz

| Área | Funções |
|---|---|
| Caixa | Leitor de código de barras, atalhos de teclado, `3*enxada`, granel por peso ou por valor, etiqueta de balança, várias formas de pagamento, Pix com QR Code e valor, venda em espera, orçamento, repetir compra, troco |
| Cada um vende no seu nome | O computador pode estar aberto no acesso de qualquer pessoa: em **Vender**, quem atende aperta F10, digita o próprio código e senha e vende com o seu nome, limite de desconto e comissão. Ao terminar, a tela volta para quem estava logado |
| Aceite do caixa | O vendedor envia a venda e o caixa confere, recebe e aceita, ou recusa com motivo. Dá para trocar o vendedor da venda |
| Chat | Conversa entre o caixa e cada vendedor, com aviso flutuante por cima de qualquer tela até alguém responder |
| Agropecuária | Saco que abre sozinho quando o granel acaba, lote e validade (sai primeiro o que vence primeiro, e o vencido é barrado), receita obrigatória por produto, livro de controlados, carência na tela, rastreio de quem comprou um lote, pós-venda (repor ração, repetir dose) |
| Vendas a prazo | Boleto ou carteira, sempre com boleto no Asaas. Limite por cliente, prazo de safra, juros e multa, bloqueio por atraso, pagamento parcial, extrato e cobrança pelo WhatsApp, quem retirou |
| Boletos | Emissão pelo Asaas a partir da venda, da ficha do cliente ou em lote, envio pelo WhatsApp, baixa automática quando o cliente paga, cancelamento automático se ele pagar na loja |
| Estoque | Um cadastro em KG ou UN vendido solto, em saco, fardo ou caixa, com baixa proporcional, validade, estoque baixo, lista de **produtos a pedir** que o estoquista sinaliza e quem compra envia ao fornecedor (sai sozinha quando a nota entra), custo médio, sugestão de compra com pedido pelo WhatsApp, perdas, **conferência diária às cegas** dos produtos com mais risco de desvio, inventário por categoria no celular |
| Notas de entrada | Mercadoria pelo XML da nota ou digitada, e notas de despesa que vão direto para contas a pagar. Do XML saem produtos, lote, custo com IPI, ST e frete, conversão de fardo em unidade e parcelas |
| Financeiro | Menu **Contas**, com **Contas a pagar** e **Contas a receber**: cadastrar, alterar, dar baixa, parcelar, repetir todo mês e enviar o boleto de cobrança ao cliente. Também tem leitura do código de barras dos boletos de fornecedores, contas mensais, entradas e saídas, previsão de caixa, resultado do mês, sangria e suprimento |
| Fechamento | Abertura com troco, **fechamento parcial** a qualquer hora, fechamento às cegas, relatório do fim do dia por caixa e da loja inteira, relatório de cancelamentos |
| Fiscal | NFC-e e NF-e de venda, NF-e sem venda (devolução ao fornecedor, brinde, conserto, demonstração), devolução, cancelamento, carta de correção, inutilização, XML do mês para o contador |
| Gestão | Painel, comparativo de vendas mês a mês e ano a ano em tabela e gráfico, comissões e **meta mensal** por pessoa, relatórios com exportação para Excel, curva ABC, entregas, promoções, atacado |
| Planilhas | Importar e exportar clientes, produtos, contas a pagar e contas a receber, em Excel ou CSV |
| Trilha de alterações | Toda mudança no caixa, no estoque e nos preços, com antes, depois, quem fez e quem liberou. Não se apaga, e uma conferência diária avisa se alguém mexeu no banco por fora |
| Segurança | Entrada por código e senha, seis perfis editáveis com permissões e ajuste individual por pessoa, liberação na hora por quem tem a permissão, auditoria, cópia diária no computador e no Google Drive |

## Trazer os dados do MaxData (ou de outro sistema)

1. Exporte do sistema antigo os clientes, os produtos e as contas, em Excel (.xlsx) ou CSV.
2. Em **Importar e exportar**, comece pelos clientes, depois produtos, contas a pagar e contas a receber. Confira as colunas e clique em **Testar**: aparece o erro de cada linha e nada é gravado.
3. Importe. As contas a receber são ligadas ao cliente pelo CPF, CNPJ ou nome, por isso os clientes entram antes.
4. Faça um inventário antes de confiar no estoque.

Use os dois sistemas em paralelo por alguns dias antes de desligar o antigo.

## Código, senha e permissões

Em **Usuários**, cada pessoa recebe um código (101, 102...) e uma senha provisória, que ela troca no primeiro acesso. Quem já entrava com nome de usuário continua podendo usá-lo.

O perfil preenche as permissões, e você marca ou desmarca o que quiser só para aquela pessoa. Vale na hora. O que não foi liberado não aparece no menu e também é recusado pelo servidor. Quem cuida dos usuários não consegue dar a ninguém mais do que tem.

Para vender no computador que está no acesso de outra pessoa, digite seu código e senha em **Vender** (F10). A venda, a comissão e a auditoria ficam no seu nome. O dinheiro entra no caixa de quem está logado; se essa pessoa não opera caixa, entra no de quem vendeu. O PIN é opcional: um atalho mais curto que a senha, que serve só para vender e liberar, não para entrar.

A comissão de cada pessoa é definida em **Usuários**. O valor a pagar fica em **Relatórios > Comissões**, só para quem tem a permissão de relatórios: o funcionário não vê, nem o dele. Mudar o percentual vale só para as próximas vendas.

**Acerto com os funcionários:** em **Relatórios > Comissões e acerto**, a comissão conta só sobre o que os clientes já pagaram, no mês do pagamento. Venda de 31/12 paga em fevereiro entra só em fevereiro; paga em três parcelas, entra um pouco em cada mês. À vista, Pix e cartão contam no dia da venda. Juros e frete não contam. Devolução, cancelamento e pagamento desfeito descontam no mês em que acontecem, para o acerto já pago não mudar. Pagamento de um mês anterior que só foi lançado depois aparece em separado, para conferir. A aba **Pela data da venda** mostra a conta antiga, só para comparar.

**Desconto:** cada pessoa dá desconto até o próprio limite, definido no perfil ou em **Usuários**. Baixar o preço do item na venda conta no mesmo limite. Acima dele, só com o código e a senha do acesso master (Administrador); nenhum outro perfil libera. Um orçamento já liberado fecha sem nova liberação enquanto estiver na validade e não mudar. A mesma regra vale para desconto ao dar baixa em contas a receber.

**Trava de desconto:** no produto, marque **Travar o desconto deste produto** e informe a porcentagem máxima (zero: não entra em desconto) e, se quiser, o preço mínimo. O desconto da venda é dividido só entre os produtos que aceitam. A trava geral da loja fica em **Configurações > Vendas e Pix > Desconto máximo da loja**. Acima da trava aparece "Desconto acima do permitido", e só o administrador libera.

**Preço e descrição na lista:** em **Produtos**, o botão **Alterar** muda valor de venda, nome e descrição sem abrir o cadastro. Só aparece para quem tem a permissão "Alterar o valor de venda, o nome e a descrição dos produtos". Toda mudança fica no relatório de alterações.

**Meta:** defina quanto cada pessoa deve vender por mês em **Usuários** ou em **Relatório individual > Definir metas**. Ela vale daquele mês em diante, e os meses fechados não mudam. Cada pessoa vê só a própria meta; quem tem a permissão de relatórios vê a de todos. Conta igual à comissão: sem frete e sem o que foi devolvido.

## Imprimir a venda

Ao concluir a venda, na lista de vendas do caixa e na tela da venda há dois botões: **Imprimir venda** (folha A4 com a logomarca, os dados da loja, o cliente, os produtos e o pagamento) e **Emitir cupom** (bobina). A logomarca e os dados da loja ficam em **Configurações > Empresa**. O orçamento usa o mesmo cabeçalho.

## Aceite de vendas pelo caixa

A tela **Vender** só **envia** a venda para o caixa, seja quem for: vendedor, caixa ou dono. Ela não sai do estoque, não entra no caixa e não aparece em relatório até o caixa receber. Em **Caixa > Vendas a aceitar**, cada venda tem **Receber**, **Não receber** e **Liberar edição**. Venda sem cliente escolhido sai como **Consumidor**. Antes de enviar, a tela mostra **Quem é o vendedor?** para confirmar: quem recebe no caixa escolhe na lista; o vendedor confirma o próprio nome, ou a outra pessoa digita o código e a senha dela.

**Um caixa por vez:** com o caixa aberto por uma pessoa, ninguém abre outro. Dono e gerente que receberem uma venda lançam nesse mesmo caixa.

- **No envio**, o sistema já confere preço, desconto, receita, cliente e estoque, e **separa a mercadoria**: ela já sai do número que aparece em todas as telas, e ninguém mais vende o que está separado, a não ser com liberação. Se o caixa não receber, liberar a edição ou a venda for cancelada, ela volta na hora. Recebida, a saída é gravada uma vez só.
- **Venda esquecida:** se passar de um dia para o outro sem aceite, aparece em vermelho no Relatório individual e em **Aceite do caixa**, e a mercadoria continua fora do estoque até alguém receber, liberar ou cancelar.
- **Vendedor e estoquista** não veem **Aceite do caixa** nem **Caixa**. O que eles enviaram e o que voltou para corrigir aparece no alto de **Vendas**.
- **No caixa**, em **Aceite do caixa**, a pessoa confere, escolhe o pagamento e recebe. Produtos, preço, desconto, frete e cliente não mudam ali, nem com o dono.
- **Para mudar a venda**, o caixa aperta **Liberar edição** e escreve o motivo. Ela volta para quem vendeu, que ajusta e manda de novo, com o mesmo número. Enquanto está com o caixa, o vendedor não mexe: ele usa **Pedir para editar**, e o pedido aparece na fila do caixa.
- **Desconto** é de quem vende. O perfil Caixa tem limite zero.
- **F3 com cliente escolhido** abre as contas vencidas dele, com os produtos de cada uma e o botão para escolher outro cliente.
- **Vendedor errado:** o caixa troca no aceite ou depois. Comissão e meta passam para a outra pessoa, e a troca aparece no relatório do dia. Venda de mês fechado pede autorização.
- **Desligar:** em **Configurações > Vendas**.

## Abrir, conferir e fechar o caixa

1. Abra o caixa com o troco da gaveta, em **Caixa**.
2. Durante o dia, use **Fechamento parcial** quando quiser conferir. O caixa continua aberto, e só entra na comparação a forma de pagamento que você contou.
3. No fim do dia, **Fechar caixa**. O sistema avisa se ainda há vendas esperando aceite.

A contagem é às cegas: o valor esperado só aparece depois. Cada conferência fica guardada como estava.

**Relatório do caixa:** traz só o que a operadora confere: cada categoria com **Bateu / Não bateu** para marcar, as vendas em boleto ou carteira (para quem e quanto), o que foi vendido acima ou abaixo do preço e para quem, e os suprimentos e sangrias com o motivo. Sai em cupom ou A4.

**Caixa fechado:** dá para vender e enviar normalmente. As vendas esperam na fila, e só podem ser recebidas depois que o caixa abrir. O botão **Abrir caixa** está na tela de venda e em **Vendas a aceitar**, para quem recebe.

**Venda aceita errada:** faça o **Fechamento parcial** no caixa. Abaixo da conferência aparecem as vendas do caixa, com **Trocar pagamento** e **Cancelar**, com ou sem nota emitida. A nota é cancelada junto e, na troca, sai outra. Se a SEFAZ não aceitar mais o cancelamento, a venda é corrigida e a nota fica marcada em Emissão de notas, para o contador.

**Boleto e carteira:** toda venda a prazo gera o boleto de cada parcela e manda para o Asaas. O cliente precisa ter CPF ou CNPJ.

**Boletos das empresas:** em **Boletos a pagar**, quem está no caixa cadastra, vê os do dia e anota o pagamento. Ali cada pessoa marca a hora em que quer ser lembrada de enviar os boletos do dia: o aviso aparece na tela, com som, em qualquer página do sistema, só nos dias em que houver boleto em aberto. **Enviar os de hoje** abre o WhatsApp com a lista, os valores e os códigos.

**Já pedi:** em **Estoque baixo** e em **Produtos a pedir**, a caixinha na frente de cada produto marca o que já foi pedido ao fornecedor. Quando a mercadoria entra, o item sai da lista sozinho.

**Nota fiscal em 2027 (reforma tributária):** o sistema segue o regime da loja, em Configurações, aba Loja.
- *Regime normal:* CBS de 10,4% e IBS de 0,1% a partir de 01/01/2027, com 60% de redução nos insumos agropecuários. PIS e Cofins saem zerados. O preço da prateleira é o total que o cliente paga; o imposto é separado de dentro dele.
- *Simples Nacional:* campos novos a partir de 01/03/2027, com a alíquota efetiva que o contador informa. Quem optou por pagar por fora do DAS escolhe isso na aba Nota fiscal.
- Em Configurações, Tributação, confirme com o contador a classificação de cada produto.
- Falta validar na homologação da SEFAZ antes de usar em produção.

**Tela inicial:** logomarca da loja e o que mudou nos produtos. Os números ficam em **Relatório individual**.

**Relatório do fim do dia:** em **Fechamento do dia**, a loja inteira com todos os detalhes: vendas por forma e por vendedor, vendas a prazo com vencimentos, contas recebidas, cancelamentos, devoluções, trocas, sangrias e cada lançamento.

**Cancelamentos:** o motivo é obrigatório. O relatório usa o dia do cancelamento, não o da venda, e mostra quem cancelou e quem autorizou.

## Lançar com ou sem nota, devolver e corrigir o saldo

- **Com nota fiscal:** pelo XML, pela foto ou digitando. O sistema exige chave de acesso, número, série, data, fornecedor com CNPJ ou CPF, NCM dos produtos novos e o total da nota batendo com os itens. Número, série, mês e CNPJ são conferidos com a chave.
- **Sem nota fiscal:** só fornecedor, produtos, quantidade e valor. A entrada fica marcada como "Sem nota fiscal".
- **Devolver ao fornecedor:** em **Notas de entrada > Devolver mercadoria**. Escolha a entrada, a quantidade e o motivo. A nota de devolução sai com a chave da nota de compra, e a mercadoria sai do estoque. Se a nota for cancelada, a mercadoria volta. O boleto do fornecedor não muda sozinho. Confirme CFOP e impostos com o contador antes da primeira nota de verdade.
- **Corrigir o saldo:** em **Estoque > Ajustar estoque**. Muda só o número do sistema: não conta como entrada, saída nem perda. Pede motivo, aparece em **Relatórios > Correções do estoque** (quanto era, quanto ficou, motivo, quem fez e quem liberou) e precisa da permissão de quem confere as diferenças.

## Movimentação de um produto

Na ficha do produto, botão **Movimentação** (ou em **Estoque > Movimentação**, pela busca). Escolha o período e veja quanto tinha, o que entrou, saiu e foi corrigido, e quanto ficou, com data, pessoa, venda ou nota. Mostra também as mudanças de preço e cadastro. Dá para imprimir e abrir no Excel.

## Entrada de mercadoria com autorização

Toda mercadoria só entra no estoque depois de autorizada, venha a nota da foto, do XML ou digitada. O estoquista prepara e aperta **Enviar para autorização**. Quem tem a permissão "Autorizar a entrada de mercadoria no estoque" (dono e gerente) abre em **Notas de entrada**, compara com a foto e autoriza ou recusa com motivo. A recusada volta para ser corrigida. Quem autoriza também pode liberar na hora, com a senha dele, no computador do estoquista.

## Venda fracionada

No cadastro do produto, marque **Autorizar venda fracionada deste produto**. Sem a marca, ele só sai em quantidade inteira. Produto por KG, litro ou metro já nasce marcado: desmarque se não quiser. A venda não pede senha. Na venda, `200g*milho` e `0,2*milho` dão o mesmo resultado, e a janela de peso tem 100, 200, 500 e 800 g prontos.

**Por valor:** escreva `15 reais de milho` (ou `r$15 milho`), ou abra o produto e escolha **Por valor (R$)**. O sistema calcula quantos quilos, litros ou metros dão aquele valor, com atacado e promoção, sem passar do que o cliente pediu. Em produto caro, pode dar alguns centavos a menos, porque a menor medida é 1 grama.

Em Produtos, o filtro **Venda fracionada autorizada** mostra quais são.

## Margem baixa e produto parado

Ao lançar a nota ou no cadastro, **preço e margem andam juntos**: mude o preço e a margem aparece, ou digite a margem e o preço sai pronto. A margem é o lucro sobre o preço de venda; embaixo aparece também o lucro em reais e sobre o custo.

Em **Avisos de preço** ficam:
- **Margem baixa:** abaixo de 10%, pelo custo da última compra, em cada tamanho e no atacado. Mostra o preço sugerido e muda na hora.
- **Parados:** têm estoque e não vendem há 60 dias. O sistema sugere 10, 15 ou 20% de desconto conforme o tempo, sem deixar abaixo do custo, e cria as promoções de uma vez.

**Deixar assim** esconde o aviso por 30 dias. Os dois limites mudam em Configurações, Balança e estoque.

## Como vai a loja

Primeira opção do menu **Gestão**. Junta lucro previsto, vendas, margem, dinheiro dos próximos 30 dias, clientes em atraso, estoque, produtos principais em falta e perdas. Cada um sai como **Bom**, **Atenção** ou **Ruim**, com a explicação e o botão para resolver. Mostra quanto a loja precisa vender para pagar as contas do mês e quanto falta por dia. **Só funciona direito com as despesas lançadas** (aluguel, salários, energia). Os limites usados estão no fim da página.

## Produtos ABC

Em **Produtos ABC**, cada produto recebe uma classe pelo peso no resultado: **A** soma os primeiros 80%, **B** vai até 95% e **C** é o resto. Dá para ver por faturamento, lucro ou número de vendas, por categoria e por período (90 dias de início). Mostra quais da classe A estão sem estoque e quais não venderam nada. Imprime e abre no Excel.

## Limite de crédito

Em **Clientes, Limite de crédito**, o sistema olha os últimos 12 meses de cada cliente (contas em dia, atraso médio, o que está vencido e quanto compra por mês) e sugere liberar mais, reduzir ou retirar todo o limite, sempre com o motivo. Você marca e aplica. Em Configurações, Prazo e taxas, dá para deixar o sistema mudar sozinho. Depois de uma mudança, só há novo aumento ou redução 30 dias depois; retirar por atraso grave vale a qualquer hora.

## Conciliação bancária

Baixe o extrato no banco (OFX de preferência, ou CSV) e importe em **Conciliação bancária**. O sistema casa cada linha com Pix, cartões, contas recebidas e pagas. O que é único você confirma de uma vez; o resto, escolhe. Dá para baixar uma conta em aberto, lançar uma tarifa ou ignorar. A última aba mostra o que está no sistema e não apareceu no banco. Importar o mesmo extrato de novo não duplica.

## Inteligência artificial (opcional, paga por uso)

Serve para ler a **foto da nota de entrada** e avaliar o **motivo das diferenças de estoque**. O dono cadastra a chave da Anthropic no menu **Inteligência artificial**, no computador ou no celular. O sistema testa a chave na hora. Sem a chave, a foto fica desligada e o motivo é avaliado por regras do próprio sistema. Nada é gravado sem alguém conferir. As fotos e os números do produto são enviados para fora da loja.

## Importar e exportar

Clientes, produtos, contas a pagar e contas a receber, em Excel ou CSV. O arquivo exportado pode ser importado de volta sem ajustes.

- **Produto que já existe** (mesmo código ou código de barras) é atualizado, sem mexer no estoque.
- **Cliente repetido** é reconhecido pelo CPF ou CNPJ, ou por nome e telefone, e fica como está.
- **Contas:** entra só o que falta pagar ou receber, e a mesma conta não entra duas vezes.
- **Exportar** exige permissão e fica na auditoria. Quem não vê custo ou limite de crédito não recebe essas colunas.

## Chat da loja

Cada vendedor tem uma conversa com o caixa, e qualquer pessoa que aceita vendas pode responder. Um vendedor não vê a conversa do outro.

O aviso aparece por cima de qualquer tela, com som, e só sai quando a pessoa responde, marca **Não precisa de resposta** ou adia por 2 minutos. Do lado do caixa, ele aparece para quem está com o caixa aberto; os outros veem só o contador. O navegador só libera o som depois do primeiro clique na página.

## Um produto, várias embalagens

Cadastre o produto uma vez, na menor unidade que você vende (KG, L, UN). Em **Embalagens**, acrescente os tamanhos: Saco 10 kg, Saco 25 kg, Saco 50 kg, Fardo com 6, Caixa com 12.

- **Estoque:** é um só. Vender 3 sacos de 25 kg tira 75 kg, com o custo de 75 kg.
- **Preço:** cada embalagem pode ter o próprio. Em branco, acompanha o preço do produto, com atacado e promoção. Quando tem preço próprio, só entram as promoções em %.
- **Código de barras:** cada tamanho pode ter o seu. No caixa, o leitor já escolhe o tamanho certo.
- **Compra, contagem e devolução:** aceitam embalagens. Na contagem dá para informar "8 sacos de 25 e 12 kg soltos".
- **Embalagem é vendida inteira.** Meio saco sai como produto solto.
- **Nota fiscal:** vai o saco na unidade comercial e o quilo na tributável. Peça ao contador para conferir na primeira nota de teste.

## Conferência de estoque

Em **Estoque > Conferência**, o sistema monta todo dia uma lista curta (10 produtos, ajustável em **Configurações > Balança e estoque**):

- **Entram primeiro:** diferença grande ou repetida nas últimas contagens, saldo negativo, muitos ajustes manuais, nunca contados e tempo vencido (30, 60 ou 120 dias, conforme o valor que o produto movimenta). Um em cada cinco é sorteado, para ninguém prever a lista.
- **Contagem às cegas:** a tela não mostra o saldo nem diz se bateu. Diferença grande pede uma segunda contagem, por outra pessoa.
- **Contagem do dia:** no menu **Contagem do dia** dá para lançar qualquer produto, mesmo fora da lista, e ver sistema, contado e diferença de cada um. **Baixar PDF** gera a folha do dia para anexar no grupo da loja. Só quem tem a permissão de ver diferenças vê a diferença e gera o PDF. Produto que espera a segunda contagem aparece sem os números, para não influenciar quem vai contar. Os valores em R$ só entram se você marcar.
- **Falta lançar nota?** Quando sobra muito, quem fez a última contagem responde se há nota que falta lançar e explica. A pergunta não diz quanto sobrou e só aparece depois da segunda contagem. Quem confere vê a resposta e o aviso para lançar a nota antes de acertar o saldo.
- **Motivo da diferença:** quem confere escreve o que aconteceu e o sistema diz se combina com os números, se falta confirmar ou se não combina.
- **Decisão separada:** nada muda no estoque até alguém com a permissão "Ver diferenças das contagens e acertar o estoque" analisar e escolher a causa. Quem contou não decide, a não ser que só exista essa pessoa com a permissão.
- **Resultados:** quanto do estoque está certo, quanto faltou e sobrou, causas e produtos que mais erram.

Quem conta ainda consegue ver o saldo na tela do produto, se tiver a permissão de consultar produtos. Para uma contagem totalmente às cegas, desmarque essa permissão.

## Produtos repetidos

Se o mesmo produto foi cadastrado uma vez para cada tamanho, junte tudo em **Produtos > Repetidos**. O sistema acha os grupos pelo nome, sugere quanto tem em cada um e mostra como vai ficar antes de gravar. Também dá para marcar os cadastros na lista de produtos e clicar em **Juntar cadastros**.

- **Vão para o cadastro que fica:** estoque convertido, custo médio, lotes, vendas, orçamentos, devoluções, compras e movimentações. Cada tamanho vira uma embalagem com o preço que já tinha.
- **Códigos antigos** (de barras, internos e de balança) continuam funcionando no caixa e na nota do fornecedor.
- **Não junta** se houver contagem em aberto, diferença de estoque em análise ou exigência de receita diferente.
- **Volta:** não dá para separar pela tela. Antes de cada junção, o sistema grava uma cópia `antes-de-juntar-...db` na pasta `backups`.

O produto juntado entra na próxima conferência, para confirmar o saldo na prateleira.

## Boletos (Asaas)

O sistema vem em **modo de teste**, com boletos que nenhum banco aceita. Para emitir de verdade:

1. Crie uma conta de teste em [sandbox.asaas.com](https://sandbox.asaas.com) e gere uma chave de API nela.
2. Em **Configurações > Boletos**, escolha Asaas, ambiente de teste, cole a chave, salve e clique em **Testar chave**.
3. Gere um boleto, confirme o pagamento pelo site de teste do Asaas e veja se a conta do cliente foi baixada (o sistema confere a cada 15 minutos, ou na hora em **Conferir agora**).
4. Só então crie a chave da conta de verdade em [asaas.com](https://www.asaas.com) e mude para **produção**. O Asaas cobra tarifa por boleto pago: confira a da sua conta.

> A integração foi escrita e testada com respostas simuladas. **Ela ainda não emitiu um boleto real.** O teste acima não é opcional.

**Baixa automática:** a cada 15 minutos o sistema pergunta ao Asaas o que foi pago nos últimos 7 dias e baixa as contas, com os juros. Depois de mais tempo desligado, cada boleto em aberto também é olhado duas vezes por dia. São poucas perguntas de propósito: o Asaas limita o uso a 25 mil por 12 horas. Se a chave for recusada ou faltar internet, a tela de Boletos avisa, e nada se perde.

**Baixa à mão:** abra o boleto e use **Dar baixa**. *Pagou aqui na loja* põe o dinheiro no caixa e cancela o boleto no Asaas. *Pagou no banco e trouxe o comprovante* não mexe no caixa, exige a permissão do financeiro e fica marcada até o Asaas confirmar; antes disso, dá para desfazer.

O cliente precisa ter CPF ou CNPJ. Conta vencida ganha novo vencimento, com multa e juros até o dia. A chave fica guardada no banco de dados do sistema, inclusive nas cópias de backup, e não aparece na tela.

## Nota fiscal

O sistema vem em **modo de teste**: as notas são simuladas e não têm valor fiscal. Para emitir de verdade:

1. Contrate a [Focus NFe](https://focusnfe.com.br) (serviço pago) e cadastre a empresa, o certificado digital **A1** e o **CSC** da NFC-e.
2. Preencha os dados da loja em **Configurações**.
3. **Com o contador**, revise os grupos em **Configurações > Tributação** (CFOP, CSOSN ou CST, PIS/COFINS, benefício fiscal, IBS/CBS) e o NCM dos produtos.
4. Informe o token de **homologação** e teste venda, cancelamento e devolução.
5. Só então mude para **produção**.

> A integração foi escrita e testada com respostas simuladas. **Ela ainda não emitiu uma nota real na SEFAZ.** O passo 4 não é opcional.

Sem internet, a venda é registrada e a nota fica na fila, sendo enviada quando a conexão volta. Isso **não** é a contingência offline oficial da NFC-e: combine com o contador como agir em quedas longas.

## Segurança do caixa e do estoque

Em **Segurança** e em **Relatórios > Segurança** aparece toda mudança no caixa, no estoque e nos preços: o que foi, antes, depois, motivo, quem fez e quem liberou. O **Fechamento do dia** traz as que merecem atenção.

- **Não se apaga:** o próprio banco de dados recusa alterar ou excluir lançamentos, caixas fechados e a trilha. Erro se corrige com um novo lançamento.
- **Conferência diária:** compara saldos com movimentos, caixas fechados com lançamentos e a sequência dos registros. Se alguém mexer no arquivo por fora, a tela inicial avisa.
- **Duas pessoas:** ajuste de estoque acima de R$ 200 e sangria acima de R$ 500 precisam da liberação de outra pessoa. Os valores mudam em **Configurações > Segurança**. O dono não precisa de liberação.
- **Motivo:** todo ajuste de estoque pede um.
- **Por pessoa:** cancelamentos, descontos, ajustes, preços mudados, sangrias e diferenças de cada um, lado a lado.

**Limite:** quem tem a senha do Windows do computador do sistema e conhece bancos de dados pode adulterar o arquivo inteiro. A conferência acusa as mudanças comuns, mas a proteção de verdade é não dar essa senha e guardar as cópias no Google Drive em uma conta só do dono.

## Pix confirmado sozinho

Em **Configurações > Vendas e Pix**, escolha **Automática pelo Asaas**. Usa a mesma chave de API dos boletos, e o dinheiro cai na conta do Asaas, que precisa ter uma chave Pix cadastrada.

- O QR Code sai com o valor da venda, vale 30 minutos e aceita um pagamento só.
- Quando o dinheiro cai, a venda termina sozinha. Pagamento em análise pelo banco ainda não conta.
- Sem internet, dá para concluir sem a confirmação com liberação de quem tem a permissão **Aceitar Pix sem a confirmação do banco**. Fica marcado na trilha.
- Se o cliente pagar e a venda não for concluída, o valor aparece em **Segurança > Pix sem venda**.

> Escrito pela documentação do Asaas e testado com respostas simuladas. **Ainda não recebeu um Pix real.** Teste primeiro no ambiente de teste do Asaas e depois com um valor pequeno.

## Atualizações

O sistema está em uso. Tudo o que for mudado daqui para a frente entra como **atualização**, e nenhuma atualização apaga ou muda o que já foi lançado: clientes, produtos, estoque, vendas, caixa, contas, notas, usuários e configurações.

- **Como atualizar:** o administrador entra em **Configurações > Atualizações**. O sistema procura uma versão nova uma vez por dia e mostra o que muda. **Atualizar agora** tira o sistema do ar por alguns minutos.
- **Onde ficam os dados:** na pasta `dados`, separada do programa. A atualização só troca o programa, e um pacote que tentasse mexer nessa pasta é recusado.
- **Antes de abrir a versão nova**, o sistema guarda uma cópia (`dados/backups/antes-da-atualizacao-...db`, as 10 últimas), aplica a mudança em outra cópia e compara todos os registros que já existiam, um por um. Se um só tiver sumido ou mudado, a versão nova não entra.
- **Se algo falhar** (sem internet, falta de luz, defeito na versão nova), ele volta sozinho para a versão que funcionava, e a tela diz o motivo.
- **Não instale em outra pasta.** Se abrir o programa em uma pasta nova no mesmo computador, ele avisa onde está a loja em vez de abrir uma vazia.
- **Sem o botão:** com a janela preta fechada, copie os arquivos novos por cima dos antigos, sem apagar `dados`, e abra o `Iniciar.bat`. A cópia e a comparação são as mesmas.

**Para quem publica uma versão:** mude `version` no `package.json`, escreva as novidades em `NOVIDADES.md` e envie ao `main`. Depois que todos os testes passam no Windows, o GitHub publica sozinho. Nunca altere um `server/esquema-*.sql` já publicado: crie o próximo e acrescente em `tests/esquemas-publicados.json`. Quem pode gravar neste repositório pode mudar o programa da loja: dê essa permissão a pouca gente. Para ver e baixar, ninguém precisa dela.

## Cópia de segurança

- **No Google Drive:** instale o **Google Drive para computador** no computador do sistema, entre com a conta do dono e, em **Configurações > Backup**, escolha a pasta (costuma ser `G:\Meu Drive`). O sistema copia a cada 2 horas, se houver novidade, e ao fechar cada caixa. Confere cada cópia, guarda as 30 últimas e uma de cada mês, e avisa se parar.
- **No computador:** uma cópia por dia em `dados/backups`, com as 30 últimas.
- **Restaurar:** feche o sistema, apague `loja.db-wal` e `loja.db-shm` se existirem, e troque `dados/loja.db` pela cópia (com esse mesmo nome).

A cópia contém clientes, vendas e a chave do Asaas. Não compartilhe a pasta.

## Senha perdida

No computador do sistema, dentro desta pasta:

```bash
npm run senha -- 101 novaSenha
```

## O que ainda não faz

- Conversar com a maquininha (TEF): o valor é digitado nela, e o caixa informa a forma de pagamento.
- Ler a balança por cabo: funciona com etiqueta de balança ou peso digitado.
- Buscar sozinho na SEFAZ as notas emitidas contra o CNPJ da loja: o XML vem do fornecedor.
- Desfazer sozinho a baixa de um boleto estornado no Asaas: isso é raro e precisa ser conferido lá.
- Buscar o extrato sozinho no banco (o arquivo OFX ou CSV é importado à mão), emitir MDF-e ou NFS-e, gerar SPED.
- Enviar dados ao SIPEAGRO: o livro de controlados reúne as informações para o responsável técnico.

As regras de receita (quais produtos exigem, validade, retenção) são configuráveis e precisam ser confirmadas com o responsável técnico e o órgão de defesa agropecuária do estado.

## Para quem for mexer no código

Node com TypeScript nativo, Fastify e SQLite em `server/`; React em `web/`; regras comuns em `shared/`. Valores em centavos, quantidades em milésimos, custos com 4 casas.

```bash
npm test
```

```bash
npm run typecheck
```

Para desenvolver, use `npm run dev` e `npm run dev:web` em dois terminais.

| Variável | Para quê | Padrão |
|---|---|---|
| `PORTA`, `HOST` | Endereço do servidor | `3333`, `0.0.0.0` |
| `BANCO` | Arquivo do banco | `dados/loja.db` |
| `FUSO` | Fuso horário | O do computador |
| `HTTPS=1`, `PROXY=1` | Só atrás de um proxy com HTTPS em outro computador. Um que rode neste mesmo, como o do Tailscale, já é reconhecido | desligado |
