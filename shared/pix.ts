/** Gera o "Pix copia e cola" estático (BR Code, padrão EMV do Banco Central). Funciona sem internet. */
const campo = (id: string, v: string) => id + String(v.length).padStart(2, '0') + v;
const ascii = (s: string, max: number) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9 .\-]/g, '').trim().slice(0, max);

export function crc16(s: string): string {
  let crc = 0xffff;
  for (let i = 0; i < s.length; i++) {
    crc ^= s.charCodeAt(i) << 8;
    for (let b = 0; b < 8; b++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export function pixCopiaECola(p: { chave: string; nome: string; cidade: string; valor: number; txid?: string }): string {
  const txid = (p.txid ?? '').replace(/[^A-Za-z0-9]/g, '').slice(0, 25) || '***';
  const corpo =
    campo('00', '01') +
    campo('26', campo('00', 'br.gov.bcb.pix') + campo('01', p.chave.trim())) +
    campo('52', '0000') +
    campo('53', '986') +
    (p.valor > 0 ? campo('54', (p.valor / 100).toFixed(2)) : '') +
    campo('58', 'BR') +
    campo('59', ascii(p.nome, 25) || 'LOJA') +
    campo('60', ascii(p.cidade, 15) || 'BRASIL') +
    campo('62', campo('05', txid)) +
    '6304';
  return corpo + crc16(corpo);
}
