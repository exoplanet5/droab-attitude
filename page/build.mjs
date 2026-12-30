// Build the page: bundle page/src/js/app.js (esbuild, one IIFE, vendored three r170) and inline styles, data, stars and textures, so index.html is one file that opens from file://.
//   node page/build.mjs                              -> /index.html at the project root
//   node page/build.mjs --out /path/x.html           -> another file
//   node page/build.mjs --modules lanes,card [--out f]   use only these modules from page/src/js and the placeholders of page/src/js/stubs for the other ones
//                                                    (stage, attview, lanes, card, panels); without --out it goes to work/build/<names>.html, never to index.html.  "--modules none" = placeholders only
//   --debug                                          no minification
// esbuild comes from ~/ciscluar/cislunar-eye/node_modules, or $DROAB_ESBUILD.  Data: page/src/data/bundle.json (src/export_page.py).
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const MODULES = ['stage', 'attview', 'lanes', 'card', 'panels'];
const SRC = path.join(ROOT, 'page/src');

async function esbuild() {
  const p = process.env.DROAB_ESBUILD || path.join(os.homedir(), 'ciscluar/cislunar-eye/node_modules/esbuild/lib/main.js');
  if (!process.env.ESBUILD_BINARY_PATH) { const dir = path.join(path.dirname(p), '../../@esbuild'), bin = existsSync(dir) ? readdirSync(dir).map(d => path.join(dir, d, 'bin/esbuild')).find(existsSync) : null; if (bin) process.env.ESBUILD_BINARY_PATH = bin; }   // the native binary, whatever node's arch is
  return (await import(pathToFileURL(p).href)).build;
}

export async function buildPage({ out, modules = null, debug = false, quiet = false } = {}) {
  if (modules) { const bad = modules.filter(m => !MODULES.includes(m)); if (bad.length) throw new Error(`unknown module ${bad}; choose from ${MODULES}`); }
  out = path.resolve(out || (modules ? path.join(ROOT, 'work/build', `${modules.join('-') || 'stubs'}.html`) : path.join(ROOT, 'index.html')));
  const vendor = path.join(SRC, 'vendor/three'), js = path.join(SRC, 'js'), build = await esbuild();
  const result = await build({
    entryPoints: [path.join(js, 'app.js')], bundle: true, write: false, format: 'iife', target: ['es2022'], minify: !debug, sourcemap: debug ? 'inline' : false, legalComments: 'none', logLevel: 'error',
    plugins: [{ name: 'local', setup(b) {
      b.onResolve({ filter: /^three$/ }, () => ({ path: path.join(vendor, 'three.module.min.js') })); b.onResolve({ filter: /^three\/addons\// }, a => ({ path: path.join(vendor, a.path.slice(6)) }));
      if (modules) b.onResolve({ filter: new RegExp(`^\\./(${MODULES.join('|')})\\.js$`) }, a => { const m = a.path.slice(2, -3); return a.resolveDir === js && path.basename(a.importer) === 'app.js' && !modules.includes(m) ? { path: path.join(js, 'stubs', m + '.js') } : null; });
    } }],
  });
  const read = (p, enc) => readFile(path.join(SRC, p), enc), uri = async (p, mime) => `data:${mime};base64,${(await read(p)).toString('base64')}`, safe = t => t.replaceAll('<', '\\u003c');
  const [template, css, bundle, hip, ref, three, stars] = await Promise.all([read('index.template.html', 'utf8'), read('style.css', 'utf8'), read('data/bundle.json', 'utf8'), read('assets/hipparcos.json', 'utf8'), read('assets/stars.json', 'utf8'), read('vendor/three/LICENSE', 'utf8'), read('assets/STARDATA-LICENSE.txt', 'utf8')]);
  const more = await Promise.all(MODULES.filter(m => existsSync(path.join(SRC, 'css', m + '.css'))).map(m => read(`css/${m}.css`, 'utf8'))), h = JSON.parse(hip), r = JSON.parse(ref), built = JSON.parse(bundle).meta.built_utc;
  const fields = {
    CSS: [css, ...more].join('\n').replaceAll('</style', '<\\/style'), BUNDLE: safe(bundle), HIP: safe(JSON.stringify({ n: h.stars.n, stars: h.stars })), REF: safe(JSON.stringify({ lines: r.lines, names: r.names })), BUILT: built.slice(0, 10),
    EARTH: await uri('assets/earth_day_4k.webp', 'image/webp'), NIGHT: await uri('assets/earth_night_4k.webp', 'image/webp'), MOON: await uri('assets/moon_2k.webp', 'image/webp'),
    APP: `/* DRO-A/B attitude history. Illustration: Mickey\nthree.js r170\n${three}\nStar data\n${stars}*/\n`.replaceAll('</script', '') + result.outputFiles[0].text.replaceAll('</script', '<\\/script'),
  };
  const html = template.replace(/\{\{([A-Z_]+)\}\}/g, (_, k) => { if (!(k in fields)) throw new Error(`unknown field ${k}`); return fields[k]; });
  await mkdir(path.dirname(out), { recursive: true }); await writeFile(out, html); if (!quiet) console.log(`built ${out}: ${(Buffer.byteLength(html) / 1048576).toFixed(2)} MiB${modules ? ` (modules: ${modules.join(', ') || 'none'}, the rest placeholders)` : ''}`); return out;
}

export function args(argv = process.argv.slice(2)) {      // --name value | --flag; values never start with --
  const o = { _: [] }; for (let i = 0; i < argv.length; i++) { const a = argv[i]; if (!a.startsWith('--')) o._.push(a); else if (argv[i + 1] !== undefined && !argv[i + 1].startsWith('--')) o[a.slice(2)] = argv[++i]; else o[a.slice(2)] = true; } return o;
}
export const moduleList = v => v === undefined ? null : v === true || v === 'none' ? [] : v.split(',').map(s => s.trim()).filter(Boolean);
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) { const a = args(); await buildPage({ out: a.out, modules: moduleList(a.modules), debug: !!a.debug }); }
