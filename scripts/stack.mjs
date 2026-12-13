// scripts/stack.mjs
// Pinta las etiquetas (topics) de este repositorio como el bloque «Stack» del README
// (img/stack/stack-{light,dark}.svg). Sin etiquetas, la sección desaparece entera.
import { readFile, writeFile, mkdir, rm } from 'node:fs/promises';

const REPO = process.env.GITHUB_REPOSITORY ?? 'jose-web/jose-web';
const README = 'README.md';
const IMG_DIR = 'img/stack';

const MONO = "ui-monospace,SFMono-Regular,'SF Mono',Menlo,Consolas,'Liberation Mono',monospace";
const THEMES = {
  light: { fg: '#1f2328', border: '#d1d9e0' },
  dark: { fg: '#e6edf3', border: '#3d444d' },
};

// Mismo ancho que el README de GitHub: si no caben, las etiquetas bajan de fila.
const MAX_W = 830;
const CHIP_H = 34;
const GAP = 8;
const CHAR_W = 7.9;

/** De etiqueta de GitHub a texto: `spring-boot` → `Spring boot`. */
const label = (topic) => {
  const text = topic.replaceAll('-', ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
};

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

async function topics() {
  const headers = {
    accept: 'application/vnd.github+json',
    'user-agent': 'jose-web-readme',
    ...(process.env.GITHUB_TOKEN && { authorization: `Bearer ${process.env.GITHUB_TOKEN}` }),
  };
  const res = await fetch(`https://api.github.com/repos/${REPO}/topics`, { headers });
  if (!res.ok) throw new Error(`${res.status} al leer las etiquetas de ${REPO}`);
  return (await res.json()).names;
}

/** Coloca las etiquetas en filas; devuelve cada una con su caja y el tamaño total. */
function layout(names) {
  let x = 0;
  let y = 0;
  let width = 0;
  const chips = names.map((name) => {
    const w = Math.round(28 + name.length * CHAR_W);
    if (x > 0 && x + w > MAX_W) {
      x = 0;
      y += CHIP_H + GAP;
    }
    const chip = { name, x, y, w };
    x += w + GAP;
    width = Math.max(width, x - GAP);
    return chip;
  });
  return { chips, width, height: y + CHIP_H };
}

function svg({ chips, width, height }, t) {
  const body = chips
    .map(
      (c) =>
        `<rect x="${c.x + 0.5}" y="${c.y + 0.5}" width="${c.w - 1}" height="${CHIP_H - 1}" rx="8" fill="none" stroke="${t.border}"/>` +
        `<text x="${c.x + c.w / 2}" y="${c.y + 22}" text-anchor="middle" font-family="${MONO}" font-size="13" fill="${t.fg}">${esc(c.name)}</text>`,
    )
    .join('');
  const label = `Stack: ${chips.map((c) => c.name).join(', ')}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(label)}"><title>${esc(label)}</title>${body}</svg>\n`;
}

const names = (await topics()).map(label);
let block = '';

if (names.length) {
  const box = layout(names);
  await mkdir(IMG_DIR, { recursive: true });
  await Promise.all(Object.entries(THEMES).map(([mode, t]) => writeFile(`${IMG_DIR}/stack-${mode}.svg`, svg(box, t))));
  block = [
    '## Stack',
    '',
    '<picture>',
    `  <source media="(prefers-color-scheme: dark)" srcset="${IMG_DIR}/stack-dark.svg">`,
    `  <img src="${IMG_DIR}/stack-light.svg" alt="${esc(names.join(', '))}">`,
    '</picture>',
  ].join('\n');
} else {
  await rm(IMG_DIR, { recursive: true, force: true });
}

const readme = await readFile(README, 'utf8');
const marker = /<!-- stack:start -->[\s\S]*?<!-- stack:end -->/;
if (!marker.test(readme)) throw new Error('README sin marcadores stack');
await writeFile(README, readme.replace(marker, `<!-- stack:start -->${block ? `\n${block}\n` : '\n'}<!-- stack:end -->`));
console.log(names.length ? `stack: ${names.join(', ')}` : `stack: ${REPO} no tiene etiquetas, sección vacía`);
