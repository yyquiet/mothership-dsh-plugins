import { createHash } from 'node:crypto'

const MEDIA = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
const MAX_IMAGE_BYTES = 20 * 1024 * 1024

function encodedImage(mediaType, data) {
  if (!MEDIA.has(mediaType) || typeof data !== 'string' || !data.length ||
      data.length > Math.ceil(MAX_IMAGE_BYTES / 3) * 4 || data.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) {
    throw new Error('Peri 图片必须是受支持格式的有界 base64 数据。')
  }
  const bytes = Buffer.from(data, 'base64')
  if (bytes.length > MAX_IMAGE_BYTES || bytes.toString('base64') !== data) throw new Error('Peri 图片编码无效。')
  return bytes
}

/** Per-session bridge. Only inline bytes cross ACP; references never become paths or URLs. */
export function createImageBridge(attachments) {
  const known = new Map()
  const key = (mediaType, bytes) => mediaType + ':' + createHash('sha256').update(bytes).digest('hex')
  return {
    async prompt(messages, signal) {
      const prompt = []
      for (const message of messages) for (const block of message.content) {
        signal?.throwIfAborted()
        if (block.type === 'text') {
          if (block.text) prompt.push({ type: 'text', text: block.text })
        } else if (block.type === 'image' && block.attachment && !block.offloaded) {
          if (!attachments) throw new Error('DSH 图片附件服务不可用。')
          const stored = await attachments.readImage(block.attachment, signal)
          const data = Buffer.from(stored.data).toString('base64')
          const bytes = encodedImage(stored.ref.mediaType, data)
          known.set(key(stored.ref.mediaType, bytes), stored.ref)
          prompt.push({ type: 'image', mimeType: stored.ref.mediaType, data })
        } else throw new Error('Peri 当前支持文本和图片输入；不支持此附件类型。')
      }
      if (!prompt.length) throw new Error('请输入要发送给 Peri 的文本或图片。')
      return prompt
    },
    async content(content, signal) {
      if (content == null) return []
      if (typeof content === 'string') return content ? [{ type: 'text', text: content }] : []
      if (!Array.isArray(content)) throw new Error('Peri 消息内容无效。')
      const blocks = []
      for (const part of content) {
        signal?.throwIfAborted()
        if (part?.type === 'text' && typeof part.text === 'string') {
          blocks.push({ type: 'text', text: part.text })
          continue
        }
        const match = part?.type === 'image_url' && typeof part.image_url?.url === 'string' &&
          /^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(part.image_url.url)
        if (!match) throw new Error('Peri 图片仅接受内联 data URL；不读取远程或本地路径。')
        const [, mediaType, data] = match
        const bytes = encodedImage(mediaType, data)
        const digest = key(mediaType, bytes)
        let attachment = known.get(digest)
        if (!attachment) {
          if (!attachments) throw new Error('DSH 图片附件服务不可用。')
          // The attachment service verifies the actual raster and applies deployment limits.
          attachment = await attachments.saveImage({ mediaType, data: bytes })
          known.set(digest, attachment)
        }
        blocks.push({ type: 'image', attachment })
      }
      return blocks
    },
  }
}
