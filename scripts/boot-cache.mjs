import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Mantener la entrada y las rutas de trabajo principales disponibles para la
// próxima apertura. El resto conserva los hashes y se guarda al primer uso.
const roots = [
  'src/main.ts',
  'src/app/features/main/main-layout.ts',
  'src/app/features/auth/login/login.ts',
  'src/app/features/dashboard/dashboard.ts',
  'src/app/features/pedidos/pedidos.ts',
  'src/app/features/pedidos/pedidos-data-warmup.ts',
  'src/app/features/pedidos/pedido-detalle.ts',
  'src/app/features/public/public-home.ts',
];

export function splitBootCache(manifest, outputs) {
  const group = manifest.assetGroups.find(g => g.name === 'app');
  if (!group || manifest.assetGroups.some(g => g.name === 'on-demand-js')) return 0;
  const keep = new Set();
  function visit(file) {
    if (keep.has('/' + file)) return;
    if (!outputs[file] || !group.urls.includes('/' + file)) {
      throw new Error('Falta una dependencia de arranque en ngsw.json: ' + file);
    }
    keep.add('/' + file);
    for (const dep of outputs[file].imports || []) {
      if (!dep.external && dep.kind !== 'dynamic-import' && dep.path.endsWith('.js')) visit(dep.path);
    }
  }
  for (const root of roots) {
    const file = Object.keys(outputs).find(k => outputs[k].entryPoint === root);
    if (!file) throw new Error('Revisar la precarga de la ruta ' + root);
    visit(file);
  }
  const deferred = group.urls.filter(url => /^\/(chunk|worker)-[^/]+\.js$/.test(url) && !keep.has(url));
  if (!deferred.length) return 0;
  group.urls = group.urls.filter(url => !deferred.includes(url));
  manifest.assetGroups.push({
    ...group, name: 'on-demand-js', installMode: 'lazy', updateMode: 'lazy',
    urls: deferred, patterns: [],
  });
  return deferred.length;
}

export function optimizeBootCache(browser) {
  const path = join(browser, 'ngsw.json');
  if (!existsSync(path)) return;
  const manifest = JSON.parse(readFileSync(path, 'utf8'));
  const { outputs } = JSON.parse(readFileSync(join(browser, '..', 'stats.json'), 'utf8'));
  const count = splitBootCache(manifest, outputs);
  if (count) writeFileSync(path, JSON.stringify(manifest, null, 2) + '\n');
  console.log('Módulos de carga bajo demanda:', count);
}
