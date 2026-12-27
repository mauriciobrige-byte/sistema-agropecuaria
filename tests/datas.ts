import { somaDias } from '../shared/numeros.ts';
import { hoje } from '../server/nucleo.ts';
export { hoje };
export const somaDiasIso = (n: number) => somaDias(hoje(), n);
