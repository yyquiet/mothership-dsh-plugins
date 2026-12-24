export const dataCardStyle = `
.bui-data{
  --ink:var(--bui-brand);
  --muted:var(--bui-muted);
  --subtle:var(--bui-subtle);
  --hover:var(--bui-hover);
  --surface:var(--bui-bg);
  --layer1:var(--bui-layer-1);
  --layer2:var(--bui-layer-2);
  --rule:var(--bui-border-1);
  --rule2:var(--bui-border-2);
  display:grid;gap:0;min-width:0;margin:0;line-height:1.5;overflow-wrap:anywhere;font-variant-numeric:tabular-nums
}
.bui-data-framed{border:1px solid var(--rule2);border-radius:8px;background:var(--surface);overflow:hidden}
.bui-data .bd-head{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:6px 10px;padding:7px 12px;background:var(--layer1);border-bottom:1px solid var(--rule)}
.bui-data h3,.bui-data figcaption{font:inherit;font-size:13px;font-weight:600;margin:0;color:var(--dsw-alias-label-primary,inherit)}
.bui-data .bd-empty{display:block;padding:14px 12px;color:var(--muted);font-size:13px}
.bui-data .bd-tools{display:flex;gap:4px 8px;align-items:center;flex-wrap:wrap;justify-content:space-between;color:var(--muted);font-size:12px}
.bui-data .bd-actions-right{justify-content:flex-end}
.bui-data .bd-table-bar{padding:7px 12px;background:var(--layer1);border-top:1px solid var(--rule)}
.bui-data .bd-status-text{flex:1 0 min(100%,12em);min-width:0;color:var(--dsw-alias-label-primary,inherit);font-weight:500}
.bui-data .bd-feedback{padding:2px 7px;border-radius:5px;background:var(--dsw-alias-label-primary,light-dark(#141820,#edf1f7));color:var(--dsw-alias-bg-base,light-dark(#ffffff,#141820));font-size:11.5px;white-space:nowrap}
.bui-data button{display:inline-flex;align-items:center;justify-content:center;gap:5px;border:1px solid transparent;border-radius:6px;font:inherit;cursor:pointer;background:transparent;color:inherit;padding:4px 8px;min-height:28px;overflow-wrap:anywhere;transition:background-color 130ms,border-color 130ms,color 130ms}
.bui-data button.bd-ctrl{border-color:var(--rule2);background:var(--surface);font-weight:500}
.bui-data button.bd-ctrl:not(:disabled):hover{border-color:var(--dsw-alias-border-l3,light-dark(#cfd6e3,#3b475d));background:var(--layer1);color:var(--dsw-alias-label-primary,inherit)}
.bui-data button:not(:disabled):hover,.bui-data tbody tr:hover{background:var(--hover)}
.bui-data .bd-tools .bd-tools{font-size:inherit}
.bui-data button:disabled{cursor:not-allowed;opacity:.45}
.bui-data :focus-visible{outline:2px solid var(--ink);outline-offset:-2px}
.bui-data .bd-table-scroll{min-width:0;overflow:auto;flex:1;min-height:0;overscroll-behavior-x:contain}
.bui-data .bd-field-name{display:none}
.bui-data :is(th,td).is-num{text-align:right;white-space:nowrap}
.bui-data .bd-subtable{min-width:0;border-top:1px solid var(--rule)}
.bui-data table{border-collapse:separate;border-spacing:0;width:100%;font-size:13px;text-align:left}
.bui-data :is(th,td){min-width:5em;border:0;border-bottom:1px solid var(--rule);padding:8px 12px;vertical-align:top;white-space:pre-wrap;line-height:1.48}
.bui-data td{max-width:28em}
.bui-data tbody tr:last-child td{border-bottom:0}
.bui-data td.is-null{color:var(--subtle)}
.bui-data th{position:sticky;top:0;z-index:1;padding:0;vertical-align:middle;background:var(--layer1);border-bottom:1px solid var(--rule2);color:var(--muted);font-size:12px;white-space:nowrap}
.bui-data th button{width:100%;max-width:24em;justify-content:flex-start;border:0;border-radius:0;padding:8px 12px;font-weight:600;min-height:34px;white-space:normal;text-align:left}
.bui-data th.is-num button{justify-content:flex-end;text-align:right}
.bui-data th .bd-sort-mark{font-size:11px;color:var(--subtle)}
.bui-data th[aria-sort=ascending] .bd-sort-mark,.bui-data th[aria-sort=descending] .bd-sort-mark{color:var(--ink)}
.bui-data .bd-bars{container-type:inline-size;overflow:auto;min-width:0;padding:8px 10px;display:grid;gap:2px}
.bui-data .bd-bar{display:grid;grid-template-columns:minmax(78px,26%) 1fr var(--value-width);align-items:center;gap:4px 12px;width:100%;text-align:start;min-height:34px;padding:5px 8px;border:0;border-radius:6px}
.bui-data .bd-bar[aria-pressed=true]{background:color-mix(in srgb,var(--ink) 11%,transparent);font-weight:600}
.bui-data .bd-bar-label{font-size:12.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bui-data .bd-bar-val{font-size:12.5px;font-weight:600}
.bui-data .bd-track{position:relative;height:10px;border-radius:99px;background:var(--layer2)}
.bui-data .bd-fill{border-radius:99px}
.bui-data .bd-plot-wrap{min-width:0;overflow-x:auto;padding:10px 12px 4px}
.bui-data .bd-axis-note{display:block;font-size:11.5px;color:var(--muted);margin-bottom:4px}
.bui-data .bd-plot text{fill:var(--muted)}
.bui-data .bd-plot [role=button]:not([aria-disabled=true]){cursor:pointer}
.bui-data .bd-plot [role=button]:focus-visible :is(circle,rect[fill="transparent"],path){stroke:var(--ink);stroke-width:2}
.bui-data .bd-pie-wrap{display:grid;place-items:center;padding:12px}
.bui-data .bd-pie text{fill:var(--dsw-alias-label-primary,currentColor)}
.bui-data .bd-legend{display:flex;flex-wrap:wrap;justify-content:center;gap:4px 6px;padding:4px 12px 10px}
.bui-data .bd-legend-item{min-height:28px;padding:3px 9px;border-radius:99px;border:1px solid var(--rule2);background:var(--surface);font-size:12px;color:var(--muted)}
.bui-data .bd-legend-item i{width:8px;height:8px;border-radius:50%;flex:none}
.bui-data .bd-legend-item[aria-pressed=false]{opacity:.52;text-decoration:line-through;background:transparent}
@container (max-width:420px){.bui-data .bd-bar{grid-template-columns:1fr auto;padding-block:7px}.bui-data .bd-track{grid-area:2 / 1 / 3 / -1;height:9px}}
section.bui-data,.bui-data .bd-subtable{container:bd-grid / inline-size}
@container bd-grid (width < 480px){
  .bui-data .bd-table-scroll:has(>.bd-records){max-height:min(65dvh,calc(var(--bui-visible-height,100dvh) * .65))}
  .bui-data .bd-records,.bui-data .bd-records :is(thead,tbody,tbody tr){display:block}
  .bui-data .bd-records thead{position:sticky;top:0;z-index:1;background:var(--layer1);border-bottom:1px solid var(--rule2)}
  .bui-data .bd-records thead tr{display:flex;overflow-x:auto;overscroll-behavior-x:contain}
  .bui-data .bd-records th{position:static;flex:none;min-width:0;border:0}
  .bui-data .bd-records th[aria-sort]:not([aria-sort=none]){color:var(--ink);box-shadow:inset 0 -2px var(--ink)}
  .bui-data .bd-records tbody tr{padding:6px 12px}
  .bui-data .bd-records tbody tr+tr{border-top:1px solid var(--rule2)}
  .bui-data .bd-records td{display:grid;grid-template-columns:minmax(0,30%) minmax(0,1fr);gap:10px;min-width:0;max-width:none;border:0;padding:3px 0;text-align:left;white-space:pre-wrap}
  .bui-data .bd-records td:first-child{font-weight:600}
  .bui-data .bd-field-name{display:block;font-size:12px;font-weight:400;color:var(--muted);user-select:none}
  .bui-data .bd-table-bar>.bd-tools{width:100%;row-gap:8px}
  .bui-data .bd-table-bar,.bui-data .bd-table-bar button,.bui-data th button{min-height:44px}
}
@media (pointer:coarse),(any-pointer:coarse){.bui-data :is(button,th button,button.bd-legend-item){min-height:44px;min-width:44px}}
`
