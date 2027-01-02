" autoload/vice/compat.vim — Vim 8.2+/9+ & Neovim 0.10+ compatibility shim
" Abstracts highlights (extmarks vs bufnr-keyed signs) and diagnostics UI.

let s:hl_count = 16
let s:nvim_hl_ns = has('nvim') ? nvim_create_namespace('vice_highlights') : 0
let s:nvim_stale_ns = has('nvim') ? nvim_create_namespace('vice_stale') : 0
let s:nvim_diff_ns = has('nvim') ? nvim_create_namespace('vice_diff') : 0
let s:nvim_metrics_ns = has('nvim') ? nvim_create_namespace('vice_metrics') : 0
let s:nvim_reg_ns = has('nvim') ? nvim_create_namespace('vice_reg_hl') : 0
let s:nvim_diag_ns = has('nvim') ? nvim_create_namespace('vice_diagnostics') : 0
let s:nvim_jumps_ns = has('nvim') ? nvim_create_namespace('vice_jumps') : 0
let s:nvim_heatmap_ns = has('nvim') ? nvim_create_namespace('vice_heatmap') : 0
let s:nvim_inlined_ns = has('nvim') ? nvim_create_namespace('vice_inlined') : 0
let s:nvim_remarks_ns = has('nvim') ? nvim_create_namespace('vice_remarks') : 0
let s:nvim_remarks_signs_ns = has('nvim') ? nvim_create_namespace('vice_remarks_signs') : 0
let s:nvim_source_heat_ns = has('nvim') ? nvim_create_namespace('vice_source_heat') : 0
let s:nvim_dead_line_ns = has('nvim') ? nvim_create_namespace('vice_dead_lines') : 0
let s:nvim_profile_ns = has('nvim') ? nvim_create_namespace('vice_profile') : 0
let s:nvim_debug_pc_ns = has('nvim') ? nvim_create_namespace('vice_debug_pc') : 0
let s:vim_reg_matches = {}
let s:dead_line_matches = {}
let s:signs_defined = 0
let s:jump_prop_defined = 0
let s:heat_prop_defined = 0
let s:inlined_prop_defined = 0
let s:remark_props_defined = 0
let s:remark_hl = {'missed': 'ViceRemarkMissed', 'passed': 'ViceRemarkPassed', 'analysis': 'ViceRemarkAnalysis'}
let s:remark_sign_text = {'missed': 'R!', 'passed': 'R+', 'analysis': 'R?'}
let s:eol_layer_order = ['metrics', 'source_heat', 'profile', 'remarks']
let s:eol_layer_priority = {'metrics': 20, 'source_heat': 18, 'profile': 17, 'remarks': 16}
let s:eol_layer_ns = {
      \ 'metrics': s:nvim_metrics_ns,
      \ 'source_heat': s:nvim_source_heat_ns,
      \ 'profile': s:nvim_profile_ns,
      \ 'remarks': s:nvim_remarks_ns,
      \ }
let s:eol_layer_prop_types = {
      \ 'metrics': ['ViceMetricProp'],
      \ 'source_heat': ['ViceSourceHeatProp'],
      \ 'profile': ['ViceProfileCoolProp', 'ViceProfileWarmProp', 'ViceProfileHotProp'],
      \ 'remarks': ['ViceRemarkMissedProp', 'ViceRemarkPassedProp', 'ViceRemarkAnalysisProp'],
      \ }
let s:eol_layers = {}

let s:applied_hl_defs = {}
let s:heat_active_bufs = {}
let s:saved_sync_items = {}

function! vice#compat#hl_count() abort
  return s:hl_count
endfunction

" Inline jump props need Vim 9.0.0185+; after-line badges (e.g. profile.vim) use patch-9.0.0121.
function! vice#compat#has_virtual_text() abort
  return has('nvim') || (has('patch-9.0.0185') && has('textprop') && exists('*prop_add') && exists('*prop_type_add'))
endfunction

function! vice#compat#split_lines(items) abort
  let l:out = []
  for l:item in a:items
    let l:text = type(l:item) == v:t_string ? l:item : string(l:item)
    call extend(l:out, split(substitute(l:text, "\r\n\\|\r", "\n", 'g'), "\n", 1))
  endfor
  return empty(l:out) ? [''] : l:out
endfunction

function! vice#compat#show_text_pane(name, lines) abort
  let l:buf = bufnr('^' . escape(a:name, '\.^$*~[]') . '$')
  if l:buf != -1 && bufexists(l:buf)
    let l:win = bufwinid(l:buf)
    if l:win != -1
      call win_gotoid(l:win)
    else
      execute 'botright 12split | buffer ' . l:buf
    endif
  else
    botright 12new
    let l:buf = bufnr('%')
    silent! execute 'file ' . fnameescape(a:name)
    setlocal buftype=nofile bufhidden=wipe noswapfile nobuflisted nowrap nomodeline
    nnoremap <buffer> <silent> q :<C-u>bwipeout!<CR>
  endif
  setlocal modifiable
  silent! %delete _
  call setline(1, vice#compat#split_lines(a:lines))
  setlocal nomodifiable nomodified
  return l:buf
endfunction

function! s:hl_sig(group) abort
  try
    let l:raw = execute('silent highlight ' . a:group)
  catch
    return ''
  endtry
  return trim(substitute(l:raw, '\_s\+', ' ', 'g'))
endfunction

function! s:hl_is_empty(sig) abort
  return empty(a:sig) || a:sig =~# '\<cleared\>$'
endfunction

function! s:apply_hl(force, group, attrs) abort
  let l:before = s:hl_sig(a:group)
  let l:owned = has_key(s:applied_hl_defs, a:group) && l:before ==# s:applied_hl_defs[a:group]
  if a:force
    if l:owned || s:hl_is_empty(l:before)
      execute 'highlight ' . a:group . ' ' . a:attrs
      let s:applied_hl_defs[a:group] = s:hl_sig(a:group)
    endif
  else
    execute 'highlight default ' . a:group . ' ' . a:attrs
    if l:owned || s:hl_is_empty(l:before)
      let s:applied_hl_defs[a:group] = s:hl_sig(a:group)
    endif
  endif
endfunction

function! s:apply_hl_link(force, group, target) abort
  let l:before = s:hl_sig(a:group)
  let l:owned = has_key(s:applied_hl_defs, a:group) && l:before ==# s:applied_hl_defs[a:group]
  if a:force
    if l:owned || s:hl_is_empty(l:before)
      execute 'highlight! link ' . a:group . ' ' . a:target
      let s:applied_hl_defs[a:group] = s:hl_sig(a:group)
    endif
  else
    execute 'highlight default link ' . a:group . ' ' . a:target
    if l:owned || s:hl_is_empty(l:before)
      let s:applied_hl_defs[a:group] = s:hl_sig(a:group)
    endif
  endif
endfunction

function! vice#compat#ensure_signs_defined() abort
  if has('nvim') || s:signs_defined
    return
  endif
  let l:idx = 1
  while l:idx <= s:hl_count
    call sign_define('ViceLineSign' . l:idx, {'linehl': 'ViceLine' . l:idx})
    let l:idx += 1
  endwhile
  call sign_define('ViceStaleSign', {'linehl': 'ViceStale'})
  call sign_define('ViceDiffAddSign', {'text': '+', 'texthl': 'ViceDiffAdd'})
  call sign_define('ViceDiffDeleteSign', {'text': '-', 'texthl': 'ViceDiffDelete'})
  call sign_define('ViceDiffChangeSign', {'text': '~', 'texthl': 'ViceDiffChange'})
  call sign_define('ViceMatrixBestSign', {'text': '*', 'texthl': 'ViceDiffAdd', 'linehl': 'ViceDiffAdd'})
  call sign_define('ViceMatrixWorstSign', {'text': '!', 'texthl': 'ViceDiffDelete', 'linehl': 'ViceDiffDelete'})
  call sign_define('ViceHeatCoolSign', {'linehl': 'ViceHeatCool'})
  call sign_define('ViceHeatWarmSign', {'linehl': 'ViceHeatWarm'})
  call sign_define('ViceHeatHotSign', {'linehl': 'ViceHeatHot'})
  call sign_define('ViceDebugPCSign', {'text': '=>', 'texthl': 'ViceDebugPC', 'linehl': 'ViceDebugPC'})
  for [l:kind, l:hl] in items(s:remark_hl)
    call sign_define(l:hl . 'Sign', {'text': s:remark_sign_text[l:kind], 'texthl': l:hl})
  endfor
  let s:signs_defined = 1
endfunction

function! vice#compat#define_default_highlights(...) abort
  let l:force = a:0 > 0 && a:1 ? 1 : 0
  if &background ==# 'light'
    let l:defs = [
          \ ['ViceLine1',  'ctermbg=195 guibg=#e6f2ff'],
          \ ['ViceLine2',  'ctermbg=194 guibg=#e6f7e6'],
          \ ['ViceLine3',  'ctermbg=225 guibg=#f5e6ff'],
          \ ['ViceLine4',  'ctermbg=230 guibg=#fff8e1'],
          \ ['ViceLine5',  'ctermbg=224 guibg=#ffe8ec'],
          \ ['ViceLine6',  'ctermbg=159 guibg=#e0f7fa'],
          \ ['ViceLine7',  'ctermbg=229 guibg=#f9fbe7'],
          \ ['ViceLine8',  'ctermbg=218 guibg=#fce4ec'],
          \ ['ViceLine9',  'ctermbg=157 guibg=#e8f5e9'],
          \ ['ViceLine10', 'ctermbg=189 guibg=#ede7f6'],
          \ ['ViceLine11', 'ctermbg=223 guibg=#fff3e0'],
          \ ['ViceLine12', 'ctermbg=153 guibg=#e1f5fe'],
          \ ['ViceLine13', 'ctermbg=254 guibg=#eeeeee'],
          \ ['ViceLine14', 'ctermbg=217 guibg=#fbe9e7'],
          \ ['ViceLine15', 'ctermbg=158 guibg=#e0f2f1'],
          \ ['ViceLine16', 'ctermbg=219 guibg=#f3e5f5'],
          \ ['ViceStale',  'ctermfg=244 guifg=#8a8a8a'],
          \ ['ViceRegHighlight', 'ctermbg=229 guibg=#fff3b0 cterm=underline gui=underline'],
          \ ['ViceHeatCool', 'ctermbg=194 guibg=#e8f5e9'],
          \ ['ViceHeatWarm', 'ctermbg=230 guibg=#fff3cd'],
          \ ['ViceHeatHot',  'ctermbg=224 guibg=#fde2e2'],
          \ ['ViceDebugPC',  'ctermbg=153 guibg=#d0e8ff cterm=bold gui=bold'],
          \ ['ViceRemarkMissed',   'ctermfg=166 guifg=#b35900 cterm=italic gui=italic'],
          \ ['ViceRemarkPassed',   'ctermfg=28  guifg=#2e7d32 cterm=italic gui=italic'],
          \ ['ViceRemarkAnalysis', 'ctermfg=244 guifg=#7a7a7a cterm=italic gui=italic'],
          \ ]
  else
    let l:defs = [
          \ ['ViceLine1',  'ctermbg=17  guibg=#1a2639'],
          \ ['ViceLine2',  'ctermbg=22  guibg=#1a2e22'],
          \ ['ViceLine3',  'ctermbg=53  guibg=#2c1d38'],
          \ ['ViceLine4',  'ctermbg=58  guibg=#332b18'],
          \ ['ViceLine5',  'ctermbg=52  guibg=#381d22'],
          \ ['ViceLine6',  'ctermbg=23  guibg=#173036'],
          \ ['ViceLine7',  'ctermbg=235 guibg=#292e1a'],
          \ ['ViceLine8',  'ctermbg=89  guibg=#361c2e'],
          \ ['ViceLine9',  'ctermbg=29  guibg=#1b3326'],
          \ ['ViceLine10', 'ctermbg=54  guibg=#211f3b'],
          \ ['ViceLine11', 'ctermbg=94  guibg=#382616'],
          \ ['ViceLine12', 'ctermbg=18  guibg=#182b3a'],
          \ ['ViceLine13', 'ctermbg=236 guibg=#2a2a2e'],
          \ ['ViceLine14', 'ctermbg=88  guibg=#36201c'],
          \ ['ViceLine15', 'ctermbg=237 guibg=#17332f'],
          \ ['ViceLine16', 'ctermbg=95  guibg=#2e1e36'],
          \ ['ViceStale',  'ctermfg=242 guifg=#6e7681'],
          \ ['ViceRegHighlight', 'ctermbg=60 guibg=#3a3f58 cterm=underline gui=underline'],
          \ ['ViceHeatCool', 'ctermbg=22  guibg=#172b1f'],
          \ ['ViceHeatWarm', 'ctermbg=58  guibg=#362c14'],
          \ ['ViceHeatHot',  'ctermbg=52  guibg=#3d1a1f'],
          \ ['ViceDebugPC',  'ctermbg=24  guibg=#1f3a52 cterm=bold gui=bold'],
          \ ['ViceRemarkMissed',   'ctermfg=215 guifg=#e5a050 cterm=italic gui=italic'],
          \ ['ViceRemarkPassed',   'ctermfg=114 guifg=#8fbf7f cterm=italic gui=italic'],
          \ ['ViceRemarkAnalysis', 'ctermfg=245 guifg=#8b949e cterm=italic gui=italic'],
          \ ]
  endif
  for [l:grp, l:attrs] in l:defs
    call s:apply_hl(l:force, l:grp, l:attrs)
  endfor
  for [l:grp, l:target] in [
        \ ['ViceDiffAdd', 'DiffAdd'],
        \ ['ViceDiffDelete', 'DiffDelete'],
        \ ['ViceDiffChange', 'DiffChange'],
        \ ['ViceMetric', 'Comment'],
        \ ['ViceJumpArrow', 'Special'],
        \ ['ViceInlined', 'Comment'],
        \ ['ViceDeadLine', 'Comment'],
        \ ]
    call s:apply_hl_link(l:force, l:grp, l:target)
  endfor
  call vice#compat#ensure_signs_defined()
endfunction

function! s:prune_heat_sync_caches() abort
  for l:k in keys(s:heat_active_bufs)
    if !bufexists(str2nr(l:k))
      call remove(s:heat_active_bufs, l:k)
    endif
  endfor
  for l:k in keys(s:saved_sync_items)
    if !bufexists(str2nr(l:k))
      call remove(s:saved_sync_items, l:k)
    endif
  endfor
endfunction

function! s:clear_sync_render(bufnr) abort
  if !bufexists(a:bufnr)
    return
  endif
  if has('nvim')
    call nvim_buf_clear_namespace(a:bufnr, s:nvim_hl_ns, 0, -1)
  else
    call sign_unplace('vice_hl', {'buffer': a:bufnr})
  endif
endfunction

function! s:render_sync_items(bufnr, items) abort
  if !bufexists(a:bufnr) || empty(a:items)
    return
  endif
  if has('nvim')
    let l:line_count = nvim_buf_line_count(a:bufnr)
    for l:item in a:items
      let l:lnum = l:item[0]
      if l:lnum < 1 || l:lnum > l:line_count
        continue
      endif
      let l:idx = ((l:item[1] - 1) % s:hl_count) + 1
      call nvim_buf_set_extmark(a:bufnr, s:nvim_hl_ns, l:lnum - 1, 0, {
            \ 'line_hl_group': 'ViceLine' . l:idx,
            \ 'priority': 10,
            \ })
    endfor
  else
    call vice#compat#ensure_signs_defined()
    let l:signs = []
    for l:item in a:items
      let l:lnum = l:item[0]
      if l:lnum < 1
        continue
      endif
      let l:idx = ((l:item[1] - 1) % s:hl_count) + 1
      call add(l:signs, {
            \ 'id': 0,
            \ 'group': 'vice_hl',
            \ 'name': 'ViceLineSign' . l:idx,
            \ 'buffer': a:bufnr,
            \ 'lnum': l:lnum,
            \ 'priority': 10,
            \ })
    endfor
    if !empty(l:signs)
      call sign_placelist(l:signs)
    endif
  endif
endfunction

function! vice#compat#is_heat_active(bufnr) abort
  return !empty(get(s:heat_active_bufs, string(a:bufnr), {}))
endfunction

function! vice#compat#set_heat_overlay(bufnr, overlay, active) abort
  call s:prune_heat_sync_caches()
  if !bufexists(a:bufnr)
    return 0
  endif
  let l:bkey = string(a:bufnr)
  let l:was_active = !empty(get(s:heat_active_bufs, l:bkey, {}))
  if a:active
    if !has_key(s:heat_active_bufs, l:bkey)
      let s:heat_active_bufs[l:bkey] = {}
    endif
    let s:heat_active_bufs[l:bkey][a:overlay] = 1
  elseif has_key(s:heat_active_bufs, l:bkey)
    if has_key(s:heat_active_bufs[l:bkey], a:overlay)
      call remove(s:heat_active_bufs[l:bkey], a:overlay)
    endif
    if empty(s:heat_active_bufs[l:bkey])
      call remove(s:heat_active_bufs, l:bkey)
    endif
  endif
  let l:is_active = !empty(get(s:heat_active_bufs, l:bkey, {}))
  if !l:was_active && l:is_active
    call s:clear_sync_render(a:bufnr)
  elseif l:was_active && !l:is_active
    let l:saved = get(s:saved_sync_items, l:bkey, [])
    if !empty(l:saved)
      call s:render_sync_items(a:bufnr, l:saved)
    endif
  endif
  return l:is_active
endfunction

function! vice#compat#forget_buffer(bufnr) abort
  let l:bkey = string(a:bufnr)
  if has_key(s:saved_sync_items, l:bkey)
    call remove(s:saved_sync_items, l:bkey)
  endif
  if has_key(s:heat_active_bufs, l:bkey)
    call remove(s:heat_active_bufs, l:bkey)
  endif
  call s:prune_heat_sync_caches()
endfunction

function! vice#compat#has_cached_sync(bufnr) abort
  return has_key(s:saved_sync_items, string(a:bufnr))
endfunction

function! vice#compat#clear_highlights(bufnr) abort
  call s:prune_heat_sync_caches()
  let l:bkey = string(a:bufnr)
  if has_key(s:saved_sync_items, l:bkey)
    call remove(s:saved_sync_items, l:bkey)
  endif
  call s:clear_sync_render(a:bufnr)
endfunction

" Replaces any existing sync highlights on a:bufnr with a:items (or defers
" rendering while a heat overlay is active on a:bufnr).
function! vice#compat#highlight_lines(bufnr, items) abort
  call s:prune_heat_sync_caches()
  if !bufexists(a:bufnr)
    return
  endif
  let l:bkey = string(a:bufnr)
  if empty(a:items)
    if has_key(s:saved_sync_items, l:bkey)
      call remove(s:saved_sync_items, l:bkey)
    endif
    call s:clear_sync_render(a:bufnr)
    return
  endif
  let s:saved_sync_items[l:bkey] = deepcopy(a:items)
  call s:clear_sync_render(a:bufnr)
  if vice#compat#is_heat_active(a:bufnr)
    return
  endif
  call s:render_sync_items(a:bufnr, a:items)
endfunction

function! vice#compat#highlight_line(bufnr, lnum, color_index) abort
  call vice#compat#highlight_lines(a:bufnr, [[a:lnum, a:color_index]])
endfunction

function! vice#compat#set_stale_dim(bufnr, enabled) abort
  if !bufexists(a:bufnr)
    return
  endif
  if has('nvim')
    call nvim_buf_clear_namespace(a:bufnr, s:nvim_stale_ns, 0, -1)
    if a:enabled
      let l:count = nvim_buf_line_count(a:bufnr)
      if l:count > 0
        call nvim_buf_set_extmark(a:bufnr, s:nvim_stale_ns, 0, 0, {
              \ 'end_row': l:count,
              \ 'hl_group': 'ViceStale',
              \ 'hl_eol': v:true,
              \ 'priority': 25,
              \ })
      endif
    endif
  else
    call sign_unplace('vice_stale', {'buffer': a:bufnr})
    if a:enabled
      call vice#compat#ensure_signs_defined()
      let l:count = len(getbufline(a:bufnr, 1, '$'))
      let l:signs = []
      let l:lnum = 1
      while l:lnum <= l:count
        call add(l:signs, {
              \ 'id': 0,
              \ 'group': 'vice_stale',
              \ 'name': 'ViceStaleSign',
              \ 'buffer': a:bufnr,
              \ 'lnum': l:lnum,
              \ 'priority': 25,
              \ })
        let l:lnum += 1
      endwhile
      if !empty(l:signs)
        call sign_placelist(l:signs)
      endif
    endif
  endif
endfunction

function! vice#compat#clear_diagnostics(src_bufnr) abort
  if !bufexists(a:src_bufnr)
    return
  endif
  if has('nvim')
    call v:lua.vim.diagnostic.reset(s:nvim_diag_ns, a:src_bufnr)
  else
    if !get(g:, 'vice_diagnostics_loclist', 1)
      return
    endif
    let l:winid = bufwinid(a:src_bufnr)
    if l:winid != -1
      let l:info = getloclist(l:winid, {'title': 1})
      if get(l:info, 'title', '') ==# 'vice diagnostics'
        call setloclist(l:winid, [], 'r', {'title': 'vice diagnostics'})
      endif
    endif
  endif
endfunction

function! vice#compat#set_diagnostics(src_bufnr, diagnostics) abort
  if !bufexists(a:src_bufnr)
    return
  endif
  if empty(a:diagnostics)
    call vice#compat#clear_diagnostics(a:src_bufnr)
    return
  endif

  if has('nvim')
    let l:items = []
    for l:d in a:diagnostics
      let l:lnum = get(l:d, 'line', v:null)
      let l:col = get(l:d, 'col', v:null)
      let l:sev_str = get(l:d, 'severity', 'error')
      let l:sev = l:sev_str ==# 'error' ? 1 : (l:sev_str ==# 'warning' ? 2 : 3)
      call add(l:items, {
            \ 'lnum': (type(l:lnum) == v:t_number && l:lnum >= 1) ? (l:lnum - 1) : 0,
            \ 'col': (type(l:col) == v:t_number && l:col >= 1) ? (l:col - 1) : 0,
            \ 'severity': l:sev,
            \ 'source': 'vice',
            \ 'message': get(l:d, 'message', ''),
            \ })
    endfor
    call v:lua.vim.diagnostic.set(s:nvim_diag_ns, a:src_bufnr, l:items, {})
  else
    if !get(g:, 'vice_diagnostics_loclist', 1)
      return
    endif
    let l:winid = bufwinid(a:src_bufnr)
    let l:qf_items = []
    for l:d in a:diagnostics
      let l:lnum = get(l:d, 'line', v:null)
      let l:col = get(l:d, 'col', v:null)
      let l:sev_str = get(l:d, 'severity', 'error')
      let l:type = l:sev_str ==# 'error' ? 'E' : (l:sev_str ==# 'warning' ? 'W' : 'I')
      call add(l:qf_items, {
            \ 'bufnr': a:src_bufnr,
            \ 'lnum': (type(l:lnum) == v:t_number && l:lnum >= 1) ? l:lnum : 1,
            \ 'col': (type(l:col) == v:t_number && l:col >= 1) ? l:col : 1,
            \ 'type': l:type,
            \ 'text': get(l:d, 'message', ''),
            \ })
    endfor
    if l:winid != -1
      call setloclist(l:winid, [], 'r', {'title': 'vice diagnostics', 'items': l:qf_items})
    endif
  endif
endfunction

function! vice#compat#notify(msg, level) abort
  if has('nvim')
    let l:lv = a:level ==# 'error' ? 4 : (a:level ==# 'warn' ? 3 : 2)
    call v:lua.vim.notify('[vice] ' . a:msg, l:lv)
  else
    if a:level ==# 'error'
      echohl ErrorMsg
    elseif a:level ==# 'warn'
      echohl WarningMsg
    else
      echohl MoreMsg
    endif
    echom '[vice] ' . a:msg
    echohl None
  endif
endfunction

function! vice#compat#clear_diff_cues(bufnr) abort
  if !bufexists(a:bufnr)
    return
  endif
  if has('nvim')
    call nvim_buf_clear_namespace(a:bufnr, s:nvim_diff_ns, 0, -1)
  else
    call sign_unplace('vice_diff', {'buffer': a:bufnr})
  endif
endfunction

function! vice#compat#apply_diff_cues(bufnr, cues) abort
  if !bufexists(a:bufnr)
    return
  endif
  call vice#compat#clear_diff_cues(a:bufnr)
  if empty(a:cues)
    return
  endif

  call vice#compat#apply_diff_cues_inner(a:bufnr, a:cues)
endfunction

function! vice#compat#apply_diff_cues_inner(bufnr, cues) abort
  if has('nvim')
    let l:max_ln = nvim_buf_line_count(a:bufnr)
    for [l:ln_str, l:tag] in items(a:cues)
      let l:ln = str2nr(l:ln_str)
      if l:ln < 1 || l:ln > l:max_ln
        continue
      endif
      let l:sign_txt = l:tag ==# 'added' ? '+' : (l:tag ==# 'removed' ? '-' : '~')
      let l:hl = l:tag ==# 'added' ? 'ViceDiffAdd' : (l:tag ==# 'removed' ? 'ViceDiffDelete' : 'ViceDiffChange')
      call nvim_buf_set_extmark(a:bufnr, s:nvim_diff_ns, l:ln - 1, 0, {
            \ 'sign_text': l:sign_txt,
            \ 'sign_hl_group': l:hl,
            \ 'priority': 15,
            \ })
    endfor
  else
    call vice#compat#ensure_signs_defined()
    for [l:ln_str, l:tag] in items(a:cues)
      let l:ln = str2nr(l:ln_str)
      if l:ln < 1
        continue
      endif
      let l:sname = l:tag ==# 'added' ? 'ViceDiffAddSign' : (l:tag ==# 'removed' ? 'ViceDiffDeleteSign' : 'ViceDiffChangeSign')
      call sign_place(0, 'vice_diff', l:sname, a:bufnr, {'lnum': l:ln, 'priority': 15})
    endfor
  endif
endfunction

let s:hover_winid = -1
let s:hover_origin_buf = -1
let s:hover_origin_line = -1

function! vice#compat#compute_hover_layout(lines, columns, lines_total, cur_row, cur_col) abort
  let l:cols = max([4, a:columns])
  let l:rows = max([4, a:lines_total])
  let l:max_w = max([1, l:cols - 4])
  let l:content_w = 1
  for l:ln in a:lines
    let l:dw = strdisplaywidth(l:ln)
    if l:dw > l:content_w
      let l:content_w = l:dw
    endif
  endfor
  let l:width = min([max([min([20, l:max_w]), l:content_w + 2]), l:max_w])
  let l:wrapped_h = 0
  for l:ln in a:lines
    let l:dw = max([1, strdisplaywidth(l:ln)])
    let l:wrapped_h += (l:dw + l:width - 1) / l:width
  endfor
  let l:max_h = max([1, l:rows - 4])
  let l:height = min([max([len(a:lines), l:wrapped_h, 1]), l:max_h])

  let l:outer_h = l:height + 2
  let l:outer_w = l:width + 2
  let l:space_below = max([0, l:rows - a:cur_row - 1])
  let l:space_above = max([0, a:cur_row - 1])
  let l:anchor = 'NW'
  let l:row = 1
  if l:space_below < l:outer_h && l:space_above > l:space_below
    let l:anchor = 'SW'
    let l:row = 0
    let l:avail_h = max([1, l:space_above - 2])
    if l:height > l:avail_h
      let l:height = l:avail_h
    endif
  elseif l:space_below < l:outer_h
    let l:avail_h = max([1, l:space_below - 2])
    if l:height > l:avail_h
      let l:height = l:avail_h
    endif
  endif

  let l:col = 0
  if a:cur_col - 1 + l:outer_w > l:cols
    let l:col = l:cols - l:outer_w - (a:cur_col - 1)
  endif
  return {
        \ 'relative': 'cursor',
        \ 'anchor': l:anchor,
        \ 'row': l:row,
        \ 'col': l:col,
        \ 'width': l:width,
        \ 'height': l:height,
        \ 'style': 'minimal',
        \ 'border': 'rounded',
        \ 'focusable': v:true,
        \ }
endfunction

function! s:maybe_close_hover() abort
  if s:hover_winid == -1
    return
  endif
  if win_getid() == s:hover_winid
    return
  endif
  call vice#compat#close_hover()
endfunction

function! vice#compat#focus_hover(...) abort
  if s:hover_winid == -1 || !has('nvim') || !nvim_win_is_valid(s:hover_winid)
    return 0
  endif
  if win_getid() == s:hover_winid
    return 1
  endif
  if a:0 >= 2 && (a:1 != s:hover_origin_buf || a:2 != s:hover_origin_line)
    return 0
  endif
  call nvim_set_current_win(s:hover_winid)
  return 1
endfunction

function! vice#compat#close_hover() abort
  if exists('#ViceHoverClose')
    silent! autocmd! ViceHoverClose
    silent! augroup! ViceHoverClose
  endif
  if s:hover_winid != -1
    if has('nvim')
      if nvim_win_is_valid(s:hover_winid)
        silent! call nvim_win_close(s:hover_winid, v:true)
      endif
    elseif exists('*popup_close')
      silent! call popup_close(s:hover_winid)
    endif
  endif
  let s:hover_winid = -1
  let s:hover_origin_buf = -1
  let s:hover_origin_line = -1
endfunction

function! vice#compat#show_hover(lines, ...) abort
  let g:vice_last_hover_lines = copy(a:lines)
  if empty(a:lines)
    return
  endif
  let l:origin_buf = a:0 >= 1 ? a:1 : bufnr('%')
  let l:origin_line = a:0 >= 2 ? a:2 : line('.')
  call vice#compat#close_hover()

  if has('nvim') && exists('*nvim_open_win') && !empty(nvim_list_uis())
    let l:split_lines = vice#compat#split_lines(a:lines)
    let l:buf = nvim_create_buf(v:false, v:true)
    call nvim_buf_set_lines(l:buf, 0, -1, v:false, l:split_lines)
    call setbufvar(l:buf, '&modifiable', 0)
    call setbufvar(l:buf, '&bufhidden', 'wipe')
    call setbufvar(l:buf, '&modeline', 0)
    let l:cfg = vice#compat#compute_hover_layout(l:split_lines, &columns, &lines, screenrow(), screencol())
    let s:hover_winid = nvim_open_win(l:buf, v:false, l:cfg)
    let s:hover_origin_buf = l:origin_buf
    let s:hover_origin_line = l:origin_line
    silent! call win_execute(s:hover_winid, 'setlocal wrap nospell nonumber norelativenumber')
    call nvim_buf_set_keymap(l:buf, 'n', 'q', ':<C-u>call vice#compat#close_hover()<CR>', {'noremap': v:true, 'silent': v:true})
    call nvim_buf_set_keymap(l:buf, 'n', '<Esc>', ':<C-u>call vice#compat#close_hover()<CR>', {'noremap': v:true, 'silent': v:true})
    augroup ViceHoverClose
      autocmd!
      autocmd CursorMoved,CursorMovedI,InsertEnter,WinEnter * call s:maybe_close_hover()
      execute 'autocmd BufWipeout <buffer=' . l:buf . '> call vice#compat#close_hover()'
    augroup END
    return
  endif

  if !has('nvim') && exists('*popup_atcursor') && has('popupwin')
    try
      let s:hover_winid = popup_atcursor(a:lines, {
            \ 'border': [1, 1, 1, 1],
            \ 'padding': [0, 1, 0, 1],
            \ 'moved': 'any',
            \ })
      return
    catch
      " Fallback to echom in headless / --not-a-term sessions
    endtry
  endif

  echohl Title
  echom a:lines[0]
  echohl None
  for l:extra in a:lines[1:]
    echom '  ' . l:extra
  endfor
endfunction

function! vice#compat#show_peek(lines, ft, ...) abort
  let g:vice_last_hover_lines = copy(a:lines)
  if empty(a:lines)
    return
  endif
  let l:origin_buf = a:0 >= 1 ? a:1 : bufnr('%')
  let l:origin_line = a:0 >= 2 ? a:2 : line('.')
  let l:ft = empty(a:ft) ? 'asm' : a:ft
  call vice#compat#close_hover()

  if has('nvim') && exists('*nvim_open_win') && !empty(nvim_list_uis())
    let l:split_lines = vice#compat#split_lines(a:lines)
    let l:buf = nvim_create_buf(v:false, v:true)
    call setbufvar(l:buf, '&buftype', 'nofile')
    call setbufvar(l:buf, '&swapfile', 0)
    call setbufvar(l:buf, '&modeline', 0)
    call setbufvar(l:buf, '&bufhidden', 'wipe')
    call nvim_buf_set_lines(l:buf, 0, -1, v:false, l:split_lines)
    call setbufvar(l:buf, '&filetype', l:ft)
    call setbufvar(l:buf, '&modifiable', 0)
    let l:cfg = vice#compat#compute_hover_layout(l:split_lines, &columns, &lines, screenrow(), screencol())
    let s:hover_winid = nvim_open_win(l:buf, v:false, l:cfg)
    let l:wid = s:hover_winid
    let s:hover_origin_buf = l:origin_buf
    let s:hover_origin_line = l:origin_line
    silent! call win_execute(s:hover_winid, 'setlocal nowrap nospell nonumber norelativenumber')
    call nvim_buf_set_keymap(l:buf, 'n', 'q', ':<C-u>call vice#compat#close_hover()<CR>', {'noremap': v:true, 'silent': v:true})
    call nvim_buf_set_keymap(l:buf, 'n', '<Esc>', ':<C-u>call vice#compat#close_hover()<CR>', {'noremap': v:true, 'silent': v:true})
    augroup ViceHoverClose
      autocmd!
      autocmd CursorMoved,CursorMovedI,InsertEnter,WinEnter * call s:maybe_close_hover()
      execute 'autocmd BufLeave * call timer_start(0, {-> s:hover_winid == ' . l:wid . ' ? s:maybe_close_hover() : 0})'
      execute 'autocmd BufWipeout <buffer=' . l:buf . '> call vice#compat#close_hover()'
    augroup END
    return
  endif

  if !has('nvim') && exists('*popup_atcursor') && has('popupwin')
    try
      let s:hover_winid = popup_atcursor(vice#compat#split_lines(a:lines), {
            \ 'border': [],
            \ 'padding': [0, 1, 0, 1],
            \ 'moved': 'any',
            \ 'close': 'click',
            \ })
      if s:hover_winid > 0
        silent! call setbufvar(winbufnr(s:hover_winid), '&filetype', l:ft)
      endif
      return
    catch
      " Fallback to echom in headless / --not-a-term sessions
    endtry
  endif

  echohl Title
  echom a:lines[0]
  echohl None
  for l:extra in a:lines[1:]
    echom '  ' . l:extra
  endfor
endfunction

" ---------------------------------------------------------------------------
" Coordinated stacked EOL virtual text layers (metrics, source_heat, profile, remarks)
" ---------------------------------------------------------------------------

function! s:ensure_prop_type(name, hl, priority) abort
  if !has('textprop') || !exists('*prop_add') || !exists('*prop_type_add')
    return 0
  endif
  if empty(prop_type_get(a:name))
    silent! call prop_type_add(a:name, {'highlight': a:hl, 'priority': a:priority, 'combine': 1})
  endif
  return 1
endfunction

function! s:eol_clear_layer_render(bufnr, layer) abort
  if !bufexists(a:bufnr)
    return
  endif
  if has('nvim')
    let l:ns = get(s:eol_layer_ns, a:layer, 0)
    if l:ns
      call nvim_buf_clear_namespace(a:bufnr, l:ns, 0, -1)
    endif
  elseif has('textprop') && exists('*prop_remove')
    for l:ptype in get(s:eol_layer_prop_types, a:layer, [])
      if !empty(prop_type_get(l:ptype))
        silent! call prop_remove({'type': l:ptype, 'bufnr': a:bufnr, 'all': 1})
      endif
    endfor
  endif
endfunction

function! s:render_eol_layers(bufnr) abort
  if !bufexists(a:bufnr)
    return
  endif
  let l:bkey = string(a:bufnr)
  let l:buf_layers = get(s:eol_layers, l:bkey, {})
  let l:max_ln = has('nvim') ? nvim_buf_line_count(a:bufnr) : len(getbufline(a:bufnr, 1, '$'))
  let l:line_has_text = {}

  for l:layer in s:eol_layer_order
    call s:eol_clear_layer_render(a:bufnr, l:layer)
    let l:entries = get(l:buf_layers, l:layer, {})
    if empty(l:entries)
      continue
    endif
    let l:prio = get(s:eol_layer_priority, l:layer, 16)
    let l:ns = get(s:eol_layer_ns, l:layer, 0)
    for [l:ln_str, l:entry] in items(l:entries)
      let l:ln = str2nr(l:ln_str)
      if l:ln < 1 || l:ln > l:max_ln
        continue
      endif
      let l:raw_text = get(l:entry, 'text', '')
      let l:prefix = has_key(l:line_has_text, l:ln_str) ? '  · ' : '  '
      if !empty(l:raw_text)
        let l:line_has_text[l:ln_str] = 1
      endif
      if has('nvim')
        let l:opts = {'priority': l:prio}
        if has_key(l:entry, 'line_hl') && !empty(l:entry.line_hl)
          let l:opts.line_hl_group = l:entry.line_hl
        endif
        if !empty(l:raw_text)
          let l:opts.virt_text = [[l:prefix . l:raw_text, l:entry.hl]]
          let l:opts.virt_text_pos = 'eol'
        endif
        call nvim_buf_set_extmark(a:bufnr, l:ns, l:ln - 1, 0, l:opts)
      elseif !empty(l:raw_text) && has('textprop') && exists('*prop_add') && exists('*prop_type_add')
        if s:ensure_prop_type(l:entry.prop_type, l:entry.hl, l:prio)
          try
            call prop_add(l:ln, 0, {
                  \ 'bufnr': a:bufnr,
                  \ 'type': l:entry.prop_type,
                  \ 'text': l:prefix . l:raw_text,
                  \ 'text_align': 'after',
                  \ })
          catch
            " Older Vim 8.2 without virtual text props: skip silently
            break
          endtry
        endif
      endif
    endfor
  endfor
endfunction

function! s:set_eol_layer(bufnr, layer, entries) abort
  for l:k in keys(s:eol_layers)
    if !bufexists(str2nr(l:k))
      call remove(s:eol_layers, l:k)
    endif
  endfor
  if !bufexists(a:bufnr)
    return
  endif
  let l:bkey = string(a:bufnr)
  if empty(a:entries)
    if has_key(s:eol_layers, l:bkey) && has_key(s:eol_layers[l:bkey], a:layer)
      call remove(s:eol_layers[l:bkey], a:layer)
      if empty(s:eol_layers[l:bkey])
        call remove(s:eol_layers, l:bkey)
      endif
    endif
  else
    if !has_key(s:eol_layers, l:bkey)
      let s:eol_layers[l:bkey] = {}
    endif
    let s:eol_layers[l:bkey][a:layer] = a:entries
  endif
  call s:render_eol_layers(a:bufnr)
endfunction

function! s:clear_eol_layer(bufnr, layer) abort
  let l:bkey = string(a:bufnr)
  if has_key(s:eol_layers, l:bkey) && has_key(s:eol_layers[l:bkey], a:layer)
    call remove(s:eol_layers[l:bkey], a:layer)
    if empty(s:eol_layers[l:bkey])
      call remove(s:eol_layers, l:bkey)
    endif
  endif
  if bufexists(a:bufnr)
    call s:render_eol_layers(a:bufnr)
  endif
endfunction

function! vice#compat#get_eol_layers(bufnr) abort
  return deepcopy(get(s:eol_layers, string(a:bufnr), {}))
endfunction

function! vice#compat#clear_metrics(bufnr) abort
  call s:clear_eol_layer(a:bufnr, 'metrics')
endfunction

function! vice#compat#clear_reg_highlights(bufnr) abort
  if !bufexists(a:bufnr)
    return
  endif
  if has('nvim')
    call nvim_buf_clear_namespace(a:bufnr, s:nvim_reg_ns, 0, -1)
    return
  endif
  for l:wkey in keys(s:vim_reg_matches)
    if win_id2tabwin(str2nr(l:wkey)) == [0, 0]
      call remove(s:vim_reg_matches, l:wkey)
    endif
  endfor
  for l:winid in win_findbuf(a:bufnr)
    let l:wkey = string(l:winid)
    for l:mid in get(s:vim_reg_matches, l:wkey, [])
      silent! call matchdelete(l:mid, l:winid)
    endfor
    if has_key(s:vim_reg_matches, l:wkey)
      call remove(s:vim_reg_matches, l:wkey)
    endif
  endfor
endfunction

function! vice#compat#set_reg_highlights(bufnr, spans) abort
  if !bufexists(a:bufnr)
    return 0
  endif
  call vice#compat#clear_reg_highlights(a:bufnr)
  if empty(a:spans)
    return 0
  endif

  if has('nvim')
    let l:max_ln = nvim_buf_line_count(a:bufnr)
    let l:applied = 0
    for l:sp in a:spans
      let l:ln = l:sp[0]
      let l:col0 = l:sp[1] - 1
      let l:len = l:sp[2]
      if l:ln < 1 || l:ln > l:max_ln || l:col0 < 0 || l:len < 1
        continue
      endif
      call nvim_buf_set_extmark(a:bufnr, s:nvim_reg_ns, l:ln - 1, l:col0, {
            \ 'end_row': l:ln - 1,
            \ 'end_col': l:col0 + l:len,
            \ 'hl_group': 'ViceRegHighlight',
            \ 'priority': 30,
            \ })
      let l:applied += 1
    endfor
    return l:applied
  endif

  let l:wins = win_findbuf(a:bufnr)
  if empty(l:wins)
    return 0
  endif
  let l:applied = 0
  for l:winid in l:wins
    let l:wkey = string(l:winid)
    let l:ids = []
    let l:i = 0
    while l:i < len(a:spans)
      let l:chunk = a:spans[l:i : l:i + 7]
      let l:mid = matchaddpos('ViceRegHighlight', l:chunk, 30, -1, {'window': l:winid})
      if l:mid > 0
        call add(l:ids, l:mid)
        if l:winid == l:wins[0]
          let l:applied += len(l:chunk)
        endif
      endif
      let l:i += 8
    endwhile
    if !empty(l:ids)
      let s:vim_reg_matches[l:wkey] = l:ids
    endif
  endfor
  return l:applied
endfunction

function! vice#compat#set_metrics(bufnr, counts) abort
  if !bufexists(a:bufnr)
    return
  endif
  if empty(a:counts)
    call s:clear_eol_layer(a:bufnr, 'metrics')
    return
  endif

  let l:entries = {}
  let l:max_ln = has('nvim') ? nvim_buf_line_count(a:bufnr) : len(getbufline(a:bufnr, 1, '$'))
  for [l:ln_str, l:cnt] in items(a:counts)
    let l:ln = str2nr(l:ln_str)
    if l:ln < 1 || l:ln > l:max_ln || l:cnt < 1
      continue
    endif
    let l:label = '[' . l:cnt . (l:cnt == 1 ? ' insn]' : ' insns]')
    let l:entries[string(l:ln)] = {'text': l:label, 'hl': 'ViceMetric', 'prop_type': 'ViceMetricProp'}
  endfor
  call s:set_eol_layer(a:bufnr, 'metrics', l:entries)
endfunction

function! vice#compat#clear_jumps(bufnr) abort
  if !bufexists(a:bufnr)
    return
  endif
  if has('nvim')
    call nvim_buf_clear_namespace(a:bufnr, s:nvim_jumps_ns, 0, -1)
  elseif has('textprop') && exists('*prop_remove') && s:jump_prop_defined
    silent! call prop_remove({'type': 'ViceJumpProp', 'bufnr': a:bufnr, 'all': 1})
  endif
endfunction

function! vice#compat#set_jumps(bufnr, gutter_map) abort
  if !bufexists(a:bufnr)
    return 0
  endif
  call vice#compat#clear_jumps(a:bufnr)
  if empty(a:gutter_map)
    return 0
  endif

  let l:applied = 0
  if has('nvim')
    let l:max_ln = nvim_buf_line_count(a:bufnr)
    for [l:ln_str, l:text] in items(a:gutter_map)
      let l:ln = str2nr(l:ln_str)
      if l:ln < 1 || l:ln > l:max_ln || empty(l:text)
        continue
      endif
      call nvim_buf_set_extmark(a:bufnr, s:nvim_jumps_ns, l:ln - 1, 0, {
            \ 'virt_text': [[l:text, 'ViceJumpArrow']],
            \ 'virt_text_pos': 'inline',
            \ 'priority': 18,
            \ })
      let l:applied += 1
    endfor
  elseif has('textprop') && exists('*prop_add') && exists('*prop_type_add')
    if !s:jump_prop_defined
      if empty(prop_type_get('ViceJumpProp'))
        silent! call prop_type_add('ViceJumpProp', {'highlight': 'ViceJumpArrow'})
      endif
      let s:jump_prop_defined = 1
    endif
    let l:max_ln = len(getbufline(a:bufnr, 1, '$'))
    for [l:ln_str, l:text] in items(a:gutter_map)
      let l:ln = str2nr(l:ln_str)
      if l:ln < 1 || l:ln > l:max_ln || empty(l:text)
        continue
      endif
      try
        call prop_add(l:ln, 1, {
              \ 'bufnr': a:bufnr,
              \ 'type': 'ViceJumpProp',
              \ 'text': l:text,
              \ })
        let l:applied += 1
      catch
        break
      endtry
    endfor
  endif
  return l:applied
endfunction

function! s:clear_heatmap_render(bufnr) abort
  if !bufexists(a:bufnr)
    return
  endif
  if has('nvim')
    call nvim_buf_clear_namespace(a:bufnr, s:nvim_heatmap_ns, 0, -1)
  else
    call sign_unplace('vice_heatmap', {'buffer': a:bufnr})
    if has('textprop') && exists('*prop_remove') && s:heat_prop_defined
      silent! call prop_remove({'type': 'ViceHeatProp', 'bufnr': a:bufnr, 'all': 1})
    endif
  endif
endfunction

function! vice#compat#clear_heatmap(bufnr) abort
  call s:clear_heatmap_render(a:bufnr)
  call vice#compat#set_heat_overlay(a:bufnr, 'heatmap', 0)
endfunction

function! vice#compat#set_heatmap(bufnr, metrics) abort
  if !bufexists(a:bufnr)
    return 0
  endif
  call s:clear_heatmap_render(a:bufnr)
  if empty(a:metrics)
    call vice#compat#set_heat_overlay(a:bufnr, 'heatmap', 0)
    return 0
  endif

  let l:applied = 0
  if has('nvim')
    let l:max_ln = nvim_buf_line_count(a:bufnr)
    for l:m in a:metrics
      let l:ln = get(l:m, 'asm_line', 0)
      if l:ln < 1 || l:ln > l:max_ln
        continue
      endif
      let l:heat = get(l:m, 'heat', 'cool')
      let l:hl = l:heat ==# 'hot' ? 'ViceHeatHot' : (l:heat ==# 'warm' ? 'ViceHeatWarm' : 'ViceHeatCool')
      let l:badge = '  ' . get(l:m, 'badge', '')
      call nvim_buf_set_extmark(a:bufnr, s:nvim_heatmap_ns, l:ln - 1, 0, {
            \ 'line_hl_group': l:hl,
            \ 'virt_text': [[l:badge, 'ViceMetric']],
            \ 'virt_text_pos': 'eol',
            \ 'priority': 22,
            \ })
      let l:applied += 1
    endfor
  else
    call vice#compat#ensure_signs_defined()
    let l:max_ln = len(getbufline(a:bufnr, 1, '$'))
    let l:signs = []
    if has('textprop') && exists('*prop_add') && exists('*prop_type_add') && !s:heat_prop_defined
      if empty(prop_type_get('ViceHeatProp'))
        silent! call prop_type_add('ViceHeatProp', {'highlight': 'ViceMetric'})
      endif
      let s:heat_prop_defined = 1
    endif
    let l:props_ok = s:heat_prop_defined
    for l:m in a:metrics
      let l:ln = get(l:m, 'asm_line', 0)
      if l:ln < 1 || l:ln > l:max_ln
        continue
      endif
      let l:heat = get(l:m, 'heat', 'cool')
      let l:sname = l:heat ==# 'hot' ? 'ViceHeatHotSign' : (l:heat ==# 'warm' ? 'ViceHeatWarmSign' : 'ViceHeatCoolSign')
      call add(l:signs, {
            \ 'id': 0,
            \ 'group': 'vice_heatmap',
            \ 'name': l:sname,
            \ 'buffer': a:bufnr,
            \ 'lnum': l:ln,
            \ 'priority': 22,
            \ })
      if l:props_ok
        try
          call prop_add(l:ln, 0, {
                \ 'bufnr': a:bufnr,
                \ 'type': 'ViceHeatProp',
                \ 'text': '  ' . get(l:m, 'badge', ''),
                \ 'text_align': 'after',
                \ })
        catch
          let l:props_ok = 0
        endtry
      endif
      let l:applied += 1
    endfor
    if !empty(l:signs)
      call sign_placelist(l:signs)
    endif
  endif
  call vice#compat#set_heat_overlay(a:bufnr, 'heatmap', l:applied > 0)
  return l:applied
endfunction

function! vice#compat#clear_source_heat(bufnr) abort
  if !has('nvim') && bufexists(a:bufnr)
    call sign_unplace('vice_source_heat', {'buffer': a:bufnr})
  endif
  call s:clear_eol_layer(a:bufnr, 'source_heat')
  call vice#compat#set_heat_overlay(a:bufnr, 'source_heat', 0)
endfunction

" items: list of source_cost line dicts ({'line', 'heat', 'badge', ...}).
" Returns 'virtual', 'signs', or 'none'.
function! vice#compat#set_source_heat(bufnr, items) abort
  if !bufexists(a:bufnr)
    return 'none'
  endif
  if !has('nvim')
    call sign_unplace('vice_source_heat', {'buffer': a:bufnr})
  endif
  if empty(a:items)
    call s:clear_eol_layer(a:bufnr, 'source_heat')
    call vice#compat#set_heat_overlay(a:bufnr, 'source_heat', 0)
    return 'none'
  endif

  let l:max_ln = has('nvim') ? nvim_buf_line_count(a:bufnr) : len(getbufline(a:bufnr, 1, '$'))
  let l:has_virt = has('nvim') || (has('patch-9.0.0121') && has('textprop') && exists('*prop_add') && exists('*prop_type_add'))
  let l:entries = {}
  let l:signs = []
  if !has('nvim')
    call vice#compat#ensure_signs_defined()
  endif
  for l:item in a:items
    let l:ln = get(l:item, 'line', 0)
    if l:ln < 1 || l:ln > l:max_ln
      continue
    endif
    let l:heat = get(l:item, 'heat', 'cool')
    let l:hl = l:heat ==# 'hot' ? 'ViceHeatHot' : (l:heat ==# 'warm' ? 'ViceHeatWarm' : 'ViceHeatCool')
    let l:entries[string(l:ln)] = {
          \ 'text': get(l:item, 'badge', ''),
          \ 'hl': 'ViceMetric',
          \ 'line_hl': l:hl,
          \ 'prop_type': 'ViceSourceHeatProp',
          \ }
    if !has('nvim')
      let l:sname = l:heat ==# 'hot' ? 'ViceHeatHotSign' : (l:heat ==# 'warm' ? 'ViceHeatWarmSign' : 'ViceHeatCoolSign')
      call add(l:signs, {
            \ 'id': 0,
            \ 'group': 'vice_source_heat',
            \ 'name': l:sname,
            \ 'buffer': a:bufnr,
            \ 'lnum': l:ln,
            \ 'priority': 18,
            \ })
    endif
  endfor
  if !has('nvim') && !empty(l:signs)
    call sign_placelist(l:signs)
  endif
  call vice#compat#set_heat_overlay(a:bufnr, 'source_heat', !empty(l:entries))
  if l:has_virt
    call s:set_eol_layer(a:bufnr, 'source_heat', l:entries)
    return 'virtual'
  endif
  call s:clear_eol_layer(a:bufnr, 'source_heat')
  return 'signs'
endfunction

function! vice#compat#clear_dead_lines(bufnr) abort
  if has('nvim')
    if bufexists(a:bufnr)
      call nvim_buf_clear_namespace(a:bufnr, s:nvim_dead_line_ns, 0, -1)
    endif
    return
  endif
  let l:key = string(a:bufnr)
  if has_key(s:dead_line_matches, l:key)
    for l:entry in remove(s:dead_line_matches, l:key)
      try
        call matchdelete(l:entry[1], l:entry[0])
      catch
      endtry
    endfor
  endif
endfunction

function! vice#compat#set_dead_lines(bufnr, lines) abort
  if !bufexists(a:bufnr)
    return 0
  endif
  call vice#compat#clear_dead_lines(a:bufnr)
  if type(a:lines) != v:t_list || empty(a:lines)
    return 0
  endif
  let l:max_ln = has('nvim') ? nvim_buf_line_count(a:bufnr) : len(getbufline(a:bufnr, 1, '$'))
  let l:seen = {}
  let l:count = 0
  if has('nvim')
    for l:raw in a:lines
      if type(l:raw) != v:t_number || l:raw < 1 || l:raw > l:max_ln || has_key(l:seen, l:raw)
        continue
      endif
      let l:seen[l:raw] = 1
      " Priority 150 sits above Tree-sitter (100) and LSP semantic tokens (125).
      call nvim_buf_set_extmark(a:bufnr, s:nvim_dead_line_ns, l:raw - 1, 0, {
            \ 'end_row': l:raw,
            \ 'hl_group': 'ViceDeadLine',
            \ 'hl_eol': v:true,
            \ 'priority': 150,
            \ })
      let l:count += 1
    endfor
    return l:count
  endif
  let l:valid = []
  for l:raw in a:lines
    if type(l:raw) != v:t_number || l:raw < 1 || l:raw > l:max_ln || has_key(l:seen, l:raw)
      continue
    endif
    let l:seen[l:raw] = 1
    call add(l:valid, [l:raw])
  endfor
  if empty(l:valid)
    return 0
  endif
  let l:key = string(a:bufnr)
  let s:dead_line_matches[l:key] = []
  let l:wins = win_findbuf(a:bufnr)
  for l:wid in l:wins
    let l:idx = 0
    while l:idx < len(l:valid)
      let l:chunk = l:valid[l:idx : l:idx + 7]
      try
        let l:mid = matchaddpos('ViceDeadLine', l:chunk, 50, -1, {'window': l:wid})
        if l:mid > 0
          call add(s:dead_line_matches[l:key], [l:wid, l:mid])
        endif
      catch
      endtry
      let l:idx += 8
    endwhile
  endfor
  return len(l:valid)
endfunction

function! vice#compat#clear_profile_eol(bufnr) abort
  call s:clear_eol_layer(a:bufnr, 'profile')
endfunction

function! vice#compat#set_profile_eol(bufnr, entries) abort
  call s:set_eol_layer(a:bufnr, 'profile', a:entries)
endfunction

function! vice#compat#clear_inlined(bufnr) abort
  if !bufexists(a:bufnr)
    return
  endif
  if has('nvim')
    call nvim_buf_clear_namespace(a:bufnr, s:nvim_inlined_ns, 0, -1)
  elseif has('textprop') && exists('*prop_remove') && s:inlined_prop_defined
    silent! call prop_remove({'type': 'ViceInlinedProp', 'bufnr': a:bufnr, 'all': 1})
  endif
endfunction

function! vice#compat#set_inlined(bufnr, notes) abort
  if !bufexists(a:bufnr)
    return 0
  endif
  call vice#compat#clear_inlined(a:bufnr)
  if empty(a:notes)
    return 0
  endif

  let l:applied = 0
  if has('nvim')
    let l:max_ln = nvim_buf_line_count(a:bufnr)
    for [l:ln_str, l:label] in items(a:notes)
      let l:ln = str2nr(l:ln_str)
      if l:ln < 1 || l:ln > l:max_ln || empty(l:label)
        continue
      endif
      call nvim_buf_set_extmark(a:bufnr, s:nvim_inlined_ns, l:ln - 1, 0, {
            \ 'virt_text': [[l:label, 'ViceInlined']],
            \ 'virt_text_pos': 'eol',
            \ 'priority': 19,
            \ })
      let l:applied += 1
    endfor
  elseif has('textprop') && exists('*prop_add') && exists('*prop_type_add')
    if !s:inlined_prop_defined
      if empty(prop_type_get('ViceInlinedProp'))
        silent! call prop_type_add('ViceInlinedProp', {'highlight': 'ViceInlined'})
      endif
      let s:inlined_prop_defined = 1
    endif
    let l:max_ln = len(getbufline(a:bufnr, 1, '$'))
    for [l:ln_str, l:label] in items(a:notes)
      let l:ln = str2nr(l:ln_str)
      if l:ln < 1 || l:ln > l:max_ln || empty(l:label)
        continue
      endif
      try
        call prop_add(l:ln, 0, {
              \ 'bufnr': a:bufnr,
              \ 'type': 'ViceInlinedProp',
              \ 'text': l:label,
              \ 'text_align': 'after',
              \ })
        let l:applied += 1
      catch
        break
      endtry
    endfor
  endif
  return l:applied
endfunction

" ---------------------------------------------------------------------------
" Optimization remarks: Neovim extmark virtual text, Vim 9 virtual-text props,
" Vim 8.2 (or g:vice_remarks_virtual_text = 0) fallback to bufnr-keyed signs.
" ---------------------------------------------------------------------------

function! vice#compat#remark_highlight(kind) abort
  return get(s:remark_hl, a:kind, 'ViceRemarkAnalysis')
endfunction

function! vice#compat#clear_remarks(bufnr) abort
  if bufexists(a:bufnr)
    if has('nvim')
      call nvim_buf_clear_namespace(a:bufnr, s:nvim_remarks_signs_ns, 0, -1)
    else
      call sign_unplace('vice_remarks', {'buffer': a:bufnr})
    endif
  endif
  call s:clear_eol_layer(a:bufnr, 'remarks')
endfunction

function! s:ensure_remark_props() abort
  if s:remark_props_defined
    return 1
  endif
  if !has('textprop') || !exists('*prop_add') || !exists('*prop_type_add')
    return 0
  endif
  for l:hl in values(s:remark_hl)
    call s:ensure_prop_type(l:hl . 'Prop', l:hl, s:eol_layer_priority.remarks)
  endfor
  let s:remark_props_defined = 1
  return 1
endfunction

" by_line: {'<lnum>': {'line', 'kind', 'label', ...}} (see vice#view#group_remarks_by_line).
" Returns the display backend used: 'virtual', 'signs' or 'none'.
function! vice#compat#set_remarks(bufnr, by_line) abort
  if !bufexists(a:bufnr)
    return 'none'
  endif
  if has('nvim')
    call nvim_buf_clear_namespace(a:bufnr, s:nvim_remarks_signs_ns, 0, -1)
  else
    call sign_unplace('vice_remarks', {'buffer': a:bufnr})
  endif
  if empty(a:by_line)
    call s:clear_eol_layer(a:bufnr, 'remarks')
    return 'none'
  endif
  let l:virtual = get(g:, 'vice_remarks_virtual_text', 1)
  let l:max_ln = has('nvim') ? nvim_buf_line_count(a:bufnr) : len(getbufline(a:bufnr, 1, '$'))

  if l:virtual && (has('nvim') || (has('patch-9.0.0121') && s:ensure_remark_props()))
    let l:entries = {}
    for l:g in values(a:by_line)
      let l:ln = get(l:g, 'line', 0)
      if l:ln < 1 || l:ln > l:max_ln
        continue
      endif
      let l:hl = vice#compat#remark_highlight(l:g.kind)
      let l:entries[string(l:ln)] = {'text': l:g.label, 'hl': l:hl, 'prop_type': l:hl . 'Prop'}
    endfor
    call s:set_eol_layer(a:bufnr, 'remarks', l:entries)
    return 'virtual'
  endif

  call s:clear_eol_layer(a:bufnr, 'remarks')
  if has('nvim')
    for l:g in values(a:by_line)
      let l:ln = get(l:g, 'line', 0)
      if l:ln < 1 || l:ln > l:max_ln
        continue
      endif
      let l:hl = vice#compat#remark_highlight(l:g.kind)
      call nvim_buf_set_extmark(a:bufnr, s:nvim_remarks_signs_ns, l:ln - 1, 0, {
            \ 'priority': s:eol_layer_priority.remarks,
            \ 'sign_text': get(s:remark_sign_text, l:g.kind, 'R?'),
            \ 'sign_hl_group': l:hl,
            \ })
    endfor
    return 'signs'
  endif

  call vice#compat#ensure_signs_defined()
  let l:signs = []
  for l:g in values(a:by_line)
    let l:ln = get(l:g, 'line', 0)
    if l:ln < 1 || l:ln > l:max_ln
      continue
    endif
    call add(l:signs, {
          \ 'id': 0,
          \ 'group': 'vice_remarks',
          \ 'name': vice#compat#remark_highlight(l:g.kind) . 'Sign',
          \ 'buffer': a:bufnr,
          \ 'lnum': l:ln,
          \ 'priority': 15,
          \ })
  endfor
  if !empty(l:signs)
    call sign_placelist(l:signs)
  endif
  return 'signs'
endfunction

function! vice#compat#clear_debug_pc(bufnr) abort
  if !bufexists(a:bufnr)
    return
  endif
  if has('nvim')
    call nvim_buf_clear_namespace(a:bufnr, s:nvim_debug_pc_ns, 0, -1)
    return
  endif
  call sign_unplace('vice_debug_pc', {'buffer': a:bufnr})
endfunction

function! vice#compat#set_debug_pc(bufnr, asm_lines) abort
  if !bufexists(a:bufnr)
    return
  endif
  call vice#compat#clear_debug_pc(a:bufnr)
  if empty(a:asm_lines)
    return
  endif
  if has('nvim')
    let l:max_ln = nvim_buf_line_count(a:bufnr)
    for l:ln in a:asm_lines
      if l:ln < 1 || l:ln > l:max_ln
        continue
      endif
      call nvim_buf_set_extmark(a:bufnr, s:nvim_debug_pc_ns, l:ln - 1, 0, {
            \ 'line_hl_group': 'ViceDebugPC',
            \ 'sign_text': '=>',
            \ 'sign_hl_group': 'ViceDebugPC',
            \ 'priority': 200,
            \ })
    endfor
    return
  endif
  call vice#compat#ensure_signs_defined()
  let l:max_ln = len(getbufline(a:bufnr, 1, '$'))
  let l:signs = []
  for l:ln in a:asm_lines
    if l:ln < 1 || l:ln > l:max_ln
      continue
    endif
    call add(l:signs, {
          \ 'id': 0,
          \ 'group': 'vice_debug_pc',
          \ 'name': 'ViceDebugPCSign',
          \ 'buffer': a:bufnr,
          \ 'lnum': l:ln,
          \ 'priority': 30,
          \ })
  endfor
  if !empty(l:signs)
    call sign_placelist(l:signs)
  endif
endfunction
