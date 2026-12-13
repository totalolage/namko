const measures = new Map([
  ["g", { base: "g", scale: 1 }],
  ["kg", { base: "g", scale: 1000 }],
  ["ml", { base: "ml", scale: 1 }],
  ["l", { base: "ml", scale: 1000 }],
]);
export const baseUnit = (unit: string) => measures.get(unit)?.base ?? unit;
export const factor = (unit: string) => measures.get(unit)?.scale ?? 1;
export const rounded = (n: number) => Number(n.toFixed(9));
