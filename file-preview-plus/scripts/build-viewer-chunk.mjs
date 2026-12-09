/**
 * Turn the prebuilt viewer ESM bundle into the DSH-native async chunk the
 * Client module loads with `require.async('./client.viewer.js')`.
 *
 * The module system loads a package-local chunk as a classic script that
 * registers `{ id, chunk, factory }` with `window.__ModuleLoader__`, and it
 * deliberately accepts self-contained chunks only: a chunk cannot import, and
 * it cannot `export`. So the two ESM facts this bundle carries have to be
 * rewritten before it can ship as `client.viewer.js`:
 *
 * - The trailing `export{ local as name, ... }` becomes the factory's return
 *   value, which is exactly what `require.async` resolves to.
 * - `import.meta.resolve` becomes `undefined`. A classic script cannot parse
 *   `import.meta` at all, and the one caller (`Jge`) treats a missing resolve
 *   as "no URL" and falls through to its own `catch` — which is what a browser
 *   without `import.meta.resolve` already does, and what a bare specifier
 *   already does inside an ES module. The rewrite therefore keeps behaviour.
 *
 * Everything else stays byte-for-byte, license notices included, with the
 * exceptions spelled out below: the viewer's optional renderers and the
 * CommonJS loader helper. Both are dead paths in a page — the optional
 * packages are not bundled and no ambient `require` exists — so each is
 * replaced by the same refusal it already produced. That also leaves the
 * chunk with nothing a distribution check would have to place.
 *
 * The factory therefore takes no parameters: the chunk never asks the module
 * system for anything.
 *
 * Run `node scripts/build-viewer-chunk.mjs` after replacing `vendor/viewer.js`.
 */
import { readFileSync, writeFileSync } from 'node:fs'

/** Package id the chunk registers under; must equal `dsh.client` bundle id. */
const PACKAGE = '@local/file-preview-plus'

/** Chunk file name; the module system requires `client.<name>.js`. */
const CHUNK = 'client.viewer.js'

const sourcePath = new URL('../vendor/viewer.js', import.meta.url)
const targetPath = new URL(`../${CHUNK}`, import.meta.url)

const source = readFileSync(sourcePath, 'utf8')

// ---- find the one export statement -----------------------------------------

const EXPORT = /\bexport\s*\{([^}]*)\}\s*;?/gu
const found = [...source.matchAll(EXPORT)]
if (found.length !== 1) {
  throw new Error(`expected exactly one export statement, found ${found.length}`)
}
const [statement] = found
const body = source.slice(0, statement.index) + source.slice(statement.index + statement[0].length)
const trailer = source.slice(statement.index + statement[0].length)

/** `local as name` pairs, in declaration order. */
const exported = statement[1].split(',').map(part => part.trim()).filter(part => part !== '').map((part) => {
  const [local = '', name] = part.split(/\s+as\s+/u)
  if (local === '') throw new Error(`unparsable export entry ${JSON.stringify(part)}`)
  return [name?.trim() || local, local]
})
if (exported.length === 0) throw new Error('the export statement names nothing')

// ---- rewrite what a classic script cannot carry ----------------------------

const META_RESOLVE = 'import.meta.resolve'
let rewritten = body.split(META_RESOLVE).join('undefined')
if (rewritten.includes('import.meta')) {
  throw new Error('the bundle still mentions import.meta outside the one rewritten call')
}
if (/\bexport\s*[{(]/u.test(rewritten) || /\bexport\s+(?:default|const|let|var|function|class|async)\b/u.test(rewritten)) {
  throw new Error('the bundle body still carries an export statement')
}

/**
 * Turn `import("bare-specifier")` into an immediately rejected promise.
 *
 * These are the viewer's *optional* renderers (`utif` for TIFF inside a
 * presentation, `emf-converter` for metafiles, `pdfjs-dist` for the PDF plugin
 * this deployment never enables). None of them is bundled, none is on the
 * module table, and a bare specifier cannot resolve in a page with no import
 * map — so the call already answered a rejected promise, which every caller
 * either catches and falls back from or lets propagate. Spelling the rejection
 * out keeps that exact answer while leaving no native dynamic import for a
 * distribution check to be unable to place.
 */
const BARE_IMPORT = /\bimport\(\s*(["'])([^"'\n]+)\1\s*\)/gu
let neutralized = 0
rewritten = rewritten.replace(BARE_IMPORT, (match, _quote, specifier) => {
  if (/^[./]/u.test(specifier) || /^[A-Za-z][A-Za-z\d+.-]*:/u.test(specifier)) return match
  neutralized += 1
  // Single-quoted so the specifier keeps its readable quotes in the output.
  const message = `the optional module "${specifier}" is not bundled`
  return `Promise.reject(new Error('${message.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'))`
})

/**
 * The last dynamic import is not code: it is the source of the PDF worker.
 *
 * The bundle builds that worker as a string and hands it to `new Worker(blob)`.
 * The URL it imports comes from the host application's `pdfjs` option, which
 * this package never passes, so the worker is never constructed — and if it
 * were, a bare worker has no import map to resolve a bare specifier against.
 * Saying so keeps the worker valid JavaScript while leaving no native dynamic
 * import in the shipped bytes.
 */
const WORKER_IMPORT = 'pdfjsLib = await import(pdfjsUrl);'
const WORKER_REFUSAL = "pdfjsLib = await Promise.reject(new Error('the pdf.js renderer is not bundled with this preview'));"
let workerNeutralized = 0
if (rewritten.includes(WORKER_IMPORT)) {
  workerNeutralized = 1
  rewritten = rewritten.split(WORKER_IMPORT).join(WORKER_REFUSAL)
}

/**
 * Drop every reference to a CommonJS module loader.
 *
 * esbuild prepends a `__require` helper to any bundle that keeps CJS interop:
 *
 *     var x = (e => typeof require < "u" ? require
 *       : typeof Proxy < "u"
 *         ? new Proxy(e, { get: (t, r) => (typeof require < "u" ? require : t)[r] })
 *         : e)(function (e) {
 *           if (typeof require < "u") return require.apply(this, arguments)
 *           throw Error('Dynamic require of "' + e + '" is not supported')
 *         })
 *
 * Nothing in the page defines `require`, so the helper already resolves to its
 * own throwing fallback and both `typeof require` probes are false. But the
 * helper *reads a loader as data* and calls it through `apply`, which is
 * exactly what a distribution check must refuse: it cannot tell whether the
 * chunk is loading something it should not. It is right to refuse here —
 * nothing in this chunk loads a module at runtime.
 *
 * Rewriting the helper to only its fallback keeps the one behaviour that can
 * happen (`x(name)` throws) and removes every loader reference. The patterns
 * match esbuild's own output; if a viewer upgrade changes that shape the
 * assertion at the end fails the build instead of quietly shipping a chunk
 * that regains a loader call.
 */
const PROXY_SHIM = /typeof require\s*(?:<\s*"u"|!==?\s*"undefined")\s*\?\s*require\s*:\s*typeof Proxy\s*(?:<\s*"u"|!==?\s*"undefined")\s*\?\s*new Proxy\(\s*(\w+)\s*,\s*\{\s*get\s*:\s*\(\s*(\w+)\s*,\s*(\w+)\s*\)\s*=>\s*\(\s*typeof require\s*(?:<\s*"u"|!==?\s*"undefined")\s*\?\s*require\s*:\s*\2\s*\)\s*\[\s*\3\s*\]\s*\}\s*\)\s*:\s*\1/gu
const REQUIRE_GUARD = /if\s*\(\s*typeof require\s*(?:<\s*"u"|!==?\s*"undefined")\s*\)\s*return require\.apply\(\s*this\s*,\s*arguments\s*\)\s*;?/gu

let shims = 0
rewritten = rewritten.replace(PROXY_SHIM, (_match, fallback) => {
  shims += 1
  return fallback
})
rewritten = rewritten.replace(REQUIRE_GUARD, () => {
  shims += 1
  return ''
})
// Keep the fallback's error readable without the loader's name in the bytes.
rewritten = rewritten.split('Dynamic require of').join('Dynamic loading of')
// The rewritten helper is now `(fallback => fallback)(fn)`; collapse it so the
// chunk reads as the plain function it has become.
rewritten = rewritten.replace(/\((\w+)=>\1\)\(/gu, '(')

const returns = `return{${exported.map(([name, local]) => `${name}:${local}`).join(',')}};\n`

const script = [
  `// Generated by scripts/build-viewer-chunk.mjs from vendor/viewer.js — do not edit.`,
  `// Stylesheet: vendor/viewer.css, served by the Host half.`,
  `window.__ModuleLoader__.load({id:\`${PACKAGE}\`,chunk:\`${CHUNK}\`,factory:()=>{`,
  // The bundle was authored as strict-mode ESM; a classic script is sloppy by default.
  `'use strict';`,
  rewritten.endsWith('\n') ? rewritten : `${rewritten}\n`,
  returns,
  `}});`,
  trailer.startsWith('\n') ? trailer.slice(1) : trailer,
].join('\n')

// ---- refuse to ship something a browser cannot parse -----------------------

try {
  // A classic script body and a function body reject the same syntax: import
  // and export declarations, `import.meta`, and a bare `await`.
  new Function(script)
} catch (error) {
  throw new Error(`the generated chunk is not parseable as a classic script: ${error.message}`, { cause: error })
}

// Every native dynamic import and every loader reference must be gone: a
// self-contained chunk needs neither, and a distribution check refuses both.
const leftoverImports = [...script.matchAll(/\bimport\s*\(/gu)]
if (leftoverImports.length !== 0) {
  const at = leftoverImports.map(match => JSON.stringify(script.slice(match.index - 60, match.index + 60)))
  throw new Error(`the chunk still carries ${leftoverImports.length} native dynamic import(s): ${at.join(' | ')}`)
}
const leftoverLoaders = [...script.matchAll(/\brequire\b/gu)]
if (leftoverLoaders.length !== 0) {
  const at = leftoverLoaders.map(match => JSON.stringify(script.slice(match.index - 60, match.index + 60)))
  throw new Error(`the chunk still references a module loader ${leftoverLoaders.length} time(s): ${at.join(' | ')}`)
}

writeFileSync(targetPath, script)
console.log(`${CHUNK}: ${Buffer.byteLength(script)} bytes, exports ${exported.map(([name]) => name).join(', ')}, `
  + `neutralized ${neutralized} optional imports, ${workerNeutralized} worker import, ${shims} loader refs`)
