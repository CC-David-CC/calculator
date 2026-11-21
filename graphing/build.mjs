import { build } from 'esbuild';
import { mkdir, readFile, writeFile, copyFile, readdir } from 'node:fs/promises';

const shared = {
  bundle: true, format: 'esm', platform: 'browser', target: 'es2022',
  minify: true, legalComments: 'linked', logLevel: 'info',
};
await build({ ...shared, entryPoints: ['src/index.mjs'], outfile: 'index.mjs', loader: { '.css': 'text' } });
await build({ ...shared, format: 'iife', entryPoints: ['src/engine-worker.mjs'], outfile: 'engine-worker.mjs' });
await build({ ...shared, entryPoints: ['src/math-engine.mjs'], outfile: 'math.mjs' });
await writeFile('app.mjs', "export { mount } from './index.mjs';\n");

// Embed the same worker and interface in the directly openable edition.
// No module fetch, server or external font is needed for a file: launch.
const standalone = await build({
  ...shared, entryPoints: ['src/standalone.mjs'], write: false,
  loader: { '.css': 'text' }, legalComments: 'inline',
});
const template = await readFile('src/standalone.html', 'utf8');
const worker = await readFile('engine-worker.mjs', 'utf8');
const inlineScript = code => code.replace(/<\/script/gi, '<\\/script');
const scripts = [
  '<script type="application/octet-stream" id="math-worker">' + inlineScript(worker) + '</script>',
  '<script type="module">' + inlineScript(standalone.outputFiles[0].text) + '</script>',
];
await writeFile('index.html', template.replace('<!-- calculator-bundles -->', () => scripts.join('\n')));

await mkdir('licenses', { recursive: true });
const mathPackage = JSON.parse(await readFile('node_modules/mathjs/package.json', 'utf8'));
const packages = ['mathjs', 'plotly.js-basic-dist-min', ...Object.keys(mathPackage.dependencies)];
const entries = [];
for (const name of packages) {
  const directory = 'node_modules/' + name;
  const pkg = JSON.parse(await readFile(directory + '/package.json', 'utf8'));
  const slug = name.replaceAll('/', '-').replaceAll('@', '');
  entries.push(pkg.name + ' ' + pkg.version + ' — ' + pkg.license);
  for (const file of await readdir(directory)) {
    if (/^(?:licen[cs]e|notice|copying)(?:\..*)?$/i.test(file)) {
      await copyFile(directory + '/' + file, 'licenses/' + slug + '-' + file + '.txt');
    }
  }
}
// These packages keep their attribution in source comments or the README.
await copyFile('node_modules/seedrandom/README.md', 'licenses/seedrandom-README.md');
await copyFile('node_modules/javascript-natural-sort/naturalSort.js', 'licenses/javascript-natural-sort-source.js');
const seedSources = ['seedrandom.js', ...(await readdir('node_modules/seedrandom/lib'))
  .filter(name => name.endsWith('.js') && !name.endsWith('.min.js')).map(name => 'lib/' + name)];
const notices = [];
for (const file of seedSources) {
  const source = await readFile('node_modules/seedrandom/' + file, 'utf8');
  const header = source.match(/^(?:\s*\/\*[\s\S]*?\*\/|\s*\/\/[^\n]*(?:\n|$))+/)?.[0];
  if (header) notices.push(file + '\n' + header);
}
await writeFile('licenses/seedrandom-source-notices.txt', notices.join('\n\n') + '\n');
await writeFile('THIRD_PARTY_NOTICES.txt', [
  'This application bundles Math.js and Plotly.js with their runtime dependencies.',
  ...entries, '',
  'licenses/ retains upstream license texts, NOTICE files and source attributions.',
  'The bundled .LEGAL.txt sidecars retain additional notices supplied by dependencies.',
  'Source and lockfile are included so the bundles can be rebuilt.',
  'The uploaded Calculator source remains subject to its originating project’s license.',
].join('\n') + '\n');

