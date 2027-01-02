" autoload/vice/core.vim — Buffer-scoped multi-pane session manager for vice

let g:vice_loaded_core = 1
let s:sessions = {}
let s:dst_to_pane = {}
let s:inspect_bufs = {}
let s:pane_seq = 0

function! vice#core#get_inspect_buf(src_bufnr) abort
  return get(s:inspect_bufs, string(a:src_bufnr), -1)
endfunction

function! vice#core#all_sessions() abort
  return s:sessions
endfunction

function! vice#core#get_session(bufnr) abort
  let l:key = string(a:bufnr)
  if has_key(s:sessions, l:key)
    return s:sessions[l:key]
  endif
  if has_key(s:dst_to_pane, l:key)
    let l:src_key = string(s:dst_to_pane[l:key].src_bufnr)
    return get(s:sessions, l:src_key, {})
  endif
  return {}
endfunction

function! vice#core#get_pane_for_buf(bufnr) abort
  let l:key = string(a:bufnr)
  if !has_key(s:dst_to_pane, l:key)
    return {}
  endif
  let l:ref = s:dst_to_pane[l:key]
  let l:sess = get(s:sessions, string(l:ref.src_bufnr), {})
  if empty(l:sess)
    return {}
  endif
  return get(l:sess.mirrors, l:ref.pane_id, {})
endfunction

function! vice#core#scratch_filetype(compiler_id, ...) abort
  let l:cid = tolower(trim(a:compiler_id))
  let l:src_buf = a:0 > 0 ? a:1 : -1
  let l:src_ft = l:src_buf > 0 && bufexists(l:src_buf) ? tolower(getbufvar(l:src_buf, '&filetype', '')) : ''
  let l:src_ext = l:src_buf > 0 && bufexists(l:src_buf) ? tolower(fnamemodify(bufname(l:src_buf), ':e')) : ''

  if l:cid ==# 'llvm-ir' || l:cid ==# 'ir' || l:cid ==# 'clang-ir' || l:cid =~# '[-_]ir$'
    return 'llvm'
  elseif l:cid ==# 'llvm-mca' || l:cid ==# 'mca' || l:cid =~# '[-_]mca$'
    return 'text'
  elseif l:cid ==# 'wasm' || l:cid ==# 'wat'
    return 'wat'
  elseif l:cid ==# 'mlir' || l:cid ==# 'mlir-opt'
    return 'mlir'
  elseif l:cid ==# 'python-dis' || l:cid ==# 'python-ast' || l:cid ==# 'python' || l:cid ==# 'py' || l:cid ==# 'dis' || l:cid ==# 'ast'
    return 'python'
  elseif l:cid ==# 'sqlite' || l:cid ==# 'sql' || l:cid ==# 'vdbe'
    return 'sql'
  elseif l:cid ==# 'java' || l:cid ==# 'javac' || l:cid ==# 'javap' || l:cid ==# 'jvm'
    return 'java'
  elseif l:cid ==# 'node-v8' || l:cid ==# 'js' || l:cid ==# 'v8' || l:cid ==# 'ignition'
    return 'javascript'
  elseif l:cid ==# 'luajit' || l:cid ==# 'lua'
    return 'lua'
  elseif l:cid ==# 'haskell-core' || l:cid ==# 'ghc-core' || l:cid ==# 'haskell-simpl'
    return 'haskell'
  elseif l:cid ==# 'preprocess' || l:cid ==# 'pp' || l:cid ==# 'cpp-e'
    if l:src_ft ==# 'c' || (empty(l:src_ft) && l:src_ext ==# 'c')
      return 'c'
    endif
    return 'cpp'
  elseif empty(l:cid) || l:cid ==# 'auto'
    if l:src_ft ==# 'mlir' || l:src_ext ==# 'mlir'
      return 'mlir'
    elseif l:src_ft ==# 'python' || l:src_ext ==# 'py' || l:src_ext ==# 'pyi'
      return 'python'
    elseif l:src_ft ==# 'sql' || l:src_ext ==# 'sql'
      return 'sql'
    elseif l:src_ft ==# 'java' || l:src_ext ==# 'java'
      return 'java'
    elseif l:src_ft ==# 'javascript' || l:src_ext ==# 'js' || l:src_ext ==# 'mjs' || l:src_ext ==# 'cjs'
      return 'javascript'
    elseif l:src_ft ==# 'lua' || l:src_ext ==# 'lua'
      return 'lua'
    endif
  endif
  return 'asm'
endfunction

function! s:create_scratch_pane(src_winid, compiler_id, extra_args, ...) abort
  let l:src_bufnr = a:0 > 0 ? a:1 : winbufnr(a:src_winid)
  let s:pane_seq += 1
  let l:pane_id = 'pane_' . s:pane_seq

  let l:saved_splitright = &splitright
  let &splitright = 1
  try
    call win_gotoid(a:src_winid)
    vnew
  finally
    let &splitright = l:saved_splitright
  endtry

  let l:dst_bufnr = bufnr('%')
  let l:dst_winid = win_getid()

  setlocal buftype=nofile
  setlocal bufhidden=wipe
  setlocal noswapfile
  setlocal nobuflisted
  setlocal nowrap
  setlocal nomodifiable
  setlocal nomodeline
  setlocal tabstop=8
  let &l:filetype = vice#core#scratch_filetype(a:compiler_id, l:src_bufnr)

  let l:label = empty(a:compiler_id) ? 'auto' : a:compiler_id
  let l:buf_name = 'vice://' . l:label . '/' . l:pane_id
  silent! execute 'file ' . fnameescape(l:buf_name)

  let l:flags_str = empty(a:extra_args) ? '' : (' ' . join(a:extra_args, ' '))
  let b:vice_status = l:label . l:flags_str
  let &l:statusline = ' [vice: %{get(b:, "vice_status", "")}]%=%l/%L '

  if get(g:, 'vice_folding', 1)
    setlocal foldmethod=expr
    setlocal foldexpr=vice#view#foldexpr(v:lnum)
    setlocal foldlevel=99
  endif

  nnoremap <buffer> <silent> K    :<C-u>call vice#view#explain_opcode('')<CR>
  nnoremap <buffer> <silent> gd   :<C-u>call vice#view#jump_to_label()<CR>
  nnoremap <buffer> <silent> gD   :<C-u>call vice#view#goto_inlined_source()<CR>
  nnoremap <buffer> <silent> gr   :<C-u>call vice#view#symbol_references()<CR>
  nnoremap <buffer> <silent> gO   :<C-u>call vice#view#symbol_outline()<CR>
  nnoremap <buffer> <silent> <CR> :<C-u>call vice#view#jump_to_label()<CR>
  nnoremap <buffer> <silent> q    :<C-u>bwipeout!<CR>

  call win_gotoid(a:src_winid)
  return {'pane_id': l:pane_id, 'dst_bufnr': l:dst_bufnr, 'dst_winid': l:dst_winid}
endfunction

function! vice#core#open(compiler_id, extra_args) abort
  let l:cur_buf = bufnr('%')
  if has_key(s:dst_to_pane, string(l:cur_buf))
    let l:cur_buf = s:dst_to_pane[string(l:cur_buf)].src_bufnr
  endif
  let l:src_winid = bufwinid(l:cur_buf)
  if l:src_winid == -1
    let l:src_winid = win_getid()
  endif

  call vice#compat#define_default_highlights()
  if !vice#rpc#ensure_started()
    return ''
  endif

  let l:src_key = string(l:cur_buf)
  if !has_key(s:sessions, l:src_key)
    let s:sessions[l:src_key] = {
          \ 'src_bufnr': l:cur_buf,
          \ 'mirrors': {},
          \ 'highlights_enabled': get(g:, 'vice_highlights_enabled', 1),
          \ 'show_metrics': get(g:, 'vice_show_metrics', 0),
          \ 'debounce_timer': -1,
          \ }
  endif
  let l:sess = s:sessions[l:src_key]

  let l:comp = empty(a:compiler_id) ? get(g:, 'vice_default_compiler', 'auto') : a:compiler_id
  let l:args = type(a:extra_args) == v:t_list ? copy(a:extra_args) : split(a:extra_args)

  let l:created = s:create_scratch_pane(l:src_winid, l:comp, l:args, l:cur_buf)
  let l:pane = {
        \ 'pane_id': l:created.pane_id,
        \ 'src_bufnr': l:cur_buf,
        \ 'dst_bufnr': l:created.dst_bufnr,
        \ 'dst_winid': l:created.dst_winid,
        \ 'compiler_id': l:comp,
        \ 'extra_args': l:args,
        \ 'syntax': get(g:, 'vice_syntax', 'intel'),
        \ 'demangle': get(g:, 'vice_demangle', 1),
        \ 'last_result': v:null,
        \ 'diagnostics': [],
        \ 'last_request_id': 0,
        \ 'last_tick': -1,
        \ 'stale': 0,
        \ 'snapshot': v:null,
        \ 'snapshot_diff_seq': 0,
        \ 'remarks': vice#core#default_remarks_mode(),
        \ 'remarks_filter': '',
        \ 'last_opt_level': '',
        \ 'opt_seq': 0,
        \ 'symbols': {},
        \ 'symbols_seq': 0,
        \ 'compile_db_path': '',
        \ }

  let l:sess.mirrors[l:pane.pane_id] = l:pane
  let s:dst_to_pane[string(l:pane.dst_bufnr)] = {
        \ 'src_bufnr': l:cur_buf,
        \ 'pane_id': l:pane.pane_id,
        \ }

  call vice#core#setup_buffer_autocmds(l:cur_buf, l:pane.dst_bufnr)
  call vice#core#compile_pane(l:cur_buf, l:pane.pane_id)
  return l:pane.pane_id
endfunction

function! s:parse_spec_tokens(tokens) abort
  if empty(a:tokens)
    return {'compiler': '', 'args': []}
  endif
  if a:tokens[0] =~# '^[-/]'
    return {'compiler': '', 'args': copy(a:tokens)}
  endif
  return {'compiler': a:tokens[0], 'args': a:tokens[1:]}
endfunction

function! s:default_compare_specs() abort
  let l:ft = tolower(&filetype)
  let l:ext = tolower(expand('%:e'))
  if l:ft ==# 'python' || l:ext ==# 'py'
    return [['-O0'], ['-O1']]
  elseif l:ft ==# 'rust' || l:ext ==# 'rs'
    return [['-C', 'opt-level=0'], ['-C', 'opt-level=3']]
  elseif l:ft ==# 'java' || l:ext ==# 'java'
    return [['java', '-g'], ['java', '-g:lines']]
  elseif get(g:, 'vice_default_compiler', 'auto') ==# 'msvc'
    return [['/Od'], ['/O2']]
  endif
  return [['-O0'], ['-O3']]
endfunction

function! vice#core#compare(fargs) abort
  let l:left_tokens = []
  let l:right_tokens = []

  if empty(a:fargs)
    let [l:left_tokens, l:right_tokens] = s:default_compare_specs()
  else
    let l:sep_idx = -1
    let l:i = 0
    while l:i < len(a:fargs)
      if a:fargs[l:i] ==? 'vs' || a:fargs[l:i] ==# '::'
        let l:sep_idx = l:i
        break
      endif
      let l:i += 1
    endwhile

    if l:sep_idx >= 0
      let l:left_tokens = l:sep_idx > 0 ? a:fargs[0 : l:sep_idx - 1] : []
      let l:right_tokens = (l:sep_idx + 1 < len(a:fargs)) ? a:fargs[l:sep_idx + 1 :] : []
    elseif len(a:fargs) == 2
      let l:left_tokens = [a:fargs[0]]
      let l:right_tokens = [a:fargs[1]]
    else
      call vice#compat#notify('Usage: :ViceCompare [specA] vs [specB] (e.g. :ViceCompare clang -O0 vs clang -O3)', 'warn')
      return []
    endif
  endif

  let l:left = s:parse_spec_tokens(l:left_tokens)
  let l:right = s:parse_spec_tokens(l:right_tokens)

  let l:p1 = vice#core#open(l:left.compiler, l:left.args)
  if empty(l:p1)
    return []
  endif
  let l:p2 = vice#core#open(l:right.compiler, l:right.args)
  return empty(l:p2) ? [l:p1] : [l:p1, l:p2]
endfunction

function! vice#core#compile_pane(src_bufnr, pane_id) abort
  let l:sess = get(s:sessions, string(a:src_bufnr), {})
  if empty(l:sess) || !has_key(l:sess.mirrors, a:pane_id)
    return 0
  endif
  if !bufexists(a:src_bufnr)
    return 0
  endif

  let l:pane = l:sess.mirrors[a:pane_id]
  if !bufexists(l:pane.dst_bufnr)
    return 0
  endif

  let l:lines = getbufline(a:src_bufnr, 1, '$')
  let l:source_text = join(l:lines, "\n") . "\n"
  let l:raw_path = bufname(a:src_bufnr)
  let l:source_path = empty(l:raw_path) ? v:null : fnamemodify(l:raw_path, ':p')
  let l:ft = getbufvar(a:src_bufnr, '&filetype', '')
  let l:tick = getbufvar(a:src_bufnr, 'changedtick', 0)

  let l:params = {
        \ 'pane_id': l:pane.pane_id,
        \ 'source_text': l:source_text,
        \ 'source_path': l:source_path,
        \ 'filetype': empty(l:ft) ? v:null : l:ft,
        \ 'compiler_id': l:pane.compiler_id,
        \ 'extra_args': l:pane.extra_args,
        \ 'syntax': l:pane.syntax,
        \ 'demangle': l:pane.demangle ? v:true : v:false,
        \ 'buffer_tick': l:tick,
        \ 'timeout_ms': get(g:, 'vice_timeout_ms', 10000),
        \ 'remarks': get(l:pane, 'remarks', 'off'),
        \ }
  let l:cdb = get(l:pane, 'compile_db_path', '')
  if type(l:cdb) == v:t_string && !empty(trim(l:cdb))
    let l:params.compile_db_path = l:cdb
  endif

  let l:req_box = {'id': 0}
  let l:req_id = vice#rpc#request(
        \ 'compile',
        \ l:params,
        \ {err, res -> vice#view#on_compile_response(a:src_bufnr, a:pane_id, l:tick, err, res, l:req_box.id)}
        \ )
  if l:req_id > 0
    let l:req_box.id = l:req_id
    let l:pane.last_request_id = l:req_id
    let l:pane.last_tick = l:tick
    let l:pane.compiling = 1
    call vice#view#update_pane_status(l:pane)
  endif
  return l:req_id
endfunction

function! vice#core#compile_all_mirrors(src_bufnr) abort
  let l:sess = get(s:sessions, string(a:src_bufnr), {})
  if empty(l:sess)
    return
  endif
  for l:pane_id in keys(l:sess.mirrors)
    call vice#core#compile_pane(a:src_bufnr, l:pane_id)
  endfor
endfunction

function! vice#core#schedule_update(src_bufnr) abort
  let l:sess = get(s:sessions, string(a:src_bufnr), {})
  if empty(l:sess)
    return
  endif
  if l:sess.debounce_timer != -1
    silent! call timer_stop(l:sess.debounce_timer)
    let l:sess.debounce_timer = -1
  endif
  let l:delay = get(g:, 'vice_debounce_ms', 400)
  let l:sess.debounce_timer = timer_start(
        \ l:delay,
        \ {_ -> s:on_debounce_fire(a:src_bufnr)}
        \ )
endfunction

function! s:on_debounce_fire(src_bufnr) abort
  let l:sess = get(s:sessions, string(a:src_bufnr), {})
  if empty(l:sess)
    return
  endif
  let l:sess.debounce_timer = -1
  call vice#core#compile_all_mirrors(a:src_bufnr)
endfunction

function! vice#core#set_flags(extra_args) abort
  let l:cur = bufnr('%')
  let l:args = type(a:extra_args) == v:t_list ? copy(a:extra_args) : split(a:extra_args)

  let l:pane = vice#core#get_pane_for_buf(l:cur)
  if !empty(l:pane)
    let l:pane.extra_args = l:args
    let l:pane.last_opt_level = ''
    let l:pane.opt_seq = get(l:pane, 'opt_seq', 0) + 1
    call vice#view#update_pane_status(l:pane)
    call vice#core#compile_pane(l:pane.src_bufnr, l:pane.pane_id)
    return
  endif

  let l:sess = vice#core#get_session(l:cur)
  if empty(l:sess)
    call vice#compat#notify('No active vice pane for current buffer.', 'warn')
    return
  endif
  if len(l:sess.mirrors) > 1
    call vice#compat#notify(
          \ 'Updated flags on all ' . len(l:sess.mirrors) . ' panes (run :ViceFlags inside a pane to edit just one).',
          \ 'warn'
          \ )
  endif
  for l:p in values(l:sess.mirrors)
    let l:p.extra_args = copy(l:args)
    let l:p.last_opt_level = ''
    let l:p.opt_seq = get(l:p, 'opt_seq', 0) + 1
    call vice#view#update_pane_status(l:p)
  endfor
  call vice#core#compile_all_mirrors(l:sess.src_bufnr)
endfunction

function! vice#core#flags_prefill() abort
  let [l:sess, l:panes] = s:snapshot_target_panes(bufnr('%'))
  if empty(l:sess) || empty(l:panes)
    return ''
  endif
  return join(get(l:panes[0], 'extra_args', []), ' ')
endfunction

function! vice#core#_sanitize_feedkeys_text(text) abort
  let l:out = ''
  let l:i = 0
  let l:n = strchars(a:text)
  while l:i < l:n
    let l:ch = strcharpart(a:text, l:i, 1)
    let l:c = char2nr(l:ch)
    if l:c < 0x20 || (l:c >= 0x7f && l:c <= 0x9f)
          \ || (len(l:ch) == 1 && l:ch >=# "\x80" && l:ch <=# "\x9f")
      let l:out .= ' '
    else
      let l:out .= l:ch
    endif
    let l:i += 1
  endwhile
  return l:out
endfunction

function! vice#core#prompt_flags() abort
  let l:prefill = vice#core#flags_prefill()
  let l:safe = vice#core#_sanitize_feedkeys_text(l:prefill)
  call feedkeys(':ViceFlags ' . l:safe, 'n')
endfunction

let s:opt_cycle = ['0', '1', '2', '3', 's', 'z']

function! s:normalize_opt_arg(raw) abort
  let l:lv = trim(a:raw)
  if l:lv =~# '^[-/]O[0-3szg]$'
    return l:lv[2:]
  elseif l:lv =~# '^O[0-3szg]$'
    return l:lv[1:]
  endif
  return l:lv
endfunction

function! s:detect_current_opt_level(pane) abort
  let l:cached = get(a:pane, 'last_opt_level', '')
  if l:cached =~# '^[0-3sz]$'
    return l:cached
  endif
  let l:found = ''
  let l:args = get(a:pane, 'extra_args', [])
  let l:i = 0
  let l:n = len(l:args)
  while l:i < l:n
    let l:tok = l:args[l:i]
    if l:tok ==# '--'
      break
    elseif l:tok =~# '^[-/]O[0-3sz]$'
      let l:found = l:tok[2:]
    elseif l:tok =~# '^[-/]O[dg]$' || l:tok ==# '-ODebug' || l:tok ==# '-Onone' || l:tok ==# '--opt:none' || l:tok ==# '-o:none'
      let l:found = '0'
    elseif l:tok ==# '-Ofast' || l:tok ==# '-o:aggressive'
      let l:found = '3'
    elseif l:tok ==# '-OReleaseSafe' || l:tok ==# '-Oclassic'
      let l:found = '1'
    elseif l:tok ==# '-OReleaseFast' || l:tok ==# '--opt:speed' || l:tok ==# '-o:speed' || l:tok ==# '-OO' || l:tok ==# '-O'
      let l:found = '2'
    elseif l:tok ==# '-OReleaseSmall' || l:tok ==# '-Osize' || l:tok ==# '--opt:size' || l:tok ==# '-o:size'
      let l:found = 's'
    elseif (l:tok ==# '-C' || l:tok ==# '--codegen') && l:i + 1 < l:n && l:args[l:i + 1] =~# '^opt-level=[0-3sz]$'
      let l:found = substitute(l:args[l:i + 1], '^opt-level=', '', '')
      let l:i += 1
    elseif l:tok =~# '^\(-C\|--codegen=\)opt-level=[0-3sz]$'
      let l:found = substitute(l:tok, '^\(-C\|--codegen=\)opt-level=', '', '')
    elseif l:tok =~# '^--optimize=[0-2]$'
      let l:found = substitute(l:tok, '^--optimize=', '', '')
    endif
    let l:i += 1
  endwhile
  return l:found
endfunction

function! s:on_rewrite_opt_response(src_bufnr, pane_id, dst_bufnr, req_seq, orig_args, orig_comp, level, err, res) abort
  let l:sess = vice#core#get_session(a:src_bufnr)
  if empty(l:sess) || !has_key(l:sess.mirrors, a:pane_id) || !bufexists(a:dst_bufnr)
    return
  endif
  let l:p = l:sess.mirrors[a:pane_id]
  if l:p.dst_bufnr != a:dst_bufnr || get(l:p, 'opt_seq', 0) != a:req_seq
    return
  endif
  if type(a:err) == v:t_dict
    call vice#compat#notify('Failed to set optimization level: ' . get(a:err, 'message', ''), 'error')
    return
  endif
  if type(a:res) != v:t_dict || !get(a:res, 'ok', 0)
    call vice#compat#notify('Failed to set optimization level: invalid response', 'error')
    return
  endif
  if l:p.compiler_id !=# a:orig_comp || l:p.extra_args !=# a:orig_args
    return
  endif
  if !get(a:res, 'supported', 0)
    call vice#compat#notify('Optimization level flags are not supported for ' . l:p.compiler_id . '.', 'warn')
    return
  endif
  let l:new_args = get(a:res, 'args', l:p.extra_args)
  if type(l:new_args) != v:t_list
        \ || !empty(filter(copy(l:new_args), {_, x -> type(x) != v:t_string}))
    return
  endif
  let l:p.extra_args = copy(l:new_args)
  let l:p.last_opt_level = a:level
  call vice#view#update_pane_status(l:p)
  call vice#core#compile_pane(l:p.src_bufnr, l:p.pane_id)
  call vice#compat#notify('Optimization level: ' . a:level, 'info')
endfunction

function! vice#core#set_opt(level) abort
  let l:raw = trim(a:level)
  if empty(l:raw)
    return vice#core#cycle_opt()
  endif
  let [l:sess, l:panes] = s:snapshot_target_panes(bufnr('%'))
  if empty(l:sess) || empty(l:panes)
    call vice#compat#notify('No active vice pane for current buffer.', 'warn')
    return ''
  endif
  if !vice#rpc#ensure_started()
    return ''
  endif
  let l:lv = s:normalize_opt_arg(l:raw)
  if l:lv !~# '^[0-3szg]$'
    call vice#compat#notify('Invalid optimization level: ' . l:raw . ' (expected 0, 1, 2, 3, s, z, or g)', 'warn')
    return ''
  endif
  if len(l:panes) > 1
    call vice#compat#notify(
          \ 'Updating optimization level on all ' . len(l:panes) . ' panes (run :ViceOpt inside a pane to edit just one).',
          \ 'info'
          \ )
  endif
  let l:src_bufnr = l:sess.src_bufnr
  for l:p in l:panes
    let l:pid = l:p.pane_id
    let l:dst_bufnr = l:p.dst_bufnr
    let l:orig_args = copy(l:p.extra_args)
    let l:orig_comp = l:p.compiler_id
    let l:req_seq = get(l:p, 'opt_seq', 0) + 1
    let l:p.opt_seq = l:req_seq
    let l:params = {
          \ 'compiler_id': l:orig_comp,
          \ 'args': l:orig_args,
          \ 'level': l:lv,
          \ }
    call vice#rpc#request(
          \ 'rewrite_opt_level',
          \ l:params,
          \ {err, res -> s:on_rewrite_opt_response(l:src_bufnr, l:pid, l:dst_bufnr, l:req_seq, l:orig_args, l:orig_comp, l:lv, err, res)}
          \ )
  endfor
  return l:lv
endfunction

function! vice#core#cycle_opt() abort
  let [l:sess, l:panes] = s:snapshot_target_panes(bufnr('%'))
  if empty(l:sess) || empty(l:panes)
    call vice#compat#notify('No active vice pane for current buffer.', 'warn')
    return ''
  endif
  let l:cur_lv = s:detect_current_opt_level(l:panes[0])
  let l:idx = index(s:opt_cycle, l:cur_lv)
  let l:next_lv = s:opt_cycle[(l:idx + 1) % len(s:opt_cycle)]
  return vice#core#set_opt(l:next_lv)
endfunction

let s:picker_fallback_compilers = [
      \ 'auto', 'clang', 'clang++', 'gcc', 'g++', 'msvc', 'rustc', 'zig', 'go',
      \ 'swift', 'ocaml', 'haskell', 'haskell-core', 'nim', 'odin', 'preprocess',
      \ 'llvm-ir', 'llvm-mca', 'objdump', 'wasm',
      \ 'cuda-ptx', 'cuda-sass', 'amdgpu', 'spirv', 'mlir',
      \ 'python-dis', 'python-ast', 'java', 'node-v8', 'luajit', 'sqlite',
      \ ]

function! s:apply_switch_compiler(sess, panes, cid) abort
  for l:p in a:panes
    let l:p.compiler_id = a:cid
    let l:p.last_opt_level = ''
    let l:p.opt_seq = get(l:p, 'opt_seq', 0) + 1
    if bufexists(l:p.dst_bufnr)
      let l:want_ft = vice#core#scratch_filetype(a:cid, l:p.src_bufnr)
      call setbufvar(l:p.dst_bufnr, '&filetype', l:want_ft)
    endif
    call vice#view#update_pane_status(l:p)
    call vice#core#compile_pane(l:p.src_bufnr, l:p.pane_id)
  endfor
  if len(a:panes) > 1
    call vice#compat#notify(
          \ 'Switched all ' . len(a:panes) . ' panes to ' . a:cid . ' (run :ViceCompiler inside a pane to switch just one).',
          \ 'info'
          \ )
  else
    call vice#compat#notify('Switched compiler to ' . a:cid, 'info')
  endif
  return a:cid
endfunction

function! vice#core#_on_compiler_picked(src_bufnr, pane_id, single_only, choice) abort
  let l:cid = trim(a:choice)
  if empty(l:cid)
    return ''
  endif
  let l:sess = vice#core#get_session(a:src_bufnr)
  if empty(l:sess)
    return ''
  endif
  if a:single_only
    let l:p = get(l:sess.mirrors, a:pane_id, {})
    if empty(l:p)
      return ''
    endif
    return s:apply_switch_compiler(l:sess, [l:p], l:cid)
  endif
  let l:panes = []
  for l:pid in vice#view#sorted_pane_ids(l:sess.mirrors)
    call add(l:panes, l:sess.mirrors[l:pid])
  endfor
  if empty(l:panes)
    return ''
  endif
  return s:apply_switch_compiler(l:sess, l:panes, l:cid)
endfunction

function! s:show_compiler_picker(items, src_bufnr, pane_id, single_only) abort
  if empty(a:items)
    call vice#compat#notify('No compilers available to pick.', 'warn')
    return
  endif
  if has('nvim')
    call luaeval("require('vice')._select_compiler(_A[1], _A[2], _A[3], _A[4])", [a:items, a:src_bufnr, a:pane_id, a:single_only ? v:true : v:false])
    return
  endif
  let l:prompt = ['Select compiler:']
  let l:idx = 1
  for l:item in a:items
    call add(l:prompt, printf('%2d. %s', l:idx, l:item))
    let l:idx += 1
  endfor
  let l:pick = inputlist(l:prompt)
  if l:pick >= 1 && l:pick <= len(a:items)
    call vice#core#_on_compiler_picked(a:src_bufnr, a:pane_id, a:single_only, a:items[l:pick - 1])
  endif
endfunction

function! s:picker_items_with_auto(ids) abort
  let l:out = copy(a:ids)
  if index(l:out, 'auto') < 0
    call insert(l:out, 'auto', 0)
  endif
  return l:out
endfunction

function! s:on_list_compilers_for_picker(src_bufnr, pane_id, single_only, err, res) abort
  if empty(vice#core#get_session(a:src_bufnr))
    return
  endif
  let l:items = []
  if type(a:err) != v:t_dict && type(a:res) == v:t_dict
    let l:raw_compilers = get(a:res, 'compilers', [])
    if type(l:raw_compilers) == v:t_list
      let l:ids = []
      for l:c in l:raw_compilers
        if type(l:c) != v:t_dict
          continue
        endif
        let l:cid = get(l:c, 'id', '')
        if type(l:cid) == v:t_string && !empty(l:cid)
          call add(l:ids, l:cid)
        endif
      endfor
      if !empty(l:ids)
        let s:cached_compiler_ids = l:ids
        let l:items = s:picker_items_with_auto(l:ids)
      endif
    endif
  endif
  if empty(l:items)
    let l:items = copy(s:picker_fallback_compilers)
  endif
  call s:show_compiler_picker(l:items, a:src_bufnr, a:pane_id, a:single_only)
endfunction

function! vice#core#switch_compiler(compiler_id) abort
  let [l:sess, l:panes] = s:snapshot_target_panes(bufnr('%'))
  if empty(l:sess) || empty(l:panes)
    call vice#compat#notify('No active vice pane for current buffer.', 'warn')
    return ''
  endif
  let l:cid = trim(a:compiler_id)
  if empty(l:cid)
    let l:src_bufnr = l:sess.src_bufnr
    let l:pid = l:panes[0].pane_id
    let l:single = len(l:panes) == 1
    if !empty(s:cached_compiler_ids)
      call s:show_compiler_picker(s:picker_items_with_auto(s:cached_compiler_ids), l:src_bufnr, l:pid, l:single)
    elseif vice#rpc#is_running()
      call vice#rpc#request(
            \ 'list_compilers',
            \ {},
            \ {err, res -> s:on_list_compilers_for_picker(l:src_bufnr, l:pid, l:single, err, res)}
            \ )
    else
      call s:show_compiler_picker(copy(s:picker_fallback_compilers), l:src_bufnr, l:pid, l:single)
    endif
    return ''
  endif
  return s:apply_switch_compiler(l:sess, l:panes, l:cid)
endfunction

" Optimization remarks (Schema v1.x `remarks` request mode). The engine
" collects and filters remarks server-side; the editor only picks the mode.
let s:remark_modes = ['missed', 'passed', 'analysis', 'all', 'off']

function! vice#core#remark_modes() abort
  return copy(s:remark_modes)
endfunction

function! vice#core#complete_remarks(arglead, cmdline, cursorpos) abort
  return filter(copy(s:remark_modes), {_, m -> stridx(m, a:arglead) == 0})
endfunction

function! s:valid_remark_mode(mode) abort
  return type(a:mode) == v:t_string && index(s:remark_modes, a:mode) >= 0
endfunction

function! vice#core#default_remarks_mode() abort
  let l:mode = get(g:, 'vice_remarks', 'off')
  return s:valid_remark_mode(l:mode) ? l:mode : 'off'
endfunction

function! s:toggle_on_mode() abort
  let l:mode = get(g:, 'vice_remarks_default', 'missed')
  return s:valid_remark_mode(l:mode) && l:mode !=# 'off' ? l:mode : 'missed'
endfunction

" Resolves a :ViceRemarks argument into [mode, pass_filter] or [] on error.
" '' toggles off <-> g:vice_remarks_default; a known mode selects it; any other
" token is the legacy pass-name regex (e.g. `loop-vectorize`) => mode 'all'.
function! s:resolve_remarks_arg(arg, current) abort
  let l:a = trim(a:arg)
  if empty(l:a)
    return a:current ==# 'off' ? [s:toggle_on_mode(), ''] : ['off', '']
  endif
  if s:valid_remark_mode(tolower(l:a))
    return [tolower(l:a), '']
  endif
  try
    call match('', l:a)
  catch
    call vice#compat#notify('Invalid remarks pass filter: ' . l:a, 'error')
    return []
  endtry
  return ['all', l:a]
endfunction

function! vice#core#remarks(arg) abort
  let [l:sess, l:panes] = s:snapshot_target_panes(bufnr('%'))
  if empty(l:sess) || empty(l:panes)
    call vice#compat#notify('No active vice pane for current buffer.', 'warn')
    return ''
  endif
  let l:resolved = s:resolve_remarks_arg(a:arg, get(l:panes[0], 'remarks', 'off'))
  if empty(l:resolved)
    return ''
  endif
  let [l:mode, l:filter] = l:resolved
  for l:p in l:panes
    let l:p.remarks = l:mode
    let l:p.remarks_filter = l:filter
    " Drop flags injected by the pre-v0.6 `-Rpass` implementation.
    call filter(l:p.extra_args, {_, a -> a !~# '^-Rpass'})
    call vice#view#update_pane_status(l:p)
  endfor
  if l:mode ==# 'off'
    for l:p in l:panes
      if type(l:p.last_result) == v:t_dict
        let l:p.last_result.remarks = []
      endif
    endfor
  endif
  call vice#view#render_remarks(l:sess)
  let l:label = l:mode ==# 'off' ? 'disabled' : (l:mode . (empty(l:filter) ? '' : (' /' . l:filter . '/')))
  call vice#compat#notify('Optimization remarks: ' . l:label, 'info')
  for l:p in l:panes
    call vice#core#compile_pane(l:sess.src_bufnr, l:p.pane_id)
  endfor
  return l:mode
endfunction

" Back-compat alias for the pre-v0.6 Lua/Vimscript API.
function! vice#core#toggle_remarks(pattern) abort
  return vice#core#remarks(a:pattern)
endfunction

function! vice#core#toggle_syntax() abort
  let l:cur = bufnr('%')
  let l:pane = vice#core#get_pane_for_buf(l:cur)
  if !empty(l:pane)
    let l:pane.syntax = l:pane.syntax ==# 'intel' ? 'att' : 'intel'
    call vice#compat#notify('Syntax flavor: ' . l:pane.syntax, 'info')
    call vice#core#compile_pane(l:pane.src_bufnr, l:pane.pane_id)
    return l:pane.syntax
  endif

  let l:sess = vice#core#get_session(l:cur)
  if empty(l:sess)
    call vice#compat#notify('No active vice pane for current buffer.', 'warn')
    return ''
  endif
  let l:ids = vice#view#sorted_pane_ids(l:sess.mirrors)
  if empty(l:ids)
    return ''
  endif
  let l:first = l:sess.mirrors[l:ids[0]]
  let l:next = l:first.syntax ==# 'intel' ? 'att' : 'intel'
  for l:p in values(l:sess.mirrors)
    let l:p.syntax = l:next
  endfor
  call vice#compat#notify('Syntax flavor: ' . l:next, 'info')
  call vice#core#compile_all_mirrors(l:sess.src_bufnr)
  return l:next
endfunction

function! vice#core#count_instructions(result) abort
  if type(a:result) != v:t_dict
    return 0
  endif
  let l:n = 0
  for l:line in get(a:result, 'lines', [])
    if get(l:line, 'kind', '') ==# 'instruction'
      let l:n += 1
    endif
  endfor
  return l:n
endfunction

function! s:snapshot_target_panes(cur_buf) abort
  let l:pane = vice#core#get_pane_for_buf(a:cur_buf)
  if !empty(l:pane)
    let l:sess = vice#core#get_session(l:pane.src_bufnr)
    return [l:sess, [l:pane]]
  endif
  let l:sess = vice#core#get_session(a:cur_buf)
  if empty(l:sess)
    return [{}, []]
  endif
  let l:panes = []
  for l:pid in vice#view#sorted_pane_ids(l:sess.mirrors)
    call add(l:panes, l:sess.mirrors[l:pid])
  endfor
  return [l:sess, l:panes]
endfunction

function! vice#core#snapshot(bang, arg) abort
  let [l:sess, l:panes] = s:snapshot_target_panes(bufnr('%'))
  if empty(l:sess) || empty(l:panes)
    call vice#compat#notify('No active vice pane for current buffer.', 'warn')
    return 0
  endif

  let l:arg = trim(a:arg)
  let l:do_clear = a:bang || l:arg ==? 'clear' || l:arg ==? 'reset' || l:arg ==? 'off'
  if l:do_clear
    for l:p in l:panes
      let l:p.snapshot = v:null
      let l:p.snapshot_diff_seq += 1
      call vice#view#update_pane_status(l:p)
      call vice#compat#clear_diff_cues(l:p.dst_bufnr)
    endfor
    call vice#view#refresh_semantic_diff(l:sess)
    call vice#compat#notify('Snapshot cleared.', 'info')
    return 0
  endif

  " :ViceSnapshot git [ref] — compile the historical Git revision as baseline.
  if l:arg ==? 'git' || l:arg =~? '^git\s\+'
    let l:parts = split(l:arg)
    let l:ref = len(l:parts) >= 2 ? l:parts[1] : 'HEAD'
    let l:src_path = fnamemodify(bufname(l:sess.src_bufnr), ':p')
    if empty(l:src_path) || !filereadable(l:src_path)
      call vice#compat#notify('Save buffer to a Git-tracked file before using :ViceSnapshot git.', 'warn')
      return 0
    endif
    if !vice#rpc#ensure_started()
      return 0
    endif
    let l:sent = 0
    for l:p in l:panes
      let l:params = {
            \ 'source_path': l:src_path,
            \ 'ref': l:ref,
            \ 'filetype': getbufvar(l:sess.src_bufnr, '&filetype', ''),
            \ 'compiler_id': l:p.compiler_id,
            \ 'extra_args': l:p.extra_args,
            \ 'syntax': l:p.syntax,
            \ 'demangle': l:p.demangle ? v:true : v:false,
            \ }
      let l:src_bufnr = l:sess.src_bufnr
      let l:pid = l:p.pane_id
      call vice#rpc#request(
            \ 'git_snapshot',
            \ l:params,
            \ {err, res -> s:on_git_snapshot_response(l:src_bufnr, l:pid, err, res)}
            \ )
      let l:sent += 1
    endfor
    return l:sent
  endif

  let l:pinned = 0
  let l:summary = ''
  for l:p in l:panes
    if type(l:p.last_result) != v:t_dict || !get(l:p.last_result, 'ok', 0)
      continue
    endif
    let l:lines = map(copy(get(l:p.last_result, 'lines', [])), 'get(v:val, "text", "")')
    let l:insns = vice#core#count_instructions(l:p.last_result)
    let l:p.snapshot = {
          \ 'lines': l:lines,
          \ 'instruction_count': l:insns,
          \ 'line_count': len(l:lines),
          \ 'has_instructions': l:insns > 0 ? 1 : 0,
          \ 'label': l:arg,
          \ }
    call vice#view#update_pane_status(l:p)
    let l:pinned += 1
    let l:summary = l:insns > 0 ? (l:insns . (l:insns == 1 ? ' insn' : ' insns')) : (len(l:lines) . ' lines')
  endfor

  if l:pinned == 0
    call vice#compat#notify('No compiled output available to snapshot yet.', 'warn')
    return 0
  endif

  call vice#view#refresh_semantic_diff(l:sess)
  call vice#compat#notify('Pinned snapshot baseline (' . l:summary . ').', 'info')
  return l:pinned
endfunction

function! s:on_git_snapshot_response(src_bufnr, pane_id, err, res) abort
  if type(a:err) == v:t_dict
    call vice#compat#notify('Git snapshot failed: ' . get(a:err, 'message', ''), 'error')
    return
  endif
  if type(a:res) != v:t_dict || !get(a:res, 'ok', 0)
    let l:msg = type(a:res) == v:t_dict ? get(a:res, 'error', 'unknown error') : 'invalid response'
    call vice#compat#notify('Git snapshot failed: ' . l:msg, 'warn')
    return
  endif
  let l:sess = vice#core#get_session(a:src_bufnr)
  if empty(l:sess) || !has_key(l:sess.mirrors, a:pane_id)
    return
  endif
  let l:p = l:sess.mirrors[a:pane_id]
  let l:lines = get(a:res, 'lines', [])
  let l:insns = get(a:res, 'instruction_count', 0)
  let l:label = get(a:res, 'label', 'git:HEAD')
  let l:p.snapshot = {
        \ 'lines': l:lines,
        \ 'instruction_count': l:insns,
        \ 'line_count': len(l:lines),
        \ 'has_instructions': l:insns > 0 ? 1 : 0,
        \ 'label': l:label,
        \ }
  call vice#view#update_pane_status(l:p)
  call vice#view#refresh_semantic_diff(l:sess)
  call vice#compat#notify('Pinned ' . l:label . ' baseline (' . l:insns . ' insns).', 'info')
endfunction

function! vice#core#toggle_demangle() abort
  let l:cur = bufnr('%')
  let l:pane = vice#core#get_pane_for_buf(l:cur)
  if !empty(l:pane)
    let l:pane.demangle = l:pane.demangle ? 0 : 1
    call vice#compat#notify('Demangling ' . (l:pane.demangle ? 'enabled' : 'disabled'), 'info')
    call vice#core#compile_pane(l:pane.src_bufnr, l:pane.pane_id)
    return l:pane.demangle
  endif

  let l:sess = vice#core#get_session(l:cur)
  if empty(l:sess)
    call vice#compat#notify('No active vice pane for current buffer.', 'warn')
    return 0
  endif
  let l:ids = vice#view#sorted_pane_ids(l:sess.mirrors)
  if empty(l:ids)
    return 0
  endif
  let l:first = l:sess.mirrors[l:ids[0]]
  let l:next = l:first.demangle ? 0 : 1
  for l:p in values(l:sess.mirrors)
    let l:p.demangle = l:next
  endfor
  call vice#compat#notify('Demangling ' . (l:next ? 'enabled' : 'disabled'), 'info')
  call vice#core#compile_all_mirrors(l:sess.src_bufnr)
  return l:next
endfunction

let s:trust_rel_candidates = [
      \ '.vice.toml',
      \ 'compile_commands.json',
      \ 'build/compile_commands.json',
      \ 'build-debug/compile_commands.json',
      \ 'build-release/compile_commands.json',
      \ 'cmake-build-debug/compile_commands.json',
      \ 'cmake-build-release/compile_commands.json',
      \ ]

function! s:norm_dir(path) abort
  let l:dir = fnamemodify(a:path, ':p')
  if !isdirectory(l:dir)
    let l:dir = fnamemodify(l:dir, ':h')
  endif
  if len(l:dir) > 1 && l:dir !~# '^[A-Za-z]:[/\\]$'
    let l:dir = substitute(l:dir, '[/\\]\+$', '', '')
  endif
  return l:dir
endfunction

function! s:join_path(dir, rel) abort
  let l:base = substitute(a:dir, '[/\\]\+$', '', '')
  return l:base . '/' . a:rel
endfunction

function! s:find_trust_candidate(start_dir) abort
  let l:dir = s:norm_dir(a:start_dir)
  let l:prev = ''
  while !empty(l:dir) && l:dir !=# l:prev
    for l:rel in s:trust_rel_candidates
      let l:cand = s:join_path(l:dir, l:rel)
      let l:parts = split(l:rel, '/')
      let l:has_link = 0
      let l:acc = l:dir
      for l:part in l:parts
        let l:acc = s:join_path(l:acc, l:part)
        if getftype(l:acc) ==# 'link'
          let l:has_link = 1
          break
        endif
      endfor
      if !l:has_link && filereadable(l:cand)
        return fnamemodify(l:cand, ':p')
      endif
    endfor
    let l:out_dir = s:join_path(l:dir, 'out')
    let l:out_build = s:join_path(l:out_dir, 'build')
    if getftype(l:out_dir) !=# 'link' && getftype(l:out_build) !=# 'link' && isdirectory(l:out_build)
      try
        let l:children = sort(readdir(l:out_build))
      catch
        let l:children = []
      endtry
      for l:child in l:children
        let l:child_dir = s:join_path(l:out_build, l:child)
        if getftype(l:child_dir) ==# 'link' || !isdirectory(l:child_dir)
          continue
        endif
        let l:cand = s:join_path(l:child_dir, 'compile_commands.json')
        if getftype(l:cand) !=# 'link' && filereadable(l:cand)
          return fnamemodify(l:cand, ':p')
        endif
      endfor
    endif
    let l:prev = l:dir
    let l:dir = fnamemodify(l:dir, ':h')
  endwhile
  return ''
endfunction

function! s:on_discover_untrusted(src_bufnr, start_dir, err, res) abort
  let l:target = ''
  let l:remaining = []
  if type(a:err) == v:t_dict
    if get(a:err, 'code', 0) == -32601
      let l:target = s:find_trust_candidate(a:start_dir)
    else
      call vice#compat#notify('Trust discovery failed: ' . get(a:err, 'message', ''), 'error')
      return
    endif
  elseif type(a:res) != v:t_dict
    call vice#compat#notify('Trust discovery failed: invalid response', 'error')
    return
  else
    let l:untrusted = get(a:res, 'untrusted', [])
    let l:candidates = get(a:res, 'candidates', [])
    if type(l:untrusted) == v:t_list && !empty(l:untrusted)
      let l:target = l:untrusted[0]
      let l:remaining = l:untrusted[1:]
    elseif type(l:candidates) == v:t_list && !empty(l:candidates)
      call vice#compat#notify('All discovered project configs are already trusted.', 'info')
      return
    endif
  endif
  if empty(l:target)
    call vice#compat#notify('No .vice.toml or compile_commands.json found in parent directories.', 'error')
    return
  endif
  call vice#rpc#request('trust', {'path': l:target}, {err, res -> s:on_trust_done(a:src_bufnr, l:target, l:remaining, err, res)})
endfunction

function! vice#core#trust_file(path) abort
  let l:cur_buf = bufnr('%')
  let l:sess = vice#core#get_session(l:cur_buf)
  let l:src_buf = empty(l:sess) ? l:cur_buf : l:sess.src_bufnr
  let l:src_name = bufname(l:src_buf)
  let l:start_dir = empty(l:src_name) ? getcwd() : s:norm_dir(l:src_name)

  if empty(a:path)
    call vice#rpc#request(
          \ 'discover_untrusted',
          \ {'path': l:start_dir},
          \ {err, res -> s:on_discover_untrusted(l:src_buf, l:start_dir, err, res)}
          \ )
    return
  endif

  let l:target = fnamemodify(a:path, ':p')
  if !filereadable(l:target)
    call vice#compat#notify('File not found to trust: ' . l:target, 'error')
    return
  endif

  call vice#rpc#request('trust', {'path': l:target}, {err, res -> s:on_trust_done(l:src_buf, l:target, [], err, res)})
endfunction

function! s:on_trust_done(src_bufnr, target, remaining, err, res) abort
  if type(a:err) == v:t_dict
    call vice#compat#notify('Trust failed: ' . get(a:err, 'message', ''), 'error')
    return
  endif
  let l:msg = 'Trusted ' . a:target
  if type(a:remaining) == v:t_list && !empty(a:remaining)
    let l:msg .= ' (1 of ' . (len(a:remaining) + 1) . '; run :ViceTrust again for ' . a:remaining[0] . ')'
  endif
  call vice#compat#notify(l:msg, 'info')
  call vice#core#compile_all_mirrors(a:src_bufnr)
endfunction

let s:cached_build_dbs = []

function! vice#core#complete_build_dir(arglead, cmdline, cursorpos) abort
  let l:choices = ['auto']
  for l:entry in s:cached_build_dbs
    let l:rel = get(l:entry, 'rel_path', '')
    if !empty(l:rel)
      call add(l:choices, l:rel)
    endif
  endfor
  return filter(l:choices, {_, item -> stridx(item, a:arglead) == 0})
endfunction

function! s:format_build_db_label(entry) abort
  let l:rel = get(a:entry, 'rel_path', get(a:entry, 'path', 'compile_commands.json'))
  let l:trust_tag = get(a:entry, 'trusted', 0) ? '[trusted]' : '[untrusted]'
  let l:parts = [l:trust_tag]
  let l:hint = get(a:entry, 'build_type_hint', '')
  if type(l:hint) == v:t_string && !empty(trim(l:hint))
    call add(l:parts, l:hint)
  endif
  let l:has_entry = get(a:entry, 'has_entry_for_file', v:null)
  if type(l:has_entry) == v:t_bool
    call add(l:parts, l:has_entry ? 'has entry' : 'no entry')
  endif
  let l:err = get(a:entry, 'error', '')
  if type(l:err) == v:t_string && !empty(trim(l:err))
    call add(l:parts, 'error: ' . l:err)
  endif
  return l:rel . '  ' . join(l:parts, ' · ')
endfunction

function! s:apply_build_db_to_panes(src_bufnr, pane_id, db_path) abort
  let l:sess = vice#core#get_session(a:src_bufnr)
  if empty(l:sess)
    return 0
  endif
  if !empty(a:pane_id) && has_key(l:sess.mirrors, a:pane_id)
    let l:targets = [l:sess.mirrors[a:pane_id]]
  else
    let l:targets = values(l:sess.mirrors)
  endif
  for l:p in l:targets
    let l:p.compile_db_path = a:db_path
    call vice#core#compile_pane(l:p.src_bufnr, l:p.pane_id)
  endfor
  return len(l:targets)
endfunction

function! s:on_build_db_trusted(src_bufnr, pane_id, exact_path, err, res) abort
  if type(a:err) == v:t_dict
    call vice#compat#notify('Trust failed: ' . get(a:err, 'message', ''), 'error')
    return 0
  endif
  if s:apply_build_db_to_panes(a:src_bufnr, a:pane_id, a:exact_path) <= 0
    return 0
  endif
  call vice#compat#notify('Trusted and using build DB: ' . a:exact_path, 'info')
  return 1
endfunction

function! vice#core#_on_build_db_picked(src_bufnr, pane_id, entry) abort
  if type(a:entry) != v:t_dict
    return 0
  endif
  let l:exact_path = get(a:entry, 'path', '')
  if empty(l:exact_path)
    if s:apply_build_db_to_panes(a:src_bufnr, a:pane_id, '') <= 0
      return 0
    endif
    call vice#compat#notify('Build DB reset to Auto (default).', 'info')
    return 1
  endif
  if get(a:entry, 'trusted', 0)
    if s:apply_build_db_to_panes(a:src_bufnr, a:pane_id, l:exact_path) <= 0
      return 0
    endif
    call vice#compat#notify('Using build DB: ' . get(a:entry, 'rel_path', l:exact_path), 'info')
    return 1
  endif
  let l:db_err = get(a:entry, 'error', '')
  if type(l:db_err) == v:t_string && !empty(trim(l:db_err))
    call vice#compat#notify('Cannot trust build DB "' . l:exact_path . '" (error: ' . l:db_err . ').', 'warn')
    return 0
  endif
  " Require explicit user confirmation before trusting an untrusted database.
  try
    let l:ans = trim(input("Trust and use untrusted compile_commands.json?\n" . l:exact_path . " [y/N]: "))
  catch /^Vim:Interrupt$/
    let l:ans = ''
  endtry
  if l:ans !=? 'y' && l:ans !=? 'yes'
    call vice#compat#notify('Cancelled trusting build DB.', 'info')
    return 0
  endif
  call vice#rpc#request(
        \ 'trust',
        \ {'path': l:exact_path},
        \ {err, res -> s:on_build_db_trusted(a:src_bufnr, a:pane_id, l:exact_path, err, res)}
        \ )
  return 1
endfunction

function! s:show_build_db_picker(dbs, src_bufnr, pane_id) abort
  let l:entries = [{'kind': 'auto', 'path': '', 'rel_path': 'Auto (default)', 'trusted': 1, 'label': 'Auto (default)'}]
  for l:db in a:dbs
    if type(l:db) != v:t_dict || empty(get(l:db, 'path', ''))
      continue
    endif
    let l:item = copy(l:db)
    let l:item.kind = 'db'
    let l:item.label = s:format_build_db_label(l:db)
    call add(l:entries, l:item)
  endfor
  if has('nvim')
    call luaeval("require('vice')._select_build_db(_A[1], _A[2], _A[3])", [l:entries, a:src_bufnr, a:pane_id])
    return 1
  endif
  let l:prompt = ['Select compile_commands.json build DB:']
  let l:idx = 1
  for l:it in l:entries
    call add(l:prompt, printf('%2d. %s', l:idx, l:it.label))
    let l:idx += 1
  endfor
  let l:pick = inputlist(l:prompt)
  if l:pick >= 1 && l:pick <= len(l:entries)
    return vice#core#_on_build_db_picked(a:src_bufnr, a:pane_id, l:entries[l:pick - 1])
  endif
  return 0
endfunction

function! s:on_list_compile_dbs(src_bufnr, pane_id, requested, err, res) abort
  if type(a:err) == v:t_dict
    call vice#compat#notify('list_compile_dbs failed: ' . get(a:err, 'message', ''), 'error')
    return 0
  endif
  let l:sess = vice#core#get_session(a:src_bufnr)
  if empty(l:sess) || (!empty(a:pane_id) && !has_key(l:sess.mirrors, a:pane_id))
    return 0
  endif
  let l:dbs = type(a:res) == v:t_dict ? get(a:res, 'databases', []) : []
  if type(l:dbs) != v:t_list
    let l:dbs = []
  endif
  let s:cached_build_dbs = copy(l:dbs)
  if !empty(a:requested)
    for l:db in l:dbs
      if type(l:db) != v:t_dict
        continue
      endif
      if get(l:db, 'path', '') ==# a:requested || get(l:db, 'rel_path', '') ==# a:requested
        return vice#core#_on_build_db_picked(a:src_bufnr, a:pane_id, l:db)
      endif
    endfor
    call vice#compat#notify('Build DB not found in workspace: ' . a:requested, 'warn')
    return 0
  endif
  return s:show_build_db_picker(l:dbs, a:src_bufnr, a:pane_id)
endfunction

function! vice#core#build_dir(arg) abort
  let [l:sess, l:panes] = s:snapshot_target_panes(bufnr('%'))
  if empty(l:sess) || empty(l:panes)
    call vice#compat#notify('No active vice pane for current buffer.', 'warn')
    return 0
  endif
  let l:src_bufnr = l:sess.src_bufnr
  let l:pane_id = len(l:panes) == 1 ? l:panes[0].pane_id : ''
  let l:req = trim(a:arg)
  if l:req ==? 'auto'
    call s:apply_build_db_to_panes(l:src_bufnr, l:pane_id, '')
    call vice#compat#notify('Build DB reset to Auto (default).', 'info')
    return 1
  endif
  let l:src_path = fnamemodify(bufname(l:src_bufnr), ':p')
  if empty(l:src_path) || !filereadable(l:src_path)
    call vice#compat#notify('Save the source file before selecting a build DB.', 'warn')
    return 0
  endif
  if !vice#rpc#ensure_started()
    return 0
  endif
  let l:params = {'source_path': l:src_path, 'workspace_root': getcwd()}
  return vice#rpc#request(
        \ 'list_compile_dbs',
        \ l:params,
        \ {err, res -> s:on_list_compile_dbs(l:src_bufnr, l:pane_id, l:req, err, res)}
        \ )
endfunction

let s:cached_compiler_ids = []

function! vice#core#cached_compiler_ids() abort
  return copy(s:cached_compiler_ids)
endfunction

function! vice#core#list_compilers() abort
  call vice#rpc#request('list_compilers', {}, function('s:on_list_compilers'))
endfunction

function! s:on_list_compilers(err, res) abort
  if type(a:err) == v:t_dict
    call vice#compat#notify('list_compilers failed: ' . get(a:err, 'message', ''), 'error')
    return
  endif
  let l:list = get(a:res, 'compilers', [])
  let l:ids = []
  let l:out = ['=== vice Compilers ===']
  for l:c in l:list
    let l:cid = get(l:c, 'id', '')
    if !empty(l:cid)
      call add(l:ids, l:cid)
    endif
    let l:avail = get(l:c, 'available', 0) ? 'OK     ' : 'MISSING'
    let l:target = empty(get(l:c, 'target', '')) ? '' : (' [' . l:c.target . ']')
    call add(l:out, '  ' . l:avail . ' ' . l:cid . ' (' . get(l:c, 'source', 'builtin') . ')' . l:target . ' -> ' . get(l:c, 'executable', ''))
  endfor
  let s:cached_compiler_ids = l:ids
  call add(l:out, '')
  call add(l:out, '; Press q to close.')
  call vice#compat#show_text_pane('vice://compilers', l:out)
endfunction

function! s:clear_augroup(name) abort
  if exists('#' . a:name)
    silent! execute 'autocmd! ' . a:name
    silent! execute 'augroup! ' . a:name
  endif
endfunction

function! vice#core#setup_buffer_autocmds(src_bufnr, dst_bufnr) abort
  let l:src_group = 'ViceSrc_' . a:src_bufnr
  execute 'augroup ' . l:src_group
    autocmd!
    execute 'autocmd TextChanged,TextChangedI <buffer=' . a:src_bufnr . '> call vice#core#schedule_update(' . a:src_bufnr . ')'
    execute 'autocmd CursorMoved <buffer=' . a:src_bufnr . '> call vice#view#on_cursor_moved(' . a:src_bufnr . ')'
    execute 'autocmd BufEnter <buffer=' . a:src_bufnr . '> call vice#view#maybe_install_remark_mappings(' . a:src_bufnr . ')'
    execute 'autocmd BufWipeout,BufDelete <buffer=' . a:src_bufnr . '> call vice#core#on_src_closed(' . a:src_bufnr . ')'
  augroup END

  let l:dst_group = 'ViceDst_' . a:dst_bufnr
  execute 'augroup ' . l:dst_group
    autocmd!
    execute 'autocmd CursorMoved <buffer=' . a:dst_bufnr . '> call vice#view#on_cursor_moved(' . a:dst_bufnr . ')'
    execute 'autocmd BufWipeout,BufDelete <buffer=' . a:dst_bufnr . '> call vice#core#on_dst_closed(' . a:dst_bufnr . ')'
  augroup END

  augroup ViceGlobalLifecycle
    autocmd!
    autocmd VimLeavePre * call vice#core#shutdown_all()
  augroup END
endfunction

function! vice#core#on_dst_closed(dst_bufnr) abort
  let l:dst_key = string(a:dst_bufnr)
  call s:clear_augroup('ViceDst_' . a:dst_bufnr)
  call vice#compat#clear_highlights(a:dst_bufnr)
  call vice#compat#clear_heatmap(a:dst_bufnr)
  call vice#compat#forget_buffer(a:dst_bufnr)
  if !has_key(s:dst_to_pane, l:dst_key)
    return
  endif

  let l:ref = remove(s:dst_to_pane, l:dst_key)
  let l:src_key = string(l:ref.src_bufnr)
  let l:sess = get(s:sessions, l:src_key, {})
  if empty(l:sess)
    return
  endif

  if has_key(l:sess.mirrors, l:ref.pane_id)
    call remove(l:sess.mirrors, l:ref.pane_id)
    call vice#rpc#notify('cancel', {'pane_id': l:ref.pane_id})
  endif

  if empty(l:sess.mirrors)
    call s:cleanup_session_only(l:ref.src_bufnr)
  else
    call vice#view#render_highlights(l:sess)
    call vice#view#render_metrics(l:sess)
    call vice#view#render_diagnostics(l:sess)
    call vice#view#render_remarks(l:sess)
    call vice#view#refresh_semantic_diff(l:sess)
  endif
endfunction

function! s:cleanup_session_only(src_bufnr) abort
  let l:src_key = string(a:src_bufnr)
  call s:clear_augroup('ViceSrc_' . a:src_bufnr)
  if has_key(s:sessions, l:src_key)
    let l:sess = remove(s:sessions, l:src_key)
    if l:sess.debounce_timer != -1
      silent! call timer_stop(l:sess.debounce_timer)
    endif
  endif
  if bufexists(a:src_bufnr)
    call vice#compat#clear_highlights(a:src_bufnr)
    call vice#compat#clear_metrics(a:src_bufnr)
    call vice#compat#clear_diagnostics(a:src_bufnr)
    call vice#compat#clear_remarks(a:src_bufnr)
    call vice#compat#clear_source_heat(a:src_bufnr)
    call vice#compat#clear_dead_lines(a:src_bufnr)
    call setbufvar(a:src_bufnr, 'vice_source_cost_status', '')
    call vice#view#clear_remarks_list(a:src_bufnr)
    call vice#view#remove_remark_mappings(a:src_bufnr)
  endif
  call vice#compat#forget_buffer(a:src_bufnr)
endfunction

function! vice#core#on_src_closed(src_bufnr) abort
  let l:src_key = string(a:src_bufnr)
  let l:sess = get(s:sessions, l:src_key, {})
  if empty(l:sess)
    call s:clear_augroup('ViceSrc_' . a:src_bufnr)
    call vice#compat#forget_buffer(a:src_bufnr)
    return
  endif

  let l:dst_bufs = []
  for l:pane in values(l:sess.mirrors)
    call add(l:dst_bufs, l:pane.dst_bufnr)
    call vice#rpc#notify('cancel', {'pane_id': l:pane.pane_id})
    if has_key(s:dst_to_pane, string(l:pane.dst_bufnr))
      call remove(s:dst_to_pane, string(l:pane.dst_bufnr))
    endif
  endfor

  call s:cleanup_session_only(a:src_bufnr)

  for l:dbuf in l:dst_bufs
    call s:clear_augroup('ViceDst_' . l:dbuf)
    call vice#compat#clear_highlights(l:dbuf)
    call vice#compat#clear_heatmap(l:dbuf)
    call vice#compat#forget_buffer(l:dbuf)
    if bufexists(l:dbuf)
      silent! execute 'bwipeout! ' . l:dbuf
    endif
  endfor
endfunction

function! vice#core#close() abort
  let l:cur = bufnr('%')
  if has_key(s:dst_to_pane, string(l:cur))
    let l:winid = bufwinid(l:cur)
    if l:winid != -1 && winnr('$') > 1
      call win_gotoid(l:winid)
      close
    else
      silent! execute 'bwipeout! ' . l:cur
    endif
    return
  endif

  let l:sess = vice#core#get_session(l:cur)
  if empty(l:sess)
    return
  endif
  call vice#core#on_src_closed(l:sess.src_bufnr)
endfunction

function! vice#core#shutdown_all() abort
  call vice#passes#close()
  for l:src_key in keys(copy(s:sessions))
    call vice#core#on_src_closed(str2nr(l:src_key))
  endfor
  call vice#rpc#stop()
endfunction

function! vice#core#inspect_bin(fargs) abort
  if empty(a:fargs) || empty(trim(a:fargs[0]))
    call vice#compat#notify('Usage: :ViceInspectBin <file> [symbol]', 'warn')
    return 0
  endif
  if !vice#rpc#ensure_started()
    return 0
  endif
  let l:src_bufnr = bufnr('%')
  let l:src_path = expand('%:p')
  if (empty(l:src_path) || bufname('%') =~# '^vice://')
        \ && exists('b:vice_inspect_src_bufnr')
        \ && bufexists(b:vice_inspect_src_bufnr)
    let l:src_bufnr = b:vice_inspect_src_bufnr
    let l:src_path = fnamemodify(bufname(l:src_bufnr), ':p')
  endif
  let l:path = fnamemodify(a:fargs[0], ':p')
  let l:symbol = len(a:fargs) >= 2 ? join(a:fargs[1:], ' ') : ''
  let l:params = {
        \ 'path': l:path,
        \ 'syntax': get(g:, 'vice_syntax', 'intel'),
        \ 'demangle': get(g:, 'vice_demangle', 1) ? v:true : v:false,
        \ 'workspace_root': getcwd(),
        \ 'debug_lines': v:true,
        \ }
  if !empty(l:src_path) && filereadable(l:src_path)
    let l:params.source_path = l:src_path
  endif
  if !empty(l:symbol)
    let l:params.symbol = l:symbol
  endif
  return vice#rpc#request(
        \ 'inspect_binary',
        \ l:params,
        \ {err, res -> s:on_inspect_bin_response(l:path, l:src_bufnr, err, res)}
        \ )
endfunction

function! s:inspect_bin_select_symbol() abort
  let l:bin = get(b:, 'vice_inspect_bin_path', '')
  let l:syms = get(b:, 'vice_inspect_symbols', [])
  let l:idx = line('.') - 3
  if empty(l:bin) || l:idx < 0 || l:idx >= len(l:syms)
    return
  endif
  call vice#core#inspect_bin([l:bin, l:syms[l:idx].name])
endfunction

function! s:norm_inspect_path(path) abort
  let l:p = substitute(trim(a:path), '\\', '/', 'g')
  let l:p = substitute(l:p, '/\+', '/', 'g')
  if l:p =~# '^[A-Za-z]:/' || has('win32') || has('win64')
    let l:p = tolower(l:p)
  endif
  return l:p
endfunction

function! s:inspect_file_matches_buf(debug_file, src_bufnr) abort
  if empty(a:debug_file) || !bufexists(a:src_bufnr)
    return 0
  endif
  let l:src_full = fnamemodify(bufname(a:src_bufnr), ':p')
  if empty(l:src_full)
    return 0
  endif
  let l:dbg_norm = s:norm_inspect_path(a:debug_file)
  let l:src_norm = s:norm_inspect_path(l:src_full)
  if l:dbg_norm =~# '^/' || l:dbg_norm =~# '^[A-Za-z]:/'
    return l:dbg_norm ==# l:src_norm
  endif
  if stridx(l:dbg_norm, '/') == -1
    let l:src_tail = s:norm_inspect_path(fnamemodify(l:src_full, ':t'))
    return !empty(l:src_tail) && l:dbg_norm ==# l:src_tail
  endif
  return l:src_norm =~# '\V/' . escape(l:dbg_norm, '\') . '\$'
endfunction

function! s:ensure_inspect_buf(src_bufnr) abort
  let l:buf = get(s:inspect_bufs, string(a:src_bufnr), -1)
  if l:buf > 0 && bufexists(l:buf)
    let l:win = bufwinid(l:buf)
    if l:win != -1
      call win_gotoid(l:win)
    else
      rightbelow vsplit
      execute 'buffer ' . l:buf
    endif
    call vice#compat#clear_highlights(l:buf)
    call vice#compat#clear_reg_highlights(l:buf)
    if bufexists(a:src_bufnr)
          \ && getbufvar(a:src_bufnr, 'vice_inspect_hl_owner', -1) == l:buf
          \ && empty(vice#core#get_session(a:src_bufnr))
      call vice#compat#clear_highlights(a:src_bufnr)
      call setbufvar(a:src_bufnr, 'vice_inspect_hl_owner', -1)
    endif
    setlocal modifiable
    silent! %delete _
    return l:buf
  endif
  rightbelow vnew
  let l:buf = bufnr('%')
  let s:inspect_bufs[string(a:src_bufnr)] = l:buf
  silent! execute 'file ' . fnameescape('vice://inspect-bin/' . a:src_bufnr)
  setlocal buftype=nofile bufhidden=wipe nobuflisted noswapfile nowrap nomodeline tabstop=8
  let &l:statusline = ' [vice: %{get(b:, "vice_status", "")}]%=%l/%L '
  return l:buf
endfunction

function! s:apply_inspect_bin_highlights(src_bufnr, dst_bufnr, res) abort
  let b:vice_inspect_src_bufnr = a:src_bufnr
  let l:mappings = get(a:res, 'mappings', {})
  let b:vice_inspect_mappings = type(l:mappings) == v:t_dict ? l:mappings : {}
  let l:s2a = type(l:mappings) == v:t_dict ? get(l:mappings, 'source_to_asm', {}) : {}
  if empty(l:s2a) || !bufexists(a:src_bufnr) || !bufexists(a:dst_bufnr)
    return
  endif
  let l:files = get(a:res, 'files', [])
  let l:primary = !empty(l:files) ? l:files[0] : ''
  if !s:inspect_file_matches_buf(l:primary, a:src_bufnr)
    return
  endif
  let l:sorted_lines = sort(map(keys(l:s2a), {_, k -> str2nr(k)}), 'n')
  let l:src_items = []
  let l:dst_items = []
  let l:cidx = 1
  for l:sline in l:sorted_lines
    call add(l:src_items, [l:sline, l:cidx])
    for l:alnum in get(l:s2a, string(l:sline), [])
      call add(l:dst_items, [l:alnum, l:cidx])
    endfor
    let l:cidx += 1
  endfor
  call vice#compat#clear_highlights(a:dst_bufnr)
  call vice#compat#highlight_lines(a:dst_bufnr, l:dst_items)
  " Never clobber an active :ViceOpen session's source highlights.
  if empty(vice#core#get_session(a:src_bufnr))
    call vice#compat#clear_highlights(a:src_bufnr)
    call vice#compat#highlight_lines(a:src_bufnr, l:src_items)
    call setbufvar(a:src_bufnr, 'vice_inspect_hl_owner', a:dst_bufnr)
  endif
endfunction

function! s:on_inspect_buf_wipe(src_bufnr, dst_bufnr) abort
  if get(s:inspect_bufs, string(a:src_bufnr), -1) == a:dst_bufnr
    call remove(s:inspect_bufs, string(a:src_bufnr))
  endif
  if bufexists(a:src_bufnr)
        \ && getbufvar(a:src_bufnr, 'vice_inspect_hl_owner', -1) == a:dst_bufnr
        \ && empty(vice#core#get_session(a:src_bufnr))
    call vice#compat#clear_highlights(a:src_bufnr)
    call setbufvar(a:src_bufnr, 'vice_inspect_hl_owner', -1)
  endif
  call vice#compat#clear_reg_highlights(a:dst_bufnr)
  call s:clear_augroup('ViceInspect_' . a:dst_bufnr)
endfunction

function! s:on_inspect_bin_response(path, src_bufnr, err, res) abort
  if type(a:err) == v:t_dict
    call vice#compat#notify('Binary inspect failed: ' . get(a:err, 'message', ''), 'error')
    return
  endif
  if type(a:res) != v:t_dict || !get(a:res, 'ok', 0)
    let l:msg = type(a:res) == v:t_dict ? get(a:res, 'error', 'unknown error') : 'invalid response'
    call vice#compat#notify('Binary inspect failed: ' . l:msg, 'error')
    return
  endif

  let l:mode = get(a:res, 'mode', 'symbols')
  let l:base = fnamemodify(a:path, ':t')
  let l:buf = s:ensure_inspect_buf(a:src_bufnr)
  silent! nunmap <buffer> <CR>
  silent! nunmap <buffer> K
  silent! nunmap <buffer> gd
  call s:clear_augroup('ViceInspect_' . l:buf)

  if l:mode ==# 'symbols'
    let l:syms = get(a:res, 'symbols', [])
    let l:out = ['; vice binary symbols: ' . l:base . ' (' . len(l:syms) . ' functions — press <CR> to disassemble)', '']
    for l:s in l:syms
      let l:sz = type(get(l:s, 'size', v:null)) == v:t_number ? printf('%6dB', l:s.size) : '      -'
      call add(l:out, printf('%s  %s  %s', get(l:s, 'address', ''), l:sz, get(l:s, 'demangled', get(l:s, 'name', ''))))
    endfor
    call setline(1, l:out)
    let b:vice_inspect_bin_path = a:path
    let b:vice_inspect_src_bufnr = a:src_bufnr
    let b:vice_inspect_symbols = l:syms
    let b:vice_inspect_mappings = {}
    let b:vice_inspect_target = ''
    let b:vice_status = 'inspect-bin:' . l:base
    setlocal filetype= foldmethod=manual nomodifiable nomodified
    nnoremap <buffer> <silent> <CR> :<C-u>call <SID>inspect_bin_select_symbol()<CR>
    nnoremap <buffer> <silent> q    :<C-u>bwipeout!<CR>
    execute 'augroup ViceInspect_' . l:buf
      autocmd!
      execute 'autocmd BufWipeout <buffer=' . l:buf . '> call s:on_inspect_buf_wipe(' . a:src_bufnr . ', ' . l:buf . ')'
    augroup END
  else
    let l:lines = map(copy(get(a:res, 'lines', [])), 'get(v:val, "text", "")')
    if empty(l:lines)
      let l:lines = ['; No disassembly lines returned for symbol: ' . string(get(a:res, 'symbol', ''))]
    endif
    call setline(1, l:lines)
    let b:vice_inspect_bin_path = a:path
    let b:vice_inspect_src_bufnr = a:src_bufnr
    let l:comp_meta = get(a:res, 'compiler', v:null)
    let b:vice_inspect_target = get(a:res, 'target', type(l:comp_meta) == v:t_dict ? get(l:comp_meta, 'target', '') : '')
    let l:sym_raw = get(a:res, 'symbol', '*')
    let l:sym_label = type(l:sym_raw) == v:t_string && !empty(l:sym_raw) ? l:sym_raw : '*'
    let b:vice_status = 'inspect-bin:' . l:base . ':' . l:sym_label
    setlocal filetype=asm nomodifiable nomodified
    if get(g:, 'vice_folding', 1)
      setlocal foldmethod=expr
      setlocal foldexpr=vice#view#foldexpr(v:lnum)
      setlocal foldlevel=99
    endif
    nnoremap <buffer> <silent> K    :<C-u>call vice#view#explain_opcode('')<CR>
    nnoremap <buffer> <silent> gd   :<C-u>call vice#view#jump_to_label()<CR>
    nnoremap <buffer> <silent> <CR> :<C-u>call vice#view#jump_to_label()<CR>
    nnoremap <buffer> <silent> q    :<C-u>bwipeout!<CR>
    execute 'augroup ViceInspect_' . l:buf
      autocmd!
      execute 'autocmd CursorMoved <buffer=' . l:buf . '> call vice#view#on_inspect_cursor_moved(' . l:buf . ')'
      if bufexists(a:src_bufnr)
        execute 'autocmd CursorMoved <buffer=' . a:src_bufnr . '> call vice#view#on_src_inspect_cursor_moved(' . a:src_bufnr . ')'
      endif
      execute 'autocmd BufWipeout <buffer=' . l:buf . '> call s:on_inspect_buf_wipe(' . a:src_bufnr . ', ' . l:buf . ')'
    augroup END
    call s:apply_inspect_bin_highlights(a:src_bufnr, l:buf, a:res)
  endif
endfunction
