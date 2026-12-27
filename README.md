# Sistema de gestão para loja agropecuária

Caixa, estoque, fiado, compras, financeiro, receituário e notas fiscais em um só lugar. Roda no computador da loja e é usado pelo navegador, inclusive no celular ligado ao Wi-Fi da loja. Continua vendendo sem internet.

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

Abra http://localhost:3333 e entre com `admin`, senha `demonstracao`, PIN `2580`. É uma loja fictícia com 30 dias de vendas. Cada `npm run demo` recomeça do zero e não mexe nos dados reais.

## Usar na loja (Windows)

1. Instale o Node.js LTS no computador que vai ficar ligado durante o expediente.
2. Copie esta pasta para ele, por exemplo `C:\sistema-loja`.
3. Clique duas vezes em `Iniciar.bat`. Na primeira vez ele baixa o necessário; depois só abre.
4. Crie o usuário do dono. A partir daí, cadastre os funcionários em **Usuários**.

A janela preta precisa ficar aberta. Para abrir junto com o Windows, tecle `Win + R`, digite `shell:startup` e coloque ali um atalho do `Iniciar.bat`.

**Outros caixas e celulares:** a janela mostra o endereço, como `http://192.168.0.10:3333`. Se não abrir, libere o Node.js no firewall do Windows para **redes privadas** e peça para fixar o IP desse computador no roteador. Não exponha essa porta na internet.

**Impressão:** cupom de 80 mm, etiquetas e recibos saem pela impressora configurada no navegador. Para não aparecer a janela de impressão a cada venda, abra o Chrome com `--kiosk-printing`.

## O que ele faz

| Área | Funções |
|---|---|
| Caixa | Leitor de código de barras, atalhos de teclado, `3*enxada`, granel por peso ou por valor, etiqueta de balança, várias formas de pagamento, Pix com QR Code e valor, venda em espera, orçamento, repetir compra, troco |
| Agropecuária | Saco que abre sozinho quando o granel acaba, lote e validade (sai primeiro o que vence primeiro, e o vencido é barrado), receita obrigatória por produto, livro de controlados, carência na tela, rastreio de quem comprou um lote, pós-venda (repor ração, repetir dose) |
| Fiado | Limite por cliente, prazo de safra, juros e multa, bloqueio por atraso, pagamento parcial, extrato e cobrança pelo WhatsApp, quem retirou |
| Estoque | Custo médio, estoque mínimo, sugestão de compra com pedido pelo WhatsApp, perdas, inventário por categoria no celular |
| Compras | Entrada pelo XML da nota: produtos, lote, custo com IPI, ST e frete, conversão de fardo em unidade e boletos |
| Financeiro | Contas a pagar e receber, contas mensais, fluxo de caixa, resultado do mês, sangria, suprimento e fechamento cego |
| Fiscal | NFC-e, NF-e, devolução, cancelamento, carta de correção, inutilização, XML do mês para o contador |
| Gestão | Painel, relatórios com exportação para Excel, curva ABC, comissão, entregas, promoções, atacado |
| Segurança | Seis perfis editáveis com 33 permissões, liberação por PIN do gerente, auditoria, backup diário |

## Trazer os dados do MaxData (ou de outro sistema)

1. Exporte produtos e clientes para planilha e salve como **CSV**.
2. Em **Produtos > Importar planilha** e **Clientes > Importar planilha**, confira as colunas e clique em **Testar**. Nada é gravado no teste.
3. Importe. O saldo devedor dos clientes entra como uma conta única com vencimento no dia.
4. Faça um inventário antes de confiar no estoque.

Use os dois sistemas em paralelo por alguns dias antes de desligar o antigo.

## Nota fiscal

O sistema vem em **modo de teste**: as notas são simuladas e não têm valor fiscal. Para emitir de verdade:

1. Contrate a [Focus NFe](https://focusnfe.com.br) (serviço pago) e cadastre a empresa, o certificado digital **A1** e o **CSC** da NFC-e.
2. Preencha os dados da loja em **Configurações**.
3. **Com o contador**, revise os grupos em **Configurações > Tributação** (CFOP, CSOSN ou CST, PIS/COFINS, benefício fiscal, IBS/CBS) e o NCM dos produtos.
4. Informe o token de **homologação** e teste venda, cancelamento e devolução.
5. Só então mude para **produção**.

> A integração foi escrita e testada com respostas simuladas. **Ela ainda não emitiu uma nota real na SEFAZ.** O passo 4 não é opcional.

Sem internet, a venda é registrada e a nota fica na fila, sendo enviada quando a conexão volta. Isso **não** é a contingência offline oficial da NFC-e: combine com o contador como agir em quedas longas.

## Backup

- Automático: uma cópia por dia em `dados/backups`, com as 30 últimas.
- Manual: **Configurações > Backup**. Guarde fora do computador da loja, porque o automático fica no mesmo disco.
- Restaurar: feche o sistema, apague `loja.db-wal` e `loja.db-shm` se existirem, e troque `dados/loja.db` pela cópia (com esse mesmo nome).

## Senha perdida

No computador do sistema, dentro desta pasta:

```bash
npm run senha -- usuario novaSenha
```

## O que ainda não faz

- Conversar com a maquininha (TEF): o valor é digitado nela, e o caixa informa a forma de pagamento.
- Confirmar o recebimento do Pix: o QR Code sai pronto, mas é preciso conferir no aplicativo do banco.
- Ler a balança por cabo: funciona com etiqueta de balança ou peso digitado.
- Registrar boletos, conciliar extrato bancário, emitir MDF-e ou NFS-e, gerar SPED.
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
| `HTTPS=1`, `PROXY=1` | Só atrás de um proxy com HTTPS | desligado |
