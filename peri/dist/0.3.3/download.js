import { open } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'

const maxArchiveBytes = 128 * 1024 * 1024
const retryDelays = [500, 1000, 2000]
const transient = new Set([408, 429, 500, 502, 503, 504])

function diagnostic(error) {
  const code = error?.cause?.code ?? error?.code
  return typeof code === 'string' && /^[A-Z0-9_]{1,48}$/.test(code) ? '（' + code + '）' : ''
}

function writeFailure(error) {
  throw new Error('无法写入 Peri 发布包' + diagnostic(error) + '。请检查 DSH Host 状态目录权限和剩余空间。', { cause: error })
}

function resumeRange(response, offset, previousTotal) {
  const match = /^bytes (\d+)-(\d+)\/(\d+)$/i.exec(response.headers.get('content-range') ?? '')
  if (!match) return
  const [start, end, total] = match.slice(1).map(Number)
  if (start !== offset || end < start || end >= total || (previousTotal != null && total !== previousTotal)) return
  return { end: end + 1, total }
}

// A single Host installation owns this private temporary file and deadline.
// Only advance the Range offset after the file write has completed.
export async function downloadArchive(download, path) {
  const signal = AbortSignal.timeout(300_000)
  // Windows append-only handles cannot truncate a partial download.
  const file = await open(path, 'wx', 0o600).catch(writeFailure)
  let offset = 0
  let total
  let failure
  try {
    for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
      if (attempt) {
        await delay(retryDelays[attempt - 1], undefined, { signal }).catch(error => {
          if (!signal.aborted) throw error
        })
      }
      if (signal.aborted) break
      // Node fetch already requests identity encoding when Range is present.
      const headers = offset ? { Range: 'bytes=' + offset + '-' } : { 'Accept-Encoding': 'identity' }
      let response
      try {
        response = await download({ headers, signal })
      } catch (error) {
        failure = '无法连接 Peri 下载镜像' + diagnostic(error)
        continue
      }

      const range = response.status === 206 ? resumeRange(response, offset, total) : undefined
      if ((response.status === 416 && offset) || (response.status === 206 && !range)) {
        await response.body?.cancel().catch(() => {})
        // A stale or misaligned range must never be spliced into the archive.
        offset = 0
        total = undefined
        failure = 'Peri 下载镜像返回的续传范围无效'
        continue
      }
      if (![200, 206].includes(response.status) || !response.body) {
        await response.body?.cancel().catch(() => {})
        failure = 'Peri 下载镜像返回 HTTP ' + response.status
        if (transient.has(response.status)) continue
        throw new Error(failure + '。请检查 DSH_PERI_DOWNLOAD_BASE_URL。')
      }

      const reader = response.body.getReader()
      try {
        if (!range || !offset) {
          // The exclusive file starts empty. Only retries may have an old tail.
          if (attempt > 0) await file.truncate(0).catch(writeFailure)
          offset = 0
        }
        const length = response.headers.get('content-length')
        total = range ? range.total : length === null ? undefined : Number(length)
        const end = range ? range.end : total
        if (total > maxArchiveBytes) throw new Error('Peri 发布包超过大小限制。')
        failure = 'Peri 发布包下载不完整'
        while (true) {
          let chunk
          try {
            chunk = await reader.read()
          } catch (error) {
            failure = 'Peri 发布包下载连接中断' + diagnostic(error)
            break
          }
          if (chunk.done) {
            if (total == null || offset === total) return
            break
          }
          const chunkStart = offset
          const next = chunkStart + chunk.value.byteLength
          if (next > maxArchiveBytes) throw new Error('Peri 发布包超过大小限制。')
          if (end != null && next > end) throw new Error('Peri 下载镜像返回的数据超过声明的范围。')
          // Truncation does not reset the file position. Use the confirmed byte
          // offset for both restarts and resumed writes, including short writes.
          while (offset < next) {
            const { bytesWritten } = await file.write(chunk.value, offset - chunkStart, next - offset, offset)
              .catch(writeFailure)
            if (!bytesWritten) writeFailure(new Error('No write progress'))
            offset += bytesWritten
          }
        }
      } finally {
        await reader.cancel().catch(() => {})
        reader.releaseLock()
      }
    }
    if (signal.aborted) throw new Error('Peri 发布包下载超过 5 分钟，已接收 ' + offset + ' 字节。请检查镜像连接。')
    throw new Error(failure + '，已重试 ' + retryDelays.length + ' 次，已接收 ' + offset + ' 字节。请检查镜像连接。')
  } finally {
    await file.close().catch(writeFailure)
  }
}
