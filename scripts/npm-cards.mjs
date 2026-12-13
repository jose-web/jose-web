// scripts/npm-cards.mjs
// Rellena templates/npm-card.svg para cada paquete (img/npm/*-{light,dark}.svg) y reescribe
// el bloque <!-- npm-cards:start --> … <!-- npm-cards:end --> del README.
import { readFile, writeFile, mkdir, readdir, unlink } from 'node:fs/promises';

const MAINTAINER = 'jose-web';
const README = 'README.md';
const IMG_DIR = 'img/npm';

// Se muestran todos los paquetes publicados bajo este scope, sin lista a mano.
const SCOPE = '@some-angular-utils/';
const DESC_MAX = 50;

const TEMPLATE = 'templates/npm-card.svg';

const THEMES = {
  light: { bg: '#ffffff', fg: '#1f2328', muted: '#59636e', border: '#d1d9e0', card: '#f6f8fa', ink: '#0969da', star: '#9a6700', spark: '#8250df' },
  dark: { bg: '#0d1117', fg: '#e6edf3', muted: '#9198a1', border: '#3d444d', card: '#151b23', ink: '#58a6ff', star: '#e3b341', spark: '#a371f7' },
};

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const slug = (name) => name.replace(/^@/, '').replace(/[^a-z0-9]+/gi, '-').toLowerCase();
const compact = (n) => (n == null ? '–' : new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(n));

/** La descripción del package.json, sin badges ni enlaces markdown y recortada para que quepa. */
function cleanDescription(raw = '') {
  const text = String(raw)
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > DESC_MAX ? `${text.slice(0, DESC_MAX - 1).trimEnd()}…` : text;
}

async function getJson(url, headers = {}) {
  const res = await fetch(url, { headers: { 'user-agent': 'jose-web-readme', ...headers } });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
}

/** Primero lo que diga el package.json publicado; si no, el patrón de la org. */
function repoOf(name, packument) {
  const url = packument?.repository?.url ?? packument?.repository ?? '';
  const match = /github\.com[/:]([^/]+)\/([^/.#]+)/.exec(typeof url === 'string' ? url : '');
  if (match) return `${match[1]}/${match[2]}`;
  const scoped = /^@([^/]+)\/(.+)$/.exec(name);
  return scoped ? `${scoped[1]}/${scoped[2]}` : null;
}

async function stars(repo) {
  if (!repo) return null;
  const auth = process.env.GITHUB_TOKEN ? { authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {};
  try {
    return (await getJson(`https://api.github.com/repos/${repo}`, auth)).stargazers_count;
  } catch (e) {
    console.warn(`estrellas: ${e.message}`);
    return null;
  }
}

/** Último año día a día: total de los últimos 30 días y serie semanal para la gráfica. */
async function downloads(name) {
  try {
    const daily = (await getJson(`https://api.npmjs.org/downloads/range/last-year/${name}`)).downloads.map((d) => d.downloads);
    const weekly = [];
    // Semanas completas contando desde hoy hacia atrás, como la gráfica de npmjs.com.
    for (let end = daily.length; end - 7 >= 0; end -= 7) {
      weekly.unshift(daily.slice(end - 7, end).reduce((a, b) => a + b, 0));
    }
    const first = weekly.findIndex((n) => n > 0); // fuera las semanas antes de publicar
    return {
      monthly: daily.slice(-30).reduce((a, b) => a + b, 0),
      weekly: first === -1 ? [] : weekly.slice(first),
    };
  } catch (e) {
    console.warn(`descargas: ${e.message}`);
    return { monthly: null, weekly: [] };
  }
}

async function collect() {
  const search = await getJson(`https://registry.npmjs.org/-/v1/search?text=maintainer:${MAINTAINER}&size=250`);
  const names = search.objects.map((o) => o.package.name).filter((name) => name.startsWith(SCOPE));
  const pkgs = await Promise.all(
    names.map(async (name) => {
      const packument = await getJson(`https://registry.npmjs.org/${name.replace('/', '%2F')}`).catch(() => null);
      const repo = repoOf(name, packument);
      const [starCount, dl] = await Promise.all([stars(repo), downloads(name)]);
      return {
        name,
        desc: cleanDescription(packument?.description),
        homepage: packument?.homepage ?? null,
        repo,
        stars: starCount,
        downloads: dl.monthly,
        weekly: dl.weekly,
      };
    }),
  );
  return pkgs.sort((a, b) => (b.downloads ?? -1) - (a.downloads ?? -1) || a.name.localeCompare(b.name));
}

/** Puntos de la gráfica de descargas semanales (como la de npmjs.com) dentro de la caja x,y,w,h de la plantilla. */
function sparkline(weekly, x = 250, y = 76, w = 135, h = 28) {
  if (weekly.length < 2) return { line: '', area: '' };
  const max = Math.max(...weekly, 1);
  const line = weekly
    .map((n, i) => [x + (i / (weekly.length - 1)) * w, y + h - (n / max) * h].map((v) => v.toFixed(1)).join(','))
    .join(' ');
  return { line, area: `${x},${y + h} ${line} ${x + w},${y + h}` };
}

/** Rellena los {{huecos}} de la plantilla; un hueco sin valor es un error, no un texto vacío. */
function render(template, values) {
  return template.replace(/\{\{(\w+)\}\}/g, (_, key) => {
    if (!(key in values)) throw new Error(`plantilla: falta "${key}"`);
    return esc(values[key]);
  });
}

function card(template, pkg, t) {
  const stars = compact(pkg.stars);
  const downloadsX = 20 + 20 + stars.length * 8 + 22;
  const spark = sparkline(pkg.weekly);
  return render(template, {
    ...t,
    name: pkg.name,
    desc: pkg.desc,
    stars,
    downloads: compact(pkg.downloads),
    downloadsX,
    downloadsTextX: downloadsX + 20,
    sparkLine: spark.line,
    sparkArea: spark.area,
    label: `${pkg.name}: ${pkg.desc} ${stars} stars, ${compact(pkg.downloads)} downloads per month`,
  });
}

const picture = (pkg) =>
  `<a href="https://www.npmjs.com/package/${pkg.name}" target="_blank"><picture>` +
  `<source media="(prefers-color-scheme: dark)" srcset="${IMG_DIR}/${slug(pkg.name)}-dark.svg">` +
  `<img src="${IMG_DIR}/${slug(pkg.name)}-light.svg" alt="${esc(pkg.name)}" width="49%"></picture></a>`;

const [pkgs, template] = await Promise.all([collect(), readFile(TEMPLATE, 'utf8')]);
await mkdir(IMG_DIR, { recursive: true });
await Promise.all(
  pkgs.flatMap((pkg) =>
    Object.entries(THEMES).map(([mode, t]) => writeFile(`${IMG_DIR}/${slug(pkg.name)}-${mode}.svg`, card(template, pkg, t))),
  ),
);

// En img/npm solo hay tarjetas: fuera las de paquetes que ya no salen (despublicados o fuera del scope).
const generated = new Set(pkgs.flatMap((pkg) => Object.keys(THEMES).map((mode) => `${slug(pkg.name)}-${mode}.svg`)));
const stale = (await readdir(IMG_DIR)).filter((f) => /-(light|dark)\.svg$/.test(f) && !generated.has(f));
await Promise.all(stale.map((f) => unlink(`${IMG_DIR}/${f}`)));
if (stale.length) console.log(`borradas: ${stale.join(', ')}`);

// Tarjetas separadas, de dos en dos: en cada párrafo van las dos tarjetas y, justo debajo,
// los botones de cada una (GitHub, npm, Website). Cada botón es su propia imagen porque en GitHub
// una imagen solo puede llevar un enlace; son los mismos SVG para todos los paquetes.
// Un botón que falta (paquete sin repo o sin web) se rellena con un hueco transparente
// para que los botones de la segunda tarjeta sigan alineados con ella.
const BUTTON_W = '15.9%';
const themed = (path, alt) =>
  `<picture><source media="(prefers-color-scheme: dark)" srcset="${path}-dark.svg">` +
  `<img src="${path}-light.svg" alt="${esc(alt)}" width="${BUTTON_W}"></picture>`;
const button = (kind, href, alt) => `<a href="${esc(href)}" target="_blank">${themed(`img/buttons/${kind}`, alt)}</a>`;
const gap = `<img src="img/buttons/empty.svg" alt="" width="${BUTTON_W}">`;

const buttons = (pkg) =>
  [
    pkg.repo ? button('github', `https://github.com/${pkg.repo}`, `${pkg.name} on GitHub`) : gap,
    button('npm', `https://www.npmjs.com/package/${pkg.name}`, `${pkg.name} on npm`),
    pkg.homepage ? button('website', pkg.homepage, `Website of ${pkg.name}`) : gap,
  ].join(' ');

const rows = [];
for (let i = 0; i < pkgs.length; i += 2) {
  const pair = pkgs.slice(i, i + 2);
  rows.push(['<p>', ...pair.map((p) => `  ${picture(p)}`), '  <br>', ...pair.map((p) => `  ${buttons(p)}`), '</p>'].join('\n'));
}
const cards = rows.join('\n\n');
const readme = await readFile(README, 'utf8');
const block = /<!-- npm-cards:start -->[\s\S]*?<!-- npm-cards:end -->/;
if (!block.test(readme)) throw new Error('README sin marcadores npm-cards');
await writeFile(README, readme.replace(block, `<!-- npm-cards:start -->\n${cards}\n<!-- npm-cards:end -->`));
console.log(pkgs.map((p) => `${p.name}  ★${compact(p.stars)}  ↓${compact(p.downloads)}`).join('\n'));
