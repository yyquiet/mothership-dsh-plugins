/**
 * Host half of the file preview plugin: it publishes the viewer's stylesheet
 * under an authenticated route.
 *
 * The renderer itself is not here. It ships as the package-local async chunk
 * `client.viewer.js` beside the Client module, which is what the module system
 * wants: `require.async('./client.viewer.js')` fetches it at this package's
 * current revision, registers its factory, and materializes it, so the 2.6 MB
 * Office renderer is downloaded only by a page that actually opens a document
 * and never enters the boot bundle.
 *
 * The stylesheet has no such home — the module system loads modules, not
 * stylesheets — so this route keeps serving it. Every request passes the same
 * trust fence the rest of the app uses: the composition's `connection` service
 * decides whether the browser may read the route, so an unauthenticated or
 * cross-origin request is refused before any bytes are read.
 */
import { readFile } from 'node:fs/promises'
import { createEditingHandler } from './editing-host.mjs'

/** Route prefix owned by this plugin. */
const BASE = '/dsh-file-preview-plus'

/** Stylesheet this route publishes, with the media type it is served as. */
const STYLESHEET = { file: 'viewer.css', type: 'text/css; charset=utf-8' }

/** Cordis function-plugin name. */
export const name = 'file-preview-plus'

/** The route carrier and the trust fence guarding it. */
export const inject = ['webServer', 'connection']

/**
 * Register the asset route.
 * @param ctx - owning plugin context.
 */
export function apply(ctx) {
  // Read once per process: the bytes never change while the plugin is running,
  // and a rebuilt viewer restarts the plugin anyway.
  const cache = new Map()
  const editing = createEditingHandler(ctx)

  /** Answer an untrusted request; true when it was rejected. */
  const rejected = (req, res) => {
    const connection = ctx.get('connection')
    const rejection = connection === undefined ? undefined : connection.requestRejection(req)
    if (rejection === undefined) return false
    res.statusCode = rejection
    res.end()
    return true
  }

  /** Load one published file, reading it from disk at most once. */
  const assetOf = async (entry) => {
    const cached = cache.get(entry.file)
    if (cached !== undefined) return cached
    const bytes = await readFile(new URL(`./vendor/${entry.file}`, import.meta.url))
    cache.set(entry.file, bytes)
    return bytes
  }

  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: BASE,
    handler: async (req, res) => {
      if (rejected(req, res)) return
      const url = new URL(String(req.url), 'http://localhost')
      if (url.pathname === BASE + '/edit') {
        if (typeof ctx.get('connection')?.requestRejection !== 'function') { res.statusCode = 503; res.end(); return }
        await editing(req, res, url); return
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.statusCode = 405
        res.setHeader('allow', 'GET, HEAD')
        res.end()
        return
      }
      const path = new URL(String(req.url), 'http://localhost').pathname.slice(BASE.length)
      if (path !== '/viewer.css' && path !== '/editor.css') {
        res.statusCode = 404
        res.end()
        return
      }
      let bytes
      try {
        bytes = await assetOf(path === '/editor.css' ? { file: 'editor.css', type: 'text/css; charset=utf-8' } : STYLESHEET)
      } catch (error) {
        ctx.logger?.error?.(error)
        res.statusCode = 500
        res.end()
        return
      }
      res.statusCode = 200
      res.setHeader('content-type', STYLESHEET.type)
      res.setHeader('content-length', String(bytes.byteLength))
      // No store: a rebuilt stylesheet must reach the next page load immediately.
      res.setHeader('cache-control', 'no-store')
      res.setHeader('x-content-type-options', 'nosniff')
      if (req.method === 'HEAD') {
        res.end()
        return
      }
      res.end(bytes)
    },
  }), 'file-preview-plus: viewer assets')
}
