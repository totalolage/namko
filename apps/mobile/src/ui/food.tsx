import * as Str from "effect/String";
import { SvgXml } from "react-native-svg";

// Only local gallery illustrations enter the SVG parser. Unknown names keep a plain row.
const art = {
  milk: '<path fill="#d2e8ec" d="M17 7h26l7 12v39H12V19z"/><path fill="#fffdf3" d="M17 7h19l4 12v37H13V19z"/><path fill="#5a89bd" d="M16 4h27v6H16zM12 23h28v26H12z"/><path fill="#325f96" d="M40 23h10v26H40z"/><path fill="#fff" d="M26 27q-13 16 0 17 13-1 0-17"/>',
  bread:
    '<g transform="rotate(-30 32 32)"><rect x="3" y="12" width="58" height="40" rx="20" fill="#b16827"/><rect x="4" y="11" width="56" height="35" rx="18" fill="#edaa46"/><path stroke="#ffe0a2" stroke-width="6" stroke-linecap="round" d="M15 18l6 10m7-12 6 10m7-9 5 8"/></g>',
  tomato:
    '<path fill="#df3220" d="M33 16C-1 3-4 57 31 58c34 2 39-55 2-42Z"/><path fill="#ff6040" d="M17 18Q1 32 19 46q22 9 23-22z"/><path fill="#215f35" d="M32 17 15 11l8 9-9 6 15-3 6 9 2-10 16-2-15-5 5-12-9 3z"/>',
  butter:
    '<path fill="#febf43" d="M5 25 43 12l16 10v20L20 55 5 44z"/><path fill="#ffeb83" d="M5 25 43 12l16 10-39 14z"/><path fill="#fff" d="M14 22l20-7 16 10v21l-20 6V32z"/><path fill="#477a43" d="M37 33l9-3v10l-9 3z"/>',
  onion:
    '<path fill="#b65776" d="M28 4h7c-5 21 24 11 22 36S7 65 7 39C5 21 30 24 28 4"/> <path fill="#e1a3b8" d="M30 14Q6 48 32 59 20 46 30 14m6 5q18 33-1 39 11-13 1-39"/>',
  herb: '<path fill="#418649" d="M31 49Q-9 39 14 12q26 3 17 37"/><path fill="#225c3c" d="M32 45Q22 9 57 6q6 35-25 39"/><path stroke="#86a951" fill="none" stroke-width="4" d="m32 60 2-20 13-20M33 48 17 25"/>',
  lemon:
    '<g transform="rotate(32 32 32)"><path fill="#f3c02a" d="M27 6Q30-4 37 6c25 4 22 47 0 51q-5 9-10 0C3 52 3 10 27 6"/><path fill="none" stroke="#ffe586" stroke-width="5" stroke-linecap="round" d="M22 16q-8 9-5 18"/></g><path fill="#347049" d="M45 11Q28-8 15 7q19 15 30 4"/>',
  eggs: '<path fill="#b77945" d="M24 13C10 13-3 53 24 53s14-40 0-40"/><path fill="#f1bf89" d="M39 7C21 7 6 57 39 57S57 7 39 7"/><path fill="#fce2bd" d="M35 14q-10 4-9 21 4-12 9-21"/>',
  cheese:
    '<path fill="#e89525" d="M5 33 37 9q20 2 22 17v21L5 55z"/><path fill="#ffe17b" d="M5 33 37 9q20 2 22 17z"/><path fill="#ffc549" d="M5 33l54-7v18L5 52z"/><g fill="#e89525"><circle cx="23" cy="39" r="4"/><circle cx="47" cy="35" r="6"/></g>',
  potato:
    '<g fill="#c99554"><ellipse cx="22" cy="33" rx="17" ry="23" transform="rotate(30 22 33)"/><circle cx="42" cy="40" r="18" fill="#e0b36e"/></g><path stroke="#845532" stroke-width="3" stroke-linecap="round" d="m16 27 2 1m11-7 2 1m3 16 2-1m6 9 2 2m4-16 2 1"/>',
};
const illustrations = new Map<string, keyof typeof art>([
  ["mléko", "milk"],
  ["молоко", "milk"],
  ["chléb", "bread"],
  ["chleba", "bread"],
  ["хліб", "bread"],
  ["rajče", "tomato"],
  ["rajčata", "tomato"],
  ["помідор", "tomato"],
  ["помідори", "tomato"],
  ["máslo", "butter"],
  ["масло", "butter"],
  ["cibule", "onion"],
  ["цибуля", "onion"],
  ["bazalka", "herb"],
  ["petržel", "herb"],
  ["базилік", "herb"],
  ["петрушка", "herb"],
  ["citron", "lemon"],
  ["citrón", "lemon"],
  ["лимон", "lemon"],
  ["vejce", "eggs"],
  ["яйця", "eggs"],
  ["sýr", "cheese"],
  ["сир", "cheese"],
  ["brambory", "potato"],
  ["картопля", "potato"],
]);
export function Food({ name }: { readonly name: string }) {
  const key = illustrations.get(Str.toLowerCase(Str.trim(name)));
  if (key === undefined) return null;
  return <SvgXml width={40} height={40} xml={`<svg viewBox="0 0 64 64">${art[key]}</svg>`} />;
}
