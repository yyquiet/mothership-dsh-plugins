import React from 'react'
import { Primitive } from '@radix-ui/react-primitive'

export const Button = Primitive.button
export function Input({ className = 'bui-input', ...props }: React.ComponentProps<'input'>) {
  return <Primitive.input className={className} {...props} />
}

export const Label = Primitive.label

export function Textarea({ className = 'bui-input', ...props }: React.ComponentProps<'textarea'>) {
  return <textarea className={className} {...props} />
}

export function NoticePill({ error, children }: { error?: boolean; children: React.ReactNode }) {
  return <Primitive.span role="status" className="bui-notice" data-tone={error ? 'error' : 'neutral'}>
    {error && <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
      <circle cx="8" cy="8" r="6.2"/><path d="M8 5v3.5M8 11h.01"/>
    </svg>}
    <span>{children}</span>
  </Primitive.span>
}
