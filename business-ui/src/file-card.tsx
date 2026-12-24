import { Button } from './basic'
import React from 'react'

export type FileCategory = 'doc' | 'tabular' | 'slide' | 'image' | 'audio' | 'video' | 'archive' | 'code' | 'generic'

const CATEGORIES: readonly { kind: FileCategory; exts: readonly string[] }[] = [
  { kind: 'tabular', exts: ['csv', 'ods', 'tsv', 'xls', 'xlsx'] },
  { kind: 'doc', exts: ['doc', 'docx', 'md', 'odt', 'pdf', 'rtf', 'txt'] },
  { kind: 'slide', exts: ['odp', 'ppt', 'pptx'] },
  { kind: 'image', exts: ['avif', 'bmp', 'gif', 'heic', 'jpeg', 'jpg', 'png', 'svg', 'webp'] },
  { kind: 'audio', exts: ['aac', 'flac', 'm4a', 'mp3', 'ogg', 'wav'] },
  { kind: 'video', exts: ['avi', 'mkv', 'mov', 'mp4', 'webm'] },
  { kind: 'archive', exts: ['7z', 'gz', 'rar', 'tar', 'zip'] },
  { kind: 'code', exts: ['c', 'cpp', 'css', 'go', 'h', 'html', 'java', 'js', 'json', 'jsx', 'mjs', 'py', 'rs', 'sh', 'sql', 'ts', 'tsx', 'xml', 'yaml', 'yml'] },
]

export function fileCategory(path: string): FileCategory {
  const base = path.split(/[\\/]/).pop() ?? path
  const dot = base.lastIndexOf('.')
  if (dot <= 0) return 'generic'
  const ext = base.slice(dot + 1).toLowerCase()
  return CATEGORIES.find(c => c.exts.includes(ext))?.kind ?? 'generic'
}

function FileIcon({ kind }: { kind: FileCategory }) {
  const common = { width: 17, height: 17, viewBox: '0 0 20 20', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true as const }
  switch (kind) {
    case 'image':
      return <svg {...common}><rect x="2.5" y="3.5" width="15" height="13" rx="2"/><circle cx="7" cy="8" r="1.4"/><path d="M3 14.5l4-4 2.8 2.8 3.6-4.5 3.6 4.5"/></svg>
    case 'tabular':
      return <svg {...common}><path d="M5 2.5h7l4 4V17a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V3.5a1 1 0 0 1 1-1Z"/><path d="M12 2.5V7h4M7 11h6M7 14h6M10 11v3"/></svg>
    case 'doc':
      return <svg {...common}><path d="M5 2.5h7l3.5 3.5v11.5h-10.5zM12 2.5v3.5h3.5M7.5 10h5M7.5 13.5h4"/></svg>
    case 'slide':
      return <svg {...common}><rect x="2.5" y="3.5" width="15" height="10.5" rx="2"/><path d="M10 14v3.5M6.5 17.5h7M6.5 8.5h4M6.5 11h7"/></svg>
    case 'audio':
      return <svg {...common}><path d="M8.5 14V5.5l7.5-1.8v8.5"/><circle cx="6.2" cy="14.5" r="2.2"/><circle cx="13.8" cy="12.7" r="2.2"/></svg>
    case 'video':
      return <svg {...common}><rect x="2.5" y="4" width="15" height="12" rx="2"/><path d="M8.5 7.5 13 10l-4.5 2.5z" fill="currentColor" stroke="none"/></svg>
    case 'archive':
      return <svg {...common}><rect x="3" y="3" width="14" height="14" rx="2"/><path d="M10 3v14M8.5 6h3M8.5 9h3M8.5 12h3"/></svg>
    case 'code':
      return <svg {...common}><path d="m7 6.5-3.5 3.5L7 13.5M13 6.5l3.5 3.5-3.5 3.5M11 4.5l-2 11"/></svg>
    default:
      return <svg {...common}><path d="M5 2.5h7l3.5 3.5v11.5h-10.5zM12 2.5v3.5h3.5"/></svg>
  }
}

export function FileCard({ path, openFile }: { path: string; openFile(path: string): void }) {
  const kind = fileCategory(path)
  const image = kind === 'image'
  const slash = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  const name = slash >= 0 ? path.slice(slash + 1) : path
  return <Button className="bui-file" data-business-card={image ? 'image-file' : 'file'} data-file-kind={kind} type="button" title={path} onClick={() => openFile(path)}>
    <span className="bui-file-icon" data-file-kind={kind}><FileIcon kind={kind} /></span>
    <span className="bui-file-body">
      <bdi className="bui-file-name">{name || path}</bdi>
      {slash >= 0 && <bdi className="bui-file-path">{path}</bdi>}
    </span>
    <small className="bui-file-action">{image ? '预览图片' : '打开文件'}</small>
  </Button>
}
