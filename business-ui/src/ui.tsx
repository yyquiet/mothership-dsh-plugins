import { Button as BaseButton } from './basic';
import { controls as baseControls, Modal } from './controls';
import { observeInput, useCompactNavigation } from './adaptive';
import React, { Component, Suspense, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import type { CardProps, EngineAPI, ViewHandle, ViewProps } from './contract';
import type { Contents } from './contents';
import { dataCardStyle } from './data-card-style';
import { Engine, Instance } from './core';
import type { Position, Registration } from './core';

export const TranscriptLifetime = React.createContext<React.RefObject<boolean> | undefined>(undefined);

const css = `
${dataCardStyle}
.bui-turn,.bui-user,.bui-progress,.bui-side,.bui-full,.bui-viewer,.bui-card,.bui-options,.bui-popover,.bui-modal{
  --bui-bg:light-dark(#fff,#171c26);
  --bui-layer-1:light-dark(#f8f9fb,#1d2330);
  --bui-layer-2:light-dark(#f1f3f7,#242b3a);
  --bui-hover:light-dark(rgba(15,23,42,.045),rgba(255,255,255,.055));
  --bui-ink:light-dark(#141820,#edf1f7);
  --bui-muted:light-dark(#566175,#a4afc1);
  --bui-subtle:light-dark(#647187,#98a4b8);
  --bui-border-1:light-dark(#eef0f4,#212836);
  --bui-border-2:light-dark(#e2e6ee,#2a3344);
  --bui-border-3:light-dark(#cfd6e3,#3b475d);
  --bui-brand:light-dark(#1d55c6,#80afff);
  --bui-brand-soft:color-mix(in srgb,var(--bui-brand) 10%,transparent);
  --bui-brand-border:color-mix(in srgb,var(--bui-brand) 30%,transparent);
  --bui-success:light-dark(#157a4b,#48c98a);
  --bui-success-soft:color-mix(in srgb,var(--bui-success) 11%,transparent);
  --bui-success-border:color-mix(in srgb,var(--bui-success) 30%,transparent);
  --bui-warn:light-dark(#955506,#ebb555);
  --bui-warn-soft:color-mix(in srgb,var(--bui-warn) 12%,transparent);
  --bui-warn-border:color-mix(in srgb,var(--bui-warn) 32%,transparent);
  --bui-danger:light-dark(#b82b36,#fa8189);
  --bui-danger-soft:color-mix(in srgb,var(--bui-danger) 11%,transparent);
  --bui-danger-border:color-mix(in srgb,var(--bui-danger) 30%,transparent);
  --bui-shadow-xs:0 1px 2px light-dark(rgba(15,23,42,.04),rgba(0,0,0,.28));
  --bui-r-card:11px;--bui-r-panel:8px;--bui-r-ctrl:6px;--bui-r-tag:5px;
  --bui-mono:ui-monospace,'SFMono-Regular',Menlo,Consolas,monospace
}
.bui-turn,.bui-turn *,.bui-user,.bui-user *,.bui-side,.bui-side *,.bui-full,.bui-full *,.bui-viewer,.bui-viewer *,.bui-card,.bui-card *{box-sizing:border-box}
.bui-mode,.bui-copy button{display:inline-flex;align-items:center;gap:5px;cursor:pointer;font:inherit;font-size:13px;line-height:1.45;border:0;border-radius:6px;min-height:32px;padding:4px 8px;background:transparent;color:var(--dsw-alias-label-secondary,inherit);transition:background-color 130ms,color 130ms}
.bui-mode{white-space:nowrap;font-weight:500}.bui-mode[aria-pressed=true]{color:var(--dsw-alias-state-business-primary,inherit);background:var(--dsw-alias-interactive-bg-hover,#8881)}
.bui-mode:hover,.bui-copy button:not(:disabled):hover{background:var(--dsw-alias-interactive-bg-hover,#8882);color:var(--dsw-alias-label-primary,inherit)}
.bui-mode:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,light-dark(#1d55c6,#6397f7));outline-offset:2px}
.bui-copy button:disabled{opacity:.45;cursor:not-allowed}
.bui-turn{container-type:inline-size;max-width:100%;min-width:0;overflow-wrap:anywhere;line-height:1.65;color:var(--bui-ink)}.bui-turn:empty,.bui-turn>div:empty{display:none}
.bui-user{display:flex;flex-direction:column;align-items:flex-end;gap:4px;margin:14px 0}.bui-user small,.bui-copy{color:var(--bui-muted);font-size:12.5px}

/* Typing dots & staged reply progress */
.bui-progress{display:inline-flex;align-items:center;gap:8px;margin:8px 0;padding:6px 12px;border-radius:999px;border:1px solid var(--bui-border-1);background:var(--bui-layer-1);color:var(--bui-muted);font-size:12.5px;line-height:1.4}
.bui-progress[data-waiting]{border-color:var(--bui-brand-border);background:var(--bui-brand-soft);color:var(--bui-brand);font-weight:500}
.bui-progress[data-stage=slow],.bui-progress[data-stage=long]{border-color:var(--bui-warn-border);background:var(--bui-warn-soft);color:var(--bui-warn)}
.bui-typing-dots{display:inline-flex;align-items:center;gap:4px;color:var(--bui-brand);flex:none}
.bui-typing-dots i{width:5.5px;height:5.5px;border-radius:50%;background:currentColor;opacity:.45}
@media (prefers-reduced-motion:no-preference){
  .bui-typing-dots i{animation:bui-typing 1.2s ease-in-out infinite}
  .bui-typing-dots i:nth-of-type(2){animation-delay:160ms}
  .bui-typing-dots i:nth-of-type(3){animation-delay:320ms}
}
@keyframes bui-typing{0%,60%,100%{opacity:.35;transform:translateY(0)}30%{opacity:1;transform:translateY(-2.5px)}}

/* Pure-text assistant message bubble & mixed answer flow */
.bui-answer{min-width:0;margin:10px 0;box-sizing:border-box}.bui-message-body{min-width:0}.bui-message-body>div+div{margin-block-start:10px}
.bui-assistant-icon{display:none}
.bui-answer:not(:has([data-business-card])){display:grid;grid-template-columns:24px minmax(0,1fr) auto;align-items:start;gap:10px;width:fit-content;max-width:100%;padding:12px 12px 12px 14px;border:1px solid var(--bui-border-2);border-radius:12px;background:var(--bui-bg);color:var(--bui-ink);box-shadow:var(--bui-shadow-xs)}
.bui-answer:not(:has([data-business-card]))>.bui-assistant-icon{display:grid;place-items:center;inline-size:24px;block-size:24px;border-radius:7px;color:var(--bui-brand);background:var(--bui-brand-soft)}
.bui-copy{position:relative;display:flex;inline-size:fit-content;margin-inline-start:auto}.bui-copy button{width:30px;min-height:28px;padding:0;justify-content:center;touch-action:manipulation}.bui-copy.bui-copy-labeled button{width:auto;padding:4px 8px}.bui-copy button:focus-visible{outline:2px solid var(--bui-brand);outline-offset:1px}.bui-answer:not(:has([data-business-card]))>.bui-copy{margin:-3px -4px -3px 0}
.bui-copy [role=status]:not(:empty){position:absolute;z-index:2;inset-inline-end:0;bottom:calc(100% + 4px);padding:2px 8px;white-space:nowrap;border-radius:5px;background:var(--bui-ink);color:var(--bui-bg);font-size:11.5px;pointer-events:none}

/* Process metadata never counts as a second message component. */
.bui-process{margin:8px 0;font-size:12.5px;color:var(--bui-muted);--step-color:var(--bui-success)}
.bui-process[data-tone=running]{--step-color:var(--bui-brand)}
.bui-process[data-tone=error]{--step-color:var(--bui-danger)}
.bui-process .bui-disclosure{background:none;border:0;font:inherit;color:inherit;display:flex;align-items:center;gap:8px;cursor:pointer;list-style:none;width:fit-content;min-height:30px;padding:3px 8px;border-radius:6px}
.bui-process .bui-disclosure::before{content:'';inline-size:6px;block-size:6px;border-right:1.5px solid;border-bottom:1.5px solid;transform:rotate(-45deg)}
.bui-process .bui-disclosure[data-state=open]::before{transform:rotate(45deg)}
.bui-process .bui-disclosure::after{content:'';background:var(--step-color);width:7px;height:7px;border-radius:50%;order:-1}
.bui-process .bui-disclosure:hover{background:var(--bui-hover);color:var(--bui-ink)}
.bui-process .bui-disclosure:focus-visible{outline:2px solid var(--bui-brand);outline-offset:1px}
.bui-process ol{margin:4px 0 0 11px;padding:0 0 0 14px;border-inline-start:1px solid var(--bui-border-2)}
.bui-process li{display:flex;gap:10px;align-items:center;padding:3px 0}
.bui-process li code{min-width:0;overflow-wrap:anywhere;color:var(--bui-ink);font:12px var(--bui-mono)}
.bui-process li :is(span,button){flex:none}
.bui-process li button{margin-inline-start:auto}

/* Only siblings at the message level count, not controls inside a single card. */
.bui-reply>div:empty{display:none}
.bui-reply:has(
  .bui-message-body>[data-business-card]:not(:only-child),
  .bui-message-body>div>[data-business-card]:not(:only-child),
  .bui-message-body>div:not(:only-child)>[data-business-card]
),
.bui-reply:has(>.bui-files, >[data-chat-flow-kind=tool-call]:not(:empty), .bui-message-body [data-business-card]):has(
  >:nth-child(2 of .bui-files, [data-chat-flow-kind=tool-call]:not(:empty), [data-chat-flow-kind=assistant-step]:not(:empty))
){
  min-width:0;margin:10px 0;padding:clamp(10px,2cqi,16px);border:1px solid var(--bui-border-2);border-radius:14px;background:var(--bui-bg);box-shadow:var(--bui-shadow-xs);
  & .bui-answer{display:block;width:auto;padding:0;border:0;border-radius:0;box-shadow:none;background:transparent}
  & .bui-assistant-icon{display:none}
  & .bui-answer>.bui-copy{margin:4px 0 0 auto}
  & .bui-files,& .bui-answer{margin-block:0}
  & .bui-process{margin:0 0 10px}
  & >div:not(:empty)~div:not(:empty){margin-block-start:12px}
  & :is(.bui-file,.bui-fields,.bui-card){box-shadow:none;border-radius:var(--bui-r-panel)}
  & :is(.bui-file,.bui-fields){background:var(--bui-layer-1)}
  & .bui-file:hover,& .bui-fields>div:hover{background:var(--bui-layer-2)}
  & .bui-fields dd code{background:var(--bui-bg)}
}

/* Basic Card 1: Information fields hairline grid */
.bui-fields{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));margin:10px 0;padding:0;border-radius:var(--bui-r-card);background:var(--bui-bg);border:1px solid var(--bui-border-2);box-shadow:var(--bui-shadow-xs);overflow:hidden}
.bui-fields[data-cols="2"]{grid-template-columns:repeat(2,minmax(0,1fr))}
.bui-fields>div{min-width:0;padding:11px 14px;display:flex;flex-direction:column;gap:3px;box-shadow:0 0 0 1px var(--bui-border-1);transition:background-color 130ms}
.bui-fields>div:hover{background:var(--bui-layer-1)}
.bui-fields dt{display:flex;align-items:center;justify-content:space-between;gap:4px;color:var(--bui-subtle);font-size:12px;font-weight:500;line-height:1.35}
.bui-fields .bui-copy{flex:none;margin:-4px -5px -4px 0}
.bui-fields .bui-copy button{width:26px;min-height:26px}
.bui-fields .bui-copy svg{width:14px;height:14px}
.bui-fields .bui-copy [role=status]:not(:empty){bottom:auto;top:100%}
@media (hover:hover) and (pointer:fine) and (not (any-pointer:coarse)){
  .bui-fields>div:not(:hover,:focus-within) .bui-copy button{opacity:0}
}
.bui-fields dd{margin:0;font-size:13.5px;font-weight:550;color:var(--bui-ink);font-variant-numeric:tabular-nums;overflow-wrap:anywhere;line-height:1.45}
.bui-fields dd code{display:inline-block;padding:1px 6px;border-radius:5px;background:var(--bui-layer-1);border:1px solid var(--bui-border-2);font-family:var(--bui-mono);font-size:12px;font-weight:500}
@container (width < 480px){.bui-fields{grid-template-columns:repeat(2,minmax(0,1fr))}}
@container (max-width:270px){.bui-fields,.bui-fields[data-cols="2"]{grid-template-columns:minmax(0,1fr)}}

/* Basic Card 2 & 5 Shell: Expandable card container (.bui-card) */
.bui-card{container-type:inline-size;color:var(--bui-ink);background:var(--bui-bg);border:1px solid var(--bui-border-2);border-radius:var(--bui-r-card);box-shadow:var(--bui-shadow-xs);min-width:0;max-width:100%;margin:10px 0;overflow:hidden;font:inherit;font-size:14px;line-height:1.5}
.bui-head{min-height:40px;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:6px 10px;padding:7px 12px;background:var(--bui-layer-1);border-bottom:1px solid var(--bui-border-1)}
.bui-title{font-size:13px;font-weight:600;color:var(--bui-ink);overflow-wrap:anywhere;min-width:0}
.bui-actions{display:flex;gap:4px;flex-wrap:wrap;align-items:center}
.bui-button{display:inline-flex;align-items:center;justify-content:center;gap:5px;font:inherit;font-size:12.5px;font-weight:500;background:var(--bui-bg);color:var(--bui-ink);border:1px solid var(--bui-border-2);padding:4px 10px;min-height:30px;border-radius:var(--bui-r-ctrl);cursor:pointer;white-space:normal;transition:background-color 130ms,border-color 130ms,color 130ms}
.bui-button:hover:not(:disabled){background:var(--bui-hover);border-color:var(--bui-border-3)}
.bui-button:focus-visible,.bui-card :focus-visible{outline:2px solid var(--bui-brand);outline-offset:2px}
.bui-button:disabled{opacity:.45;cursor:not-allowed}
.bui-primary{background:var(--bui-brand);color:light-dark(#fff,#141820);border-color:transparent}.bui-primary:hover:not(:disabled){filter:brightness(1.06);background:var(--bui-brand);border-color:transparent}
.bui-head .bui-button{background:transparent;border-color:transparent;font-size:12px;min-height:28px;padding:3px 8px;color:var(--bui-muted)}
.bui-head .bui-button:hover:not(:disabled){background:var(--bui-hover);color:var(--bui-ink);border-color:transparent}
.bui-body{padding:12px 14px 14px;overflow:auto;min-width:0;overflow-wrap:anywhere}
.bui-card[data-view-id="markdown.table"]>.bui-body{padding:0;display:flex;flex-direction:column}
.bui-card[data-view-id="markdown.table"]>.bui-body>.bui-data{flex:1;min-height:0;display:flex;flex-direction:column}
.bui-card[data-business-ui-placeholder]{border-style:dashed;border-color:var(--bui-border-3);background:var(--bui-layer-1);box-shadow:none}
.bui-card[data-business-ui-placeholder] .bui-head{background:transparent;border-bottom:0;padding:9px 12px}
.bui-card[data-business-ui-placeholder] .bui-head .bui-button{border-color:var(--bui-border-2);background:var(--bui-bg);color:var(--bui-ink)}
.bui-status{color:var(--bui-muted);margin:0 0 8px;font-size:12.5px}
.bui-card[data-business-ui-placeholder] .bui-status{margin:0}

/* Notices & Error pills */
.bui-notice{display:inline-flex;align-items:center;gap:6px;max-width:100%;margin:4px 0;padding:5px 10px;border-radius:var(--bui-r-panel);border:1px solid var(--bui-border-2);background:var(--bui-layer-1);color:var(--bui-muted);font-size:12.5px;line-height:1.5;overflow-wrap:anywhere}
.bui-notice[data-tone=error]{background:var(--bui-danger-soft);border-color:var(--bui-danger-border);color:var(--bui-danger)}
.bui-notice svg{flex:none}
.bui-error{display:inline-flex;align-items:flex-start;gap:7px;max-width:100%;margin:6px 0;padding:8px 12px;border-radius:var(--bui-r-panel);border:1px solid var(--bui-danger-border);background:var(--bui-danger-soft);color:var(--bui-danger);font-size:13px;line-height:1.5}
.bui-status.bui-error{display:flex}

/* Basic Card 3: Image Gallery & Frosted Lightbox */
.bui-gallery{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;max-width:min(100%,640px);margin-block:8px}
.bui-gallery[data-cols="2"]{grid-template-columns:repeat(2,minmax(0,1fr));max-width:min(100%,520px)}
.bui-gallery[data-cols="1"]{grid-template-columns:minmax(0,320px);max-width:100%}
.bui-user .bui-gallery{margin-inline-start:auto}
.bui-user .bui-gallery:not([data-cols="1"]){width:100%}
@container (max-width:440px){.bui-gallery[data-cols="3"]{grid-template-columns:repeat(2,minmax(0,1fr))}}
.bui-thumb{position:relative;padding:0;cursor:zoom-in;display:grid;place-items:center;background:var(--bui-layer-1);border:1px solid var(--bui-border-2);border-radius:10px;overflow:hidden;width:100%;aspect-ratio:4/3;transition:border-color 140ms,transform 140ms,box-shadow 140ms}
.bui-thumb:hover{border-color:var(--bui-brand);transform:translateY(-1px);box-shadow:0 3px 10px light-dark(rgba(15,23,42,.08),rgba(0,0,0,.35))}
.bui-gallery[data-cols="1"] .bui-thumb{aspect-ratio:auto;min-height:96px;max-height:280px}
.bui-thumb img{width:100%;height:100%;max-height:280px;object-fit:contain;display:block}
.bui-thumb-pill{position:absolute;right:7px;bottom:7px;display:inline-flex;align-items:center;gap:4px;padding:3px 7px;border-radius:6px;background:rgba(16,20,28,.74);backdrop-filter:blur(6px);color:#fff;font-size:11px;font-weight:500;opacity:0;pointer-events:none;transition:opacity 140ms}
.bui-thumb:hover .bui-thumb-pill,.bui-thumb:focus-visible .bui-thumb-pill{opacity:1}
.bui-img-state{aspect-ratio:4/3;border-radius:10px;border:1px solid var(--bui-border-2);background:var(--bui-layer-1);display:flex;align-items:center;justify-content:center;padding:12px;text-align:center;font-size:12px;color:var(--bui-subtle)}
.bui-img-loading{background:linear-gradient(90deg,var(--bui-layer-1) 25%,var(--bui-layer-2) 50%,var(--bui-layer-1) 75%);background-size:200% 100%}
@media (prefers-reduced-motion:no-preference){.bui-img-loading{animation:bui-shimmer 1.6s infinite linear}}
@keyframes bui-shimmer{from{background-position:200% 0}to{background-position:-200% 0}}
.bui-img-error{border-style:dashed;border-color:var(--bui-danger-border);background:var(--bui-danger-soft);color:var(--bui-danger)}

.bui-viewer{position:fixed;inset:0;margin:auto;padding:0;border:0;width:94vw;height:92dvh;max-width:96vw;max-height:96dvh;border-radius:14px;background:#12141a;color:#f3f5f8;overflow:hidden;pointer-events:auto;box-shadow:0 24px 64px rgba(0,0,0,.6)}
.bui-viewer[open]{display:block}
.bui-viewer::backdrop{background:rgba(10,14,22,.82);backdrop-filter:blur(6px)}
.bui-viewer-title{position:absolute;top:12px;left:14px;z-index:2;max-width:min(62vw,420px);padding:5px 12px;border-radius:999px;background:rgba(24,24,27,.76);backdrop-filter:blur(10px);border:1px solid rgba(255,255,255,.12);font-size:12.5px;line-height:1.35;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.bui-viewer-close{position:absolute;top:10px;right:12px;z-index:2;display:inline-grid;place-items:center;width:36px;height:36px;border-radius:999px;border:1px solid rgba(255,255,255,.12);background:rgba(24,24,27,.76);backdrop-filter:blur(10px);color:#fff;cursor:pointer;transition:background-color 140ms}
.bui-viewer-close:hover{background:rgba(255,255,255,.18)}
.bui-viewer-stage{display:grid;place-items:center;width:100%;height:100%;padding:54px 20px 76px;overflow:hidden;user-select:none;cursor:zoom-in}
.bui-viewer-stage[data-zoomed]{cursor:grab}.bui-viewer-stage[data-dragging]{cursor:grabbing}
.bui-viewer-canvas{display:grid;place-items:center;min-width:0;max-width:100%;max-height:100%;transition:transform 80ms ease-out}
.bui-viewer-stage[data-dragging] .bui-viewer-canvas{transition:none}
.bui-viewer-stage img{max-height:100%;max-width:100%;object-fit:contain;border-radius:6px;display:block;box-shadow:0 16px 48px rgba(0,0,0,.45)}
.bui-viewer-status{font-size:13px;color:rgba(255,255,255,.78)}
.bui-viewer-controls{position:absolute;left:50%;bottom:14px;transform:translateX(-50%);z-index:2;display:inline-flex;align-items:center;gap:2px;max-width:calc(100% - 16px);overflow-x:auto;scrollbar-width:none;padding:4px 8px;border-radius:999px;background:rgba(24,24,27,.84);backdrop-filter:blur(12px);border:1px solid rgba(255,255,255,.14);box-shadow:0 8px 24px rgba(0,0,0,.38)}
.bui-viewer-controls button,.bui-viewer-download{flex:none;display:inline-grid;place-items:center;min-width:34px;min-height:34px;padding:0 7px;border:0;border-radius:999px;background:transparent;color:#fff;font:inherit;font-size:12.5px;cursor:pointer;text-decoration:none;transition:background-color 140ms}
.bui-viewer-controls button:hover:not(:disabled),.bui-viewer-download:hover{background:rgba(255,255,255,.16)}
.bui-viewer-controls button:disabled{opacity:.38;cursor:default}
.bui-viewer-counter{flex:none;padding:0 6px;font-size:12.5px;font-variant-numeric:tabular-nums;color:rgba(255,255,255,.86);white-space:nowrap}
.bui-viewer-scale{min-width:50px!important;font-variant-numeric:tabular-nums}
.bui-viewer-divider{flex:none;width:1px;height:16px;margin:0 4px;background:rgba(255,255,255,.18)}
.bui-thumb:focus-visible,.bui-file:focus-visible{outline:2px solid var(--bui-brand);outline-offset:2px}
.bui-viewer button:focus-visible,.bui-viewer-download:focus-visible{outline:2px solid #93c5fd;outline-offset:2px}

/* Basic Card 4: File Delivery Card (9 file-type semantic icons) */
.bui-files{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),1fr));gap:8px;margin:8px 0}
.bui-files>[data-business-file]{min-width:0}
.bui-files>[data-business-file]:not(:has(>.bui-file)){grid-column:1/-1}
.bui-file[data-business-card]{display:flex;align-items:center;gap:11px;width:100%;min-width:0;max-width:100%;margin:0;padding:9px 12px;border:1px solid var(--bui-border-2);border-radius:10px;background:var(--bui-bg);color:var(--bui-ink);box-shadow:var(--bui-shadow-xs);text-align:left;text-decoration:none;cursor:pointer;font:inherit;transition:border-color 140ms,background-color 140ms}
.bui-file[data-business-card]:hover{border-color:var(--bui-brand-border);background:var(--bui-layer-1)}
.bui-file-icon{width:34px;height:34px;border-radius:8px;flex:none;display:grid;place-items:center;background:var(--bui-brand-soft);color:var(--bui-brand)}
.bui-file-icon[data-file-kind=tabular]{background:var(--bui-success-soft);color:var(--bui-success)}
.bui-file-icon[data-file-kind=image],.bui-file-icon[data-file-kind=slide],.bui-file-icon[data-file-kind=archive]{background:var(--bui-warn-soft);color:var(--bui-warn)}
.bui-file-icon[data-file-kind=video]{background:var(--bui-danger-soft);color:var(--bui-danger)}
.bui-file-icon[data-file-kind=audio]{background:color-mix(in srgb,light-dark(#6d4aff,#a78bfa) 12%,transparent);color:light-dark(#6d4aff,#a78bfa)}
.bui-file-icon[data-file-kind=code]{background:var(--bui-layer-2);color:var(--bui-muted)}
.bui-file-body{min-width:0;flex:1;display:flex;flex-direction:column;gap:1px}
.bui-file-name{font-size:13px;font-weight:600;color:var(--bui-ink);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bui-file-path{font-size:11.5px;color:var(--bui-subtle);font-family:var(--bui-mono);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bui-file-action{flex:none;font-size:12px;font-weight:500;color:var(--bui-brand);padding:3px 9px;border-radius:var(--bui-r-tag);background:var(--bui-brand-soft);white-space:nowrap}

/* Basic Card 5: OpenUI Model Primitives */
.bui-model-hint{font-size:11.5px;color:var(--bui-subtle)}
.oui-card-title{margin:0;font-size:14px;font-weight:650;letter-spacing:-.01em;color:var(--bui-ink)}
.oui-metrics{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,136px),1fr));gap:8px}
.oui-metric{margin:0;min-width:0;padding:10px 12px;border-radius:var(--bui-r-panel);background:var(--bui-layer-1);border:1px solid var(--bui-border-1);display:flex;flex-direction:column;gap:4px}
.oui-metric dt{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:6px;font-size:12px;color:var(--bui-muted)}
.oui-metric dd{margin:0;font-size:21px;font-weight:650;letter-spacing:-.02em;line-height:1.2;font-variant-numeric:tabular-nums;color:var(--bui-ink)}
.oui-metric[data-tone=success] dd{color:var(--bui-success)}
.oui-metric[data-tone=warning] dd{color:var(--bui-warn)}
.oui-metric[data-tone=danger] dd{color:var(--bui-danger)}
.oui-statuses{display:flex;flex-wrap:wrap;gap:6px}
.oui-badge{display:inline-flex;align-items:center;gap:5px;padding:2px 8px;border-radius:var(--bui-r-tag);font-size:12px;font-weight:550;line-height:1.4;border:1px solid var(--bui-border-1);background:var(--bui-layer-2);color:var(--bui-muted);width:fit-content;max-width:100%}
.oui-badge[data-tone=success]{background:var(--bui-success-soft);color:var(--bui-success);border-color:var(--bui-success-border)}
.oui-badge[data-tone=warning]{background:var(--bui-warn-soft);color:var(--bui-warn);border-color:var(--bui-warn-border)}
.oui-badge[data-tone=danger]{background:var(--bui-danger-soft);color:var(--bui-danger);border-color:var(--bui-danger-border)}
.oui-badge-dot{width:6px;height:6px;border-radius:50%;background:currentColor;flex:none}
.oui-badge-hint{font-weight:600}
.oui-controls{display:grid;grid-template-columns:minmax(150px,220px) minmax(0,auto);align-items:end;gap:8px 12px}
@container (width < 480px){.oui-controls{grid-template-columns:minmax(0,1fr)}}
.oui-ctrl-field{display:grid;gap:4px;min-width:0}
.oui-ctrl-label{font-size:12px;font-weight:550;color:var(--bui-muted)}
.bui-input,.bui-form-button{max-width:100%;min-width:0;box-sizing:border-box;min-height:34px;padding:5px 10px;font:inherit;font-size:13px;color:inherit;background:var(--bui-bg);border:1px solid var(--bui-border-2);border-radius:var(--bui-r-ctrl)}
.bui-input{width:100%}
textarea.bui-input{min-height:92px;resize:vertical}
.bui-form-button{cursor:pointer;font-weight:500}
.bui-form-button:disabled,.bui-input:disabled{opacity:.48;cursor:not-allowed}
.bui-form-button:hover:not(:disabled){background:var(--bui-hover)}
.bui-modal{box-sizing:border-box;position:fixed;inset:var(--bui-visible-top,0px) 0 calc(100% - var(--bui-visible-height,100dvh) - var(--bui-visible-top,0px));margin:auto;padding:0 16px 16px;background:var(--bui-bg);color:var(--bui-ink);border:1px solid var(--bui-border-2);border-radius:var(--bui-r-card);max-width:min(92vw,600px);max-height:calc(var(--bui-visible-height,100dvh) - 24px);overflow:auto;overscroll-behavior:contain;overflow-wrap:anywhere}
.bui-modal::backdrop{background:rgba(10,14,22,.5)}
.bui-panel-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding-block:4px;font:inherit;font-size:15px;line-height:1.4;color:var(--bui-ink);background:var(--bui-bg)}
.bui-panel-head button{display:grid;place-items:center;flex:none;width:44px;height:44px;padding:0;border:0;border-radius:50%;cursor:pointer;color:var(--bui-muted);background:none}
.bui-panel-head button:hover{background:var(--bui-hover)}
.bui-modal :focus-visible,.bui-popover :focus-visible{outline:2px solid var(--bui-brand);outline-offset:-2px}
.bui-modal.bui-sheet{top:auto;margin-block:0;width:min(100%,600px);max-width:none;max-height:min(calc(var(--bui-visible-height,100dvh) - 12px),80dvh);border:0;border-radius:18px 18px 0 0;padding:0 max(16px,env(safe-area-inset-right)) max(16px,env(safe-area-inset-bottom)) max(16px,env(safe-area-inset-left))}
.bui-sheet[open]{display:flex;flex-direction:column}
.bui-sheet::before{content:'';align-self:center;flex:none;width:34px;height:4px;margin-top:8px;border-radius:2px;background:var(--bui-border-3)}
.bui-sheet .bui-panel-head{flex:none;font-size:16px;border-bottom:1px solid var(--bui-border-1)}
.bui-sheet-content{min-height:0;overflow:auto;overscroll-behavior:contain;padding-top:8px;line-height:1.5;font-size:15px}
.bui-sheet .bui-option{width:100%;min-height:48px;text-align:start;background:none;color:inherit;font:inherit;border:0;white-space:normal;overflow-wrap:anywhere}
.bui-sheet .bui-option:focus-visible{outline:2px solid var(--bui-brand);outline-offset:-2px}
.bui-sheet .bui-option:active{background:var(--bui-hover)}
@media (prefers-reduced-motion:no-preference){
  @keyframes bui-rise{from{transform:translateY(10%);opacity:.5}}
  .bui-sheet[open]{animation:bui-rise 150ms ease-out}
}
.oui-select{height:34px;max-width:100%;min-width:0;width:100%;padding:0 28px 0 10px;border-radius:var(--bui-r-ctrl);border:1px solid var(--bui-border-2);background:var(--bui-bg);color:var(--bui-ink);font:inherit;font-size:13px;appearance:none;cursor:pointer;background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='13' height='13' viewBox='0 0 16 16' fill='none' stroke='%236d788c' stroke-width='1.7' stroke-linecap='round'%3E%3Cpath d='m4 6 4 4 4-4'/%3E%3C/svg%3E");background-repeat:no-repeat;background-position:right 9px center;transition:border-color 130ms,box-shadow 130ms}
.oui-select:hover:not(:disabled){border-color:var(--bui-border-3)}
.oui-select:focus-visible{outline:none;border-color:var(--bui-brand);box-shadow:0 0 0 3px var(--bui-brand-soft)}
.oui-select:disabled{opacity:.5;cursor:not-allowed}
.oui-check{display:inline-flex;align-items:center;gap:7px;min-height:34px;padding:5px 10px;border-radius:var(--bui-r-ctrl);border:1px solid var(--bui-border-2);background:var(--bui-bg);font-size:12.5px;color:var(--bui-muted);cursor:pointer;user-select:none;width:fit-content;max-width:100%;transition:all 130ms}
button.oui-check{font-family:inherit;text-align:start}
.bui-check-mark{display:grid;place-items:center;width:14px;height:14px;border:1px solid var(--bui-muted);border-radius:3px;flex:none;background:var(--bui-bg)}
.bui-check-mark svg{display:block}
[role=checkbox][data-state=checked]>.bui-check-mark{border-color:var(--bui-brand);background:var(--bui-brand);color:light-dark(white,#141820)}
.oui-select{display:flex;align-items:center;text-align:start}
.oui-select>span{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
/* Radix copies the content z-index onto the body portal. It must clear the DSH sidebar. */
.bui-options,.bui-popover{box-sizing:border-box;z-index:10001;min-width:0;background:var(--bui-bg);border:1px solid var(--bui-border-2);box-shadow:var(--bui-shadow-xs);border-radius:var(--bui-r-panel);color:var(--bui-ink);font-size:13px;line-height:1.5;overflow-wrap:anywhere}
.bui-options{width:var(--radix-select-trigger-width);max-width:var(--radix-select-content-available-width);max-height:min(300px,var(--radix-select-content-available-height));overflow:hidden;padding:4px}
.bui-popover{max-width:min(360px,var(--radix-popover-content-available-width));max-height:var(--radix-popover-content-available-height);padding:12px;overflow:auto}
.bui-option{display:flex;align-items:center;justify-content:space-between;gap:6px;padding:5px 8px;border-radius:var(--bui-r-ctrl);cursor:pointer;outline:none}
.bui-option[data-state=checked]{font-weight:600;color:var(--bui-brand);background:var(--bui-brand-soft)}
.bui-option[data-state=checked]::after{content:'';display:block;flex:none;width:8px;height:4px;transform:rotate(-45deg);border:solid currentColor;border-width:0 0 2px 2px}
.bui-option[data-highlighted]{background:var(--bui-hover);outline:2px solid var(--bui-brand);outline-offset:-2px}
.oui-check[data-state=checked]{background:var(--bui-brand-soft);border-color:var(--bui-brand-border);color:var(--bui-brand);font-weight:550}
.oui-check:disabled{opacity:.5;cursor:not-allowed}
.oui-split{display:grid;grid-template-columns:minmax(0,1fr);gap:10px;align-items:start}
@container (width >= 960px){.oui-split[data-fullscreen]{grid-template-columns:repeat(2,minmax(0,1fr))}}
.oui-fallback,.bui-openui-state{display:inline-flex;align-items:center;gap:8px;margin:6px 0;padding:9px 12px;border-radius:var(--bui-r-panel);border:1px solid var(--bui-border-2);background:var(--bui-layer-1);color:var(--bui-muted);font-size:12.5px}
.bui-openui-state[data-state=incomplete]{background:var(--bui-warn-soft);border-color:var(--bui-warn-border);color:var(--bui-warn)}
.bui-openui-state[data-state=error],.oui-fallback{background:var(--bui-danger-soft);border-color:var(--bui-danger-border);color:var(--bui-danger)}
.bui-spinner{width:14px;height:14px;border-radius:50%;flex:none;border:2px solid var(--bui-border-3);border-top-color:var(--bui-brand)}
@media (prefers-reduced-motion:no-preference){.bui-spinner{animation:bui-spin .85s linear infinite}}
@keyframes bui-spin{to{transform:rotate(360deg)}}

.bui-model :is(select,input):focus-visible{outline:2px solid var(--bui-brand);outline-offset:2px}
.bui-confirm{padding:12px 14px;border:1px solid var(--bui-brand-border);border-radius:var(--bui-r-panel);background:var(--bui-layer-1);margin:12px 0 0;max-width:560px}.bui-confirm p{margin:8px 0;white-space:pre-wrap}.bui-confirm h3{font-size:14.5px;margin:0 0 8px}

/* Sidebar & Fullscreen hosts */
.bui-side{height:100%;width:100%;min-width:0;display:flex;flex-direction:column;overflow:hidden}
.bui-side .bui-card,.bui-full .bui-card{display:flex;flex:1;flex-direction:column;min-height:0;border:0;border-radius:0;margin:0;box-shadow:none}
.bui-side .bui-body,.bui-full .bui-body{flex:1;min-height:0}
.bui-full{margin:0;border:0;width:100%;height:100%;max-width:none;max-height:none;box-sizing:border-box;pointer-events:auto;position:fixed;inset:0;z-index:10000;background:var(--bui-bg);color:var(--bui-ink);display:flex;flex-direction:column;min-width:0;min-height:0;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)}
.bui-full .bui-body{width:100%;max-width:1440px;margin-inline:auto;padding:clamp(12px,2vw,28px)}
.bui-full .bui-card[data-view-id="markdown.table"]>.bui-body{max-width:none;padding:0}

@media (max-width:600px){
  .bui-mode span{display:none}.bui-mode{min-height:40px;min-width:36px;justify-content:center}
  .bui-head{padding:7px 10px}.bui-body{padding:10px}.bui-title{flex:1 1 auto}.bui-actions{gap:3px}
  .bui-gallery[data-cols="3"]{grid-template-columns:repeat(2,minmax(0,1fr))}
}
@media (max-width:420px){
  .bui-viewer-stage{padding:48px 12px 70px}
  .bui-viewer-controls{padding:3px 6px;gap:1px}
  .bui-viewer-controls button,.bui-viewer-download{min-width:30px;padding:0 5px}
  .bui-viewer-scale{min-width:44px!important}
}
@media (any-pointer:coarse),(pointer:coarse),(max-width:600px){
  .bui-button,.bui-head .bui-button,.bui-process .bui-disclosure{min-height:44px;min-width:44px}
  .bui-fields .bui-copy button{width:44px;min-height:44px}
  .bui-fields .bui-copy{margin:-8px -8px -4px 0}
  .bui-copy button{width:44px;min-height:44px}
  .bui-copy.bui-copy-labeled button{width:auto;padding:4px 10px}
  .bui-viewer-close{width:44px;height:44px}
  .bui-viewer-controls button,.bui-viewer-download{min-height:44px;min-width:44px}
  .bui-answer:not(:has([data-business-card])){gap:8px;padding:11px 10px}
  .bui-answer:not(:has([data-business-card]))>.bui-copy{margin:-6px -6px -6px 0}
  .oui-select,.oui-check,.bui-option{min-height:44px;box-sizing:border-box;font-size:14px}
  .bui-form-button,.bui-input{min-height:44px;min-width:min(44px,100%)}
  .bui-input{font-size:16px}
}
.bui-full,.bui-viewer[data-bui-phone],.bui-modal[data-bui-phone][data-presentation=form]{
  top:var(--bui-visible-top,0px);bottom:auto;height:var(--bui-visible-height,100dvh);width:100%;max-height:none;max-width:none;transform:none;margin:0;border:0;border-radius:0
}
.bui-modal[data-bui-phone]:not(.bui-sheet){padding:max(0px,env(safe-area-inset-top)) max(16px,env(safe-area-inset-right)) max(16px,env(safe-area-inset-bottom)) max(16px,env(safe-area-inset-left))}
.bui-viewer[data-bui-phone] .bui-viewer-close{top:calc(6px + env(safe-area-inset-top));right:calc(8px + env(safe-area-inset-right))}
.bui-viewer[data-bui-phone] .bui-viewer-title{top:calc(12px + env(safe-area-inset-top));left:calc(12px + env(safe-area-inset-left))}
.bui-viewer[data-bui-phone] .bui-viewer-controls{bottom:calc(8px + env(safe-area-inset-bottom));max-width:calc(100% - 16px - env(safe-area-inset-left) - env(safe-area-inset-right))}
@media (prefers-reduced-motion:reduce){
  .bui-turn *,.bui-user *,.bui-side *,.bui-full *,.bui-viewer *,.bui-mode{transition-duration:.01ms!important;animation-duration:.01ms!important}
}
`;
export function installStyle() {
  if (typeof document === 'undefined') return () => {};
  const style = document.createElement('style'); style.dataset.businessUi = ''; style.textContent = css; document.head.append(style);
  const stopInput = observeInput();
  return () => { stopInput(); style.remove(); };
}
const unbound = { subscribe: () => () => {}, getRevision: () => 0 };
function useEngine(engine: Engine, instance: Instance | null) {
  useSyncExternalStore(engine.subscribe, engine.getRevision, engine.getRevision);
  const card = instance ?? unbound;
  useSyncExternalStore(card.subscribe, card.getRevision, card.getRevision);
}
function Button({ children, onClick, disabled, primary = false }: {children: ReactNode; onClick(): void; disabled?: boolean; primary?: boolean}) {
  return <BaseButton type="button" className={`bui-button${primary ? ' bui-primary' : ''}`} disabled={disabled} onClick={onClick}>{children}</BaseButton>;
}
class RenderBoundary extends Component<{ children: ReactNode; fallback?: ReactNode; onError?: () => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch() { this.props.onError?.(); }
  render() { return this.state.failed ? <><p className="bui-status bui-error">此视图无法显示。请使用原内容或重新查询。</p>{this.props.fallback}</> : this.props.children; }
}
function ConfirmationPanel({ instance }: {instance: Instance}) {
  const pending = instance.pending;
  const panel = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (!pending) return;
    const frame = requestAnimationFrame(() => {
      const el = panel.current;
      if (el) el.scrollIntoView({ block: el.offsetHeight > window.innerHeight / 2 ? 'start' : 'center' });
    });
    return () => cancelAnimationFrame(frame);
  }, [pending]);
  if (!pending) return null;
  return <section ref={panel} className="bui-confirm" role="group" aria-label="确认业务操作" data-business-ui-confirm>
    <h3>{pending.title}</h3>
    {pending.lines.map((line, i) => <p key={i}>{line}</p>)}
    <p className="bui-status" role="status">{instance.refreshing ? '正在核验业务数据，请稍候…' : '确认后将提交此处展示的变更。'}</p>
    <div className="bui-actions"><Button onClick={() => instance.cancel()}>取消</Button><Button primary disabled={instance.refreshing || !instance.writable} onClick={() => void instance.confirm(pending)}>确认提交</Button></div>
  </section>;
}
function ViewBody({ instance, position, fallback }: {instance: Instance; position: Position; fallback?: ReactNode}) {
  const live = useRef(false);
  useLayoutEffect(() => { live.current = true; return () => { live.current = false; }; }, [instance, position]);
  const generation = instance.generation;
  const allowed = () => live.current && instance.active && instance.generation === generation && instance.position === position;
  const Renderer = instance.registration.adapter?.component ?? instance.def.component;
  if (!Renderer) return <>{fallback}</>;
  if (instance.revalidating) return <p className="bui-status" role="status">正在重新核对查看权限…</p>;
  const controls = instance.engine.host?.controls ?? baseControls;
  const props: ViewProps = {
    controls, position,
    handoffToHost: instance.engine.bindHostHandoff(instance, allowed),
    source: instance.source, snapshot: instance.snapshot, draft: instance.draft, state: instance.state, status: instance.status, message: instance.message,
    setField: (name, value) => { if (allowed()) instance.setField(name, value); },
    setState: state => { if (allowed()) instance.setState(state); },
    refresh: () => { if (allowed()) void instance.refresh(); },
    requestAction: id => { if (allowed()) instance.requestAction(id); },
    actionFields: id => instance.def.actions?.[id]?.fields ?? [],
    configuration: instance.def.configuration, fieldLayout: instance.def.fieldLayout,
  };
  const isNative = instance.def.renderer.id === 'native';
  const AccessPanel = instance.def.accessPanel;
  const showLoader = !instance.def.presentationOnly && !(isNative && instance.def.ownLoadControl);
  const accessError = instance.status === 'error' || instance.status === 'unauthorized';
  return <>
    {instance.message && !(AccessPanel && accessError) && <p className={`bui-status${accessError ? ' bui-error' : ''}`} role="status">{instance.message}</p>}
    {(instance.snapshot?.identity || AccessPanel) && <div style={instance.snapshot?.identity ? {display:'flex', flexWrap:'wrap', alignItems:'center', justifyContent:'space-between', columnGap:12, marginBottom:8} : undefined}>
      {instance.snapshot?.identity && <p className="bui-status" style={{margin:0}}>当前业务账号：{instance.snapshot.identity.accountId}</p>}
      {AccessPanel && instance.status !== 'loading' && instance.status !== 'submitting' && <RenderBoundary fallback={<Button onClick={props.refresh}>重新查询</Button>}>
        <AccessPanel controls={controls} source={props.source} status={props.status} authorized={!!props.snapshot} refresh={props.refresh}/>
      </RenderBoundary>}
    </div>}
    {showLoader && instance.status === 'loading' && <p className="bui-status" role="status">正在查询…</p>}
    {instance.status === 'submitting' && <p className="bui-status" role="status">正在等待操作结果…</p>}
    {showLoader && !AccessPanel && !instance.snapshot && instance.status !== 'loading' && instance.status !== 'submitting' && <div className="bui-actions"><Button onClick={() => void instance.refresh()}>{instance.status === 'idle' ? '查询 / 建立当前授权' : '重新查询'}</Button></div>}
    {instance.hasUncertainOperation && instance.snapshot && <div className="bui-actions"><Button onClick={() => void instance.recover()} disabled={instance.refreshing || instance.status === 'submitting'}>核对原操作结果</Button></div>}
    {(isNative || instance.snapshot) && <RenderBoundary key={`${instance.key}:${position}`} fallback={fallback} onError={() => instance.cancel()}>
      <Suspense fallback={<p className="bui-status">正在准备视图…</p>}><Renderer {...props}/></Suspense>
    </RenderBoundary>}
    {!instance.def.presentationOnly && !instance.snapshot && fallback && <div>{fallback}</div>}
    <ConfirmationPanel instance={instance}/>
  </>;
}
function Surface({ instance, position, fallback, containerRef }: {instance: Instance; position: Position; fallback?: ReactNode; containerRef?: React.Ref<HTMLDivElement>}) {
  const engine = instance.engine;
  const [openError, setOpenError] = useState(false);
  const phone = useCompactNavigation();
  const open = (where: 'sidebar' | 'fullscreen') => { setOpenError(!engine.expand(instance, where)); };
  return <div className="bui-card" data-business-ui-position={position} data-view-id={instance.def.viewId} ref={containerRef} tabIndex={-1}>
    <header className="bui-head"><span className="bui-title">{instance.def.title}</span><div className="bui-actions">
      {position === 'inline' && <Button onClick={() => open(phone ? 'fullscreen' : 'sidebar')}>{phone ? '查看详情' : '在右侧栏打开'}</Button>}
      {(position === 'sidebar' || (position === 'inline' && !phone)) && <Button onClick={() => open('fullscreen')}>全屏</Button>}
      {position !== 'inline' && <Button onClick={() => engine.back(instance)}>{phone ? '返回' : position === 'fullscreen' ? '退出全屏' : '收起'}</Button>}
    </div></header>
    <div className="bui-body">{openError && <p className="bui-status bui-error" role="status">无法展开，仍可在原位置使用。</p>}<ViewBody instance={instance} position={position} fallback={fallback}/></div>
  </div>;
}
function focusConversation() {
  const el = document.querySelector<HTMLElement>('[data-conversation-scroll]') ?? document.querySelector<HTMLElement>('[data-chat-flow]');
  if (el) { if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1'); el.focus({ preventScroll: true }); }
}
function InlineCard({ engine, reg, source, fallback }: CardProps & {engine: Engine; reg: Registration}) {
  const [instance, setInstance] = useState<Instance | null>(null);
  useEngine(engine, instance);
  const token = useRef(Symbol('business-ui-inline'));
  const viewport = React.useContext(TranscriptLifetime);
  const location = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLElement | null>(null);
  let sourceKey = '';
  try { sourceKey = JSON.stringify(source); } catch { /* invalid source falls back */ }
  useLayoutEffect(() => {
    const next = sourceKey ? engine.acquire(reg, source) : null;
    setInstance(next);
    if (!next) return;
    return next.attachInline(token.current, () => requestAnimationFrame(() => {
      const el = location.current;
      if (!el?.isConnected) { focusConversation(); return; }
      el.scrollIntoView({ block: 'nearest' });
      (trigger.current?.isConnected ? trigger.current : el.querySelector<HTMLElement>('button') ?? el).focus({ preventScroll: true });
    }), viewport);
    // Reacquire only on a new binding, never because the previous binding was revoked.
  }, [engine, reg, sourceKey, engine.session, viewport]);
  const owner = instance?.inlineOwner === token.current;
  useLayoutEffect(() => {
    if (!instance?.active || !owner || instance.position !== 'inline' || !location.current || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => {
      if (instance.inlineOwner === token.current) instance.inViewport = entry.isIntersecting;
    });
    observer.observe(location.current);
    return () => observer.disconnect();
  }, [instance, owner, instance?.position, instance?.live]);
  if (!instance?.active || JSON.stringify(instance.source) !== sourceKey || !reg.live) return <>{fallback}</>;
  if (instance.position !== 'inline' || instance.inlineOwner !== token.current) return <div className="bui-card" ref={location} tabIndex={-1} data-business-ui-placeholder>
    <header className="bui-head"><span className="bui-title">{instance.def.title}</span><span className="bui-status">{instance.position === 'fullscreen' ? '全屏查看中' : instance.position === 'sidebar' ? '右侧栏查看中' : '已在另一处显示'}</span>
      {instance.position !== 'inline' && <Button onClick={() => engine.closeExpanded(true)}>返回原卡片</Button>}
    </header>{instance.message && <div className="bui-body" role="status">{instance.message}</div>}
  </div>;
  return <div onFocusCapture={event => { if (event.target instanceof HTMLElement) trigger.current = event.target; }}><Surface instance={instance} position="inline" fallback={fallback} containerRef={location}/></div>;
}
export function createAPI(engine: Engine, contents: Contents): EngineAPI {
  const controls = engine.host?.controls ?? baseControls;
  const api: EngineAPI = { version: '2.0', controls, supportsAccessPanel: true, registerContent: contents.register as EngineAPI['registerContent'], registerRenderer: adapter => engine.registerRenderer(adapter), registerView: def => {
    const registration = engine.register(def);
    if (!registration) return null;
    const handle: ViewHandle = {
      Card: props => <InlineCard engine={engine} reg={registration} {...props}/>,
      dispose: () => engine.remove(registration), invalidate: preservePending => engine.invalidate(registration, preservePending), release: source => engine.release(registration, source),
    };
    return Object.freeze(handle);
  }};
  return Object.freeze(api);
}
export function Sidebar({ engine, sessionId }: {engine: Engine; sessionId: string}) {
  const instance = engine.expanded;
  const shown = !!instance?.active && instance.source.context.sessionId === sessionId && instance.position === 'sidebar';
  useEngine(engine, shown ? instance : null);
  if (!shown || !instance) return <div className="bui-side"><p className="bui-status" style={{padding:12}}>请从会话卡片打开业务视图。</p></div>;
  return <div className="bui-side"><Surface instance={instance} position="sidebar"/></div>;
}
export function Fullscreen({ engine }: {engine: Engine}) {
  const instance = engine.expanded;
  const shown = !!instance?.active && instance.position === 'fullscreen';
  useEngine(engine, shown ? instance : null);
  if (!shown || !instance) return null;
  return <Modal className="bui-full" label={instance.def.title} onClose={() => engine.back(instance)}>
    <Surface instance={instance} position="fullscreen"/>
  </Modal>;
}
