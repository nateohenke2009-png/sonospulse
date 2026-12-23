// Vite does not complain about a component that was never imported – this does.  node mock/undef.mjs
import { readFileSync, readdirSync } from 'node:fs';
let bad = 0;
for (const f of readdirSync('src/components').map((x) => `src/components/${x}`).concat('src/App.jsx', 'src/main.jsx')) {
  const s = readFileSync(f, 'utf8');
  const code = s.replace(/\/\*[\s\S]*?\*\/|(^|\s)\/\/.*$/gm, ' ');
  const known = new Set([...code.matchAll(/import\s+([^;]*?)\s+from/g)].flatMap((m) => m[1].replace(/[{}]/g, ',').split(',').map((x) => x.trim().split(/\s+as\s+/).pop())).filter(Boolean));
  for (const m of code.matchAll(/(?:const|let|function|class)\s+([A-Za-z_$][\w$]*)/g)) known.add(m[1]);
  for (const m of code.matchAll(/(?:icon|Icon):\s*([A-Z]\w*)|,\s*Icon\b/g)) known.add('Icon');
  const used = new Set([...code.matchAll(/<([A-Z]\w*)[\s/>]/g)].map((m) => m[1]).concat([...code.matchAll(/\b(use[A-Z]\w*|apiGet|apiPost|apiSend|artUrl|featureOn|groupNow|createPortal)\(/g)].map((m) => m[1])));
  for (const u of used) if (!known.has(u)) { console.log(`${f}: ${u} fehlt`); bad += 1; }
}
console.log(bad ? `${bad} fehlen` : 'alles da');
process.exit(bad ? 1 : 0);
