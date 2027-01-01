import test from 'node:test';
import assert from 'node:assert/strict';
import { splitBootCache } from './boot-cache.mjs';

function example() {
  const outputs = {};
  const pages = [
    'main/main-layout', 'auth/login/login', 'dashboard/dashboard', 'pedidos/pedidos',
    'pedidos/pedidos-data-warmup', 'pedidos/pedido-detalle', 'public/public-home',
  ];
  outputs['main-X.js'] = { entryPoint: 'src/main.ts' };
  pages.forEach((name, i) => {
    outputs['chunk-' + i + '.js'] = {
      entryPoint: 'src/app/features/' + name + '.ts',
      imports: [{path: 'chunk-shared.js', kind: 'import-statement'},
        {path: 'chunk-other.js', kind: 'dynamic-import'}],
    };
  });
  outputs['chunk-shared.js'] = {imports: [{path:'chunk-common.js', kind:'import-statement'}]};
  outputs['chunk-common.js'] = {};
  outputs['chunk-other.js'] = {};
  const urls = ['/index.html', '/styles.css', ...Object.keys(outputs).map(k => '/' + k)];
  return {outputs, manifest: {assetGroups: [{name: 'app', installMode: 'prefetch', urls}]}};
}

test('conserva dependencias transitivas, sin duplicar ni perder archivos', () => {
  const {manifest, outputs} = example();
  const original = [...manifest.assetGroups[0].urls];
  assert.equal(splitBootCache(manifest, outputs), 1);
  assert.deepEqual(manifest.assetGroups[1].urls, ['/chunk-other.js']);
  assert.equal(manifest.assetGroups[1].installMode, 'lazy');
  assert.deepEqual(manifest.assetGroups.flatMap(g => g.urls).sort(), original.sort());
  assert.equal(splitBootCache(manifest, outputs), 0);
});

test('detiene la compilación ante una dependencia sin precarga', () => {
  const {manifest, outputs} = example();
  delete outputs['chunk-common.js'];
  assert.throws(() => splitBootCache(manifest, outputs), /dependencia/);
});
