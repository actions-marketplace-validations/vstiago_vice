;;; vice.el --- Thin interactive compiler explorer client -*- lexical-binding: t; -*-

;; Copyright (C) 2026 vstiago
;; Author: vstiago
;; URL: https://vstiago.github.io/vice/
;; Version: 0.10.0
;; Package-Requires: ((emacs "27.1"))
;; Keywords: languages, tools, assembly, compiler

;; This file is part of vice and is distributed under the MIT License.

;;; Commentary:

;; A zero-external-dependency Emacs client for `vice serve' communicating over
;; async UTF-8 NDJSON JSON-RPC 2.0 via `make-process'.  Provides side-by-side
;; assembly/IR/bytecode output, 16-color bidirectional sync overlays, and
;; idle-debounced recompilation.

;;; Code:

(require 'cl-lib)
(require 'json)
(require 'subr-x)
(require 'xref)

(defgroup vice nil
  "Interactive compiler explorer client backed by `vice serve'."
  :group 'tools
  :prefix "vice-")

(defcustom vice-command '("vice" "serve")
  "Command and arguments used to launch the `vice serve' RPC engine."
  :type '(repeat string)
  :risky t
  :group 'vice)

(defcustom vice-default-compiler "auto"
  "Default compiler adapter ID passed to `vice serve'."
  :type 'string
  :group 'vice)

(defcustom vice-debounce-seconds 0.4
  "Idle delay in seconds before recompiling after a buffer edit."
  :type 'number
  :group 'vice)

(defcustom vice-syntax "intel"
  "Assembly syntax dialect for x86/x86-64 targets (\"intel\" or \"att\")."
  :type '(choice (const "intel") (const "att"))
  :group 'vice)

(defcustom vice-demangle t
  "When non-nil, request symbol demangling from `vice-core'."
  :type 'boolean
  :group 'vice)

(defcustom vice-dim-dead-lines nil
  "When non-nil, softly dim source lines with no directly attributed code.
Lines may be folded, if-converted, hoisted, or elided rather than dead."
  :type 'boolean
  :group 'vice)

(defcustom vice-sync-colors
  '("#1a2639" "#1a2e22" "#2c1d38" "#332b18"
    "#381d22" "#173036" "#292e1a" "#361c2e"
    "#1b3326" "#211f3b" "#382616" "#182b3a"
    "#2a2a2e" "#36201c" "#17332f" "#2e1e36")
  "Sixteen-color dark palette for bidirectional sync lookup helpers.
Overlays read `vice-sync-face-1' through `vice-sync-face-16'."
  :type '(repeat string)
  :group 'vice)

(defcustom vice-sync-light-colors
  '("#e6f2ff" "#e6f7e6" "#f5e6ff" "#fff8e1"
    "#ffe8ec" "#e0f7fa" "#f9fbe7" "#fce4ec"
    "#e8f5e9" "#ede7f6" "#fff3e0" "#e1f5fe"
    "#eeeeee" "#fbe9e7" "#e0f2f1" "#f3e5f5")
  "Sixteen-color light palette for bidirectional sync lookup helpers.
Overlays read `vice-sync-face-1' through `vice-sync-face-16'."
  :type '(repeat string)
  :group 'vice)

(defface vice-sync-face-1
  '((((class color) (background light)) :background "#e6f2ff" :extend t)
    (((class color) (background dark))  :background "#1a2639" :extend t)
    (t :extend t))
  "Sync overlay face 1 for bidirectional source/assembly highlighting."
  :group 'vice)

(defface vice-sync-face-2
  '((((class color) (background light)) :background "#e6f7e6" :extend t)
    (((class color) (background dark))  :background "#1a2e22" :extend t)
    (t :extend t))
  "Sync overlay face 2 for bidirectional source/assembly highlighting."
  :group 'vice)

(defface vice-sync-face-3
  '((((class color) (background light)) :background "#f5e6ff" :extend t)
    (((class color) (background dark))  :background "#2c1d38" :extend t)
    (t :extend t))
  "Sync overlay face 3 for bidirectional source/assembly highlighting."
  :group 'vice)

(defface vice-sync-face-4
  '((((class color) (background light)) :background "#fff8e1" :extend t)
    (((class color) (background dark))  :background "#332b18" :extend t)
    (t :extend t))
  "Sync overlay face 4 for bidirectional source/assembly highlighting."
  :group 'vice)

(defface vice-sync-face-5
  '((((class color) (background light)) :background "#ffe8ec" :extend t)
    (((class color) (background dark))  :background "#381d22" :extend t)
    (t :extend t))
  "Sync overlay face 5 for bidirectional source/assembly highlighting."
  :group 'vice)

(defface vice-sync-face-6
  '((((class color) (background light)) :background "#e0f7fa" :extend t)
    (((class color) (background dark))  :background "#173036" :extend t)
    (t :extend t))
  "Sync overlay face 6 for bidirectional source/assembly highlighting."
  :group 'vice)

(defface vice-sync-face-7
  '((((class color) (background light)) :background "#f9fbe7" :extend t)
    (((class color) (background dark))  :background "#292e1a" :extend t)
    (t :extend t))
  "Sync overlay face 7 for bidirectional source/assembly highlighting."
  :group 'vice)

(defface vice-sync-face-8
  '((((class color) (background light)) :background "#fce4ec" :extend t)
    (((class color) (background dark))  :background "#361c2e" :extend t)
    (t :extend t))
  "Sync overlay face 8 for bidirectional source/assembly highlighting."
  :group 'vice)

(defface vice-sync-face-9
  '((((class color) (background light)) :background "#e8f5e9" :extend t)
    (((class color) (background dark))  :background "#1b3326" :extend t)
    (t :extend t))
  "Sync overlay face 9 for bidirectional source/assembly highlighting."
  :group 'vice)

(defface vice-sync-face-10
  '((((class color) (background light)) :background "#ede7f6" :extend t)
    (((class color) (background dark))  :background "#211f3b" :extend t)
    (t :extend t))
  "Sync overlay face 10 for bidirectional source/assembly highlighting."
  :group 'vice)

(defface vice-sync-face-11
  '((((class color) (background light)) :background "#fff3e0" :extend t)
    (((class color) (background dark))  :background "#382616" :extend t)
    (t :extend t))
  "Sync overlay face 11 for bidirectional source/assembly highlighting."
  :group 'vice)

(defface vice-sync-face-12
  '((((class color) (background light)) :background "#e1f5fe" :extend t)
    (((class color) (background dark))  :background "#182b3a" :extend t)
    (t :extend t))
  "Sync overlay face 12 for bidirectional source/assembly highlighting."
  :group 'vice)

(defface vice-sync-face-13
  '((((class color) (background light)) :background "#eeeeee" :extend t)
    (((class color) (background dark))  :background "#2a2a2e" :extend t)
    (t :extend t))
  "Sync overlay face 13 for bidirectional source/assembly highlighting."
  :group 'vice)

(defface vice-sync-face-14
  '((((class color) (background light)) :background "#fbe9e7" :extend t)
    (((class color) (background dark))  :background "#36201c" :extend t)
    (t :extend t))
  "Sync overlay face 14 for bidirectional source/assembly highlighting."
  :group 'vice)

(defface vice-sync-face-15
  '((((class color) (background light)) :background "#e0f2f1" :extend t)
    (((class color) (background dark))  :background "#17332f" :extend t)
    (t :extend t))
  "Sync overlay face 15 for bidirectional source/assembly highlighting."
  :group 'vice)

(defface vice-sync-face-16
  '((((class color) (background light)) :background "#f3e5f5" :extend t)
    (((class color) (background dark))  :background "#2e1e36" :extend t)
    (t :extend t))
  "Sync overlay face 16 for bidirectional source/assembly highlighting."
  :group 'vice)

(defconst vice--sync-faces
  '(vice-sync-face-1 vice-sync-face-2 vice-sync-face-3 vice-sync-face-4
    vice-sync-face-5 vice-sync-face-6 vice-sync-face-7 vice-sync-face-8
    vice-sync-face-9 vice-sync-face-10 vice-sync-face-11 vice-sync-face-12
    vice-sync-face-13 vice-sync-face-14 vice-sync-face-15 vice-sync-face-16)
  "Ordered list of 16 theme-aware sync overlay faces.")

(defface vice-cursor-sync
  '((((class color) (background light)) :underline "#3b82f6" :extend t)
    (((class color) (background dark))  :underline "#7aa2f7" :extend t)
    (t :underline t :extend t))
  "Subtle face highlighting the active line and its mapped counterparts."
  :group 'vice)

(defface vice-stale-face
  '((t :inherit shadow))
  "Face dimming stale compiler output after a transient compile error."
  :group 'vice)

(defface vice-dead-line-face
  '((t :inherit shadow))
  "Face softly dimming source lines with no directly attributed code."
  :group 'vice)

(defconst vice--dead-line-help-echo
  "No directly attributed code — possibly folded or elided"
  "Truthful tooltip text displayed on dimmed elided-line overlays.")

(defconst vice--builtin-compilers
  '("auto"
    "clang" "clang++" "gcc" "g++"
    "llvm-ir" "ir" "clang-ir"
    "llvm-mca" "mca"
    "objdump" "disasm"
    "wasm" "wat"
    "rustc" "rust"
    "msvc" "cl"
    "zig" "go"
    "python-dis" "python" "py" "dis"
    "python-ast" "ast"
    "java" "javac" "javap" "jvm"
    "preprocess" "pp" "cpp-e"
    "sqlite" "sql" "vdbe"
    "cuda-ptx" "cuda" "ptx" "nvcc"
    "cuda-sass" "sass"
    "mlir" "mlir-opt"
    "node-v8" "js" "v8" "ignition"
    "luajit" "lua"
    "amdgpu" "hip" "rocm" "amdgcn" "hipcc"
    "spirv" "spv" "spirv-dis" "glslang" "vulkan" "glsl" "hlsl" "opencl"
    "swift" "swiftc"
    "ocaml" "ocamlopt"
    "haskell" "ghc" "hs"
    "haskell-core" "ghc-core" "haskell-simpl"
    "nim" "nimc"
    "odin" "odinc")
  "Built-in compiler IDs and aliases mirroring `src/vice_core/registry.py'.")

(defconst vice--max-rx-bytes (* 16 1024 1024)
  "Maximum buffered incomplete NDJSON line size before resetting `vice--rx-buffer'.")

(defconst vice--crash-backoff-threshold 3
  "Number of quick consecutive worker crashes before backoff engages.")

(defconst vice--crash-backoff-base-seconds 1.0
  "Initial exponential crash backoff delay in seconds.")

(defconst vice--crash-backoff-max-seconds 30.0
  "Maximum exponential crash backoff delay cap in seconds.")

(defconst vice--crash-stable-uptime-seconds 2.0
  "Minimum uptime in seconds before an exit stops counting as a quick crash.")

(defvar vice--process nil
  "Running `vice serve' subprocess, or nil.")

(defvar vice--process-start-time 0.0
  "Floating-point timestamp when `vice--process' was last launched.")

(defvar vice--consecutive-crashes 0
  "Count of consecutive quick abnormal worker exits.")

(defvar vice--backoff-until 0.0
  "Floating-point timestamp until which worker restarts are suppressed.")

(defvar vice--cached-compilers nil
  "Compiler IDs dynamically fetched from `vice serve' via `list_compilers'.")

(defvar vice--cached-compiler-entries (make-hash-table :test 'equal)
  "Map from compiler ID string to descriptor alist from `list_compilers'.")

(defvar vice-flags-history nil
  "Minibuffer history list for `vice-set-flags'.")

(defconst vice--flags-history-max 50
  "Maximum number of entries retained in `vice-flags-history'.")

(defconst vice--flags-history-entry-max 4096
  "Maximum character length retained for a `vice-flags-history' entry.")

(defvar vice--compilers-refreshed nil
  "Non-nil after auto-refreshing compilers for the active worker session.")

(defvar vice--rx-buffer ""
  "Incomplete trailing NDJSON chunk buffered from `vice--process'.")

(defvar vice--next-id 1
  "Monotonic JSON-RPC 2.0 request ID counter.")

(defvar vice--pending (make-hash-table :test 'eql)
  "Map from integer JSON-RPC request ID to callback function.")

(defvar-local vice--asm-buffer nil
  "Associated read-only assembly buffer for the current source buffer.")

(defvar-local vice--source-buffer nil
  "Source buffer associated with the current `vice-asm-mode' buffer.")

(defvar-local vice--compiler-id nil
  "Active compiler ID for the current source buffer.")

(defvar-local vice--extra-args nil
  "Active extra compiler flag list for the current source buffer.")

(defvar-local vice--debounce-timer nil
  "Pending idle timer used to debounce recompilation.")

(defvar-local vice--compile-seq 0
  "Monotonic per-buffer sequence number rejecting stale compile responses.")

(defvar-local vice--closing nil
  "Re-entrancy guard preventing recursive `vice-close' during `kill-buffer-hook'.")

(defconst vice--opcode-cache-max 512
  "Maximum number of cached `explain_opcode' summaries for `eldoc'.")

(defconst vice--max-elided-source-bytes (* 2 1024 1024)
  "Maximum UTF-8 source byte size sent to `source_cost' for elided lines.")

(defvar eldoc-documentation-functions)
(defvar eldoc-documentation-function)

(defvar vice--opcode-cache (make-hash-table :test 'equal)
  "Bounded cache mapping `(COMPILER-ID . MNEMONIC)' to 1-line opcode summary.")

(defvar vice--opcode-cache-keys nil
  "Insertion-order queue of keys in `vice--opcode-cache' for FIFO eviction.")

(defvar vice--opcode-inflight (make-hash-table :test 'equal)
  "Set of `(COMPILER-ID . MNEMONIC)' keys with active `eldoc' RPC requests.")

(defvar vice--in-cursor-sync nil
  "Re-entrancy guard preventing recursive cursor-sync updates.")

(defvar-local vice--sync-overlays nil
  "List of bidirectional sync overlays owned by vice in this buffer.")

(defvar-local vice--cursor-sync-overlays nil
  "List of active cursor-sync overlays owned by vice in this buffer.")

(defvar-local vice--last-sync-line nil
  "Last 1-based line number processed by `vice--cursor-sync-post-command'.")

(defvar-local vice--src-to-asm-map nil
  "Hash table mapping 1-based source lines to lists of 1-based asm lines.")

(defvar-local vice--asm-to-src-map nil
  "Hash table mapping 1-based asm lines to lists of 1-based source lines.")

(defvar-local vice--mapped-min-line nil
  "Lowest mapped 1-based source line in the latest compilation result.")

(defvar-local vice--mapped-max-line nil
  "Highest mapped 1-based source line in the latest compilation result.")

(defvar-local vice--last-result nil
  "Latest successful `compile' RPC result alist for the current source buffer.")

(defvar-local vice--pane-symbols nil
  "Cached `pane_symbols' RPC result alist for the linked buffers.")

(defvar-local vice--compile-db-path nil
  "Explicitly selected `compile_commands.json' path, or nil for auto.")

(defvar-local vice--build-db-seq 0
  "Monotonic per-buffer sequence rejecting stale `list_compile_dbs' replies.")

(defvar-local vice--source-cost-cache nil
  "Cached `source_cost' tables (`lines' and `elided') for the source buffer.")

(defvar-local vice--dead-line-overlays nil
  "List of opt-in elided-line dimming overlays owned by vice in this buffer.")

(defvar-local vice--has-rendered-output nil
  "Non-nil once `vice--render-result' has displayed compiled output lines.")

(defvar-local vice--stale-overlay nil
  "Overlay dimming stale compiler output after a transient compile error.")

(defvar-local vice--is-stale nil
  "Non-nil when the current `vice-asm-mode' buffer shows stale output.")

(defvar-local vice--stale-error nil
  "Latest transient compile error string while output is marked stale.")

(defvar-local vice--prev-eldoc-function nil
  "Previous `eldoc-documentation-function' value saved on Emacs 27.")

(defconst vice--asm-nonlocal-label-re
  (concat
   "\\(?:"
   "[AC-KM-Zac-km-z_][A-Za-z0-9_.$@]*"
   "\\|[Ll]\\(?:[AC-Zac-z0-9_.$@][A-Za-z0-9_.$@]*\\|[Bb]\\(?:[AC-Zac-z0-9_.$@][A-Za-z0-9_.$@]*\\)?\\)?"
   "\\|[Bb]\\(?:[AC-Zac-z0-9_.$@][A-Za-z0-9_.$@]*\\|[Bb][A-Za-z_.$@][A-Za-z0-9_.$@]*\\)?"
   "\\)")
  "Regexp matching top-level labels while skipping local labels.")

(defvar vice--asm-font-lock-keywords
  (let ((reg-re
         (concat
          "\\_<"
          (regexp-opt
           '("rax" "rbx" "rcx" "rdx" "rsi" "rdi" "rbp" "rsp" "rip"
             "eax" "ebx" "ecx" "edx" "esi" "edi" "ebp" "esp" "eip"
             "ax" "bx" "cx" "dx" "si" "di" "bp" "sp"
             "al" "ah" "bl" "bh" "cl" "ch" "dl" "dh"
             "sil" "dil" "bpl" "spl"
             "r8" "r9" "r10" "r11" "r12" "r13" "r14" "r15"
             "r8d" "r9d" "r10d" "r11d" "r12d" "r13d" "r14d" "r15d"
             "r8w" "r9w" "r10w" "r11w" "r12w" "r13w" "r14w" "r15w"
             "r8b" "r9b" "r10b" "r11b" "r12b" "r13b" "r14b" "r15b"
             "lr" "fp" "xzr" "wzr"
             "a0" "a1" "a2" "a3" "a4" "a5" "a6" "a7"
             "t0" "t1" "t2" "t3" "t4" "t5" "t6"
             "s0" "s1" "s2" "s3" "s4" "s5" "s6" "s7" "s8" "s9" "s10" "s11"))
          "\\_>")))
    `(;; String literals first so embedded delimiters stay intact.
      ("\"[^\"\\\\\n]*\\(?:\\\\.[^\"\\\\\n]*\\)*\"" . font-lock-string-face)
      ;; Line comments (`#', `;', `//', `--') and inline comments (`;', `//', `--').
      ("^[ \t]*#.*$" . font-lock-comment-face)
      ("\\(?:;\\|//\\|--\\).*$" . font-lock-comment-face)
      ;; Objdump function header and address prefix.
      ("^[ \t]*[0-9a-fA-F]+[ \t]+\\(<[^>\n]+>\\):"
       (1 font-lock-function-name-face))
      ("^[ \t]*[0-9a-fA-F]+:" . font-lock-constant-face)
      ;; Local labels (before top-level labels).
      ("^[ \t]*\\(?:\\.L\\|LBB\\|BB[0-9]+\\|\\$L\\)[A-Za-z0-9_.$@]*:"
       . font-lock-preprocessor-face)
      ;; Top-level labels.
      ("^[ \t]*\\([A-Za-z_.$@][A-Za-z0-9_.$@]*\\):"
       (1 font-lock-function-name-face))
      ;; LLVM IR, MLIR, and Python disassembly headers.
      ("^\\(define\\|declare\\)\\_>" (1 font-lock-keyword-face))
      ("^[ \t]*\\(func\\.func\\)\\_>" (1 font-lock-keyword-face))
      ("^Disassembly of .*:$" . font-lock-function-name-face)
      ;; Assembler directives.
      ("^[ \t]*\\.[A-Za-z_][A-Za-z0-9_.]*\\_>" . font-lock-preprocessor-face)
      ;; Instruction mnemonics (indented or following objdump address prefix).
      ("^[ \t]*[0-9a-fA-F]+:[ \t]+\\([A-Za-z][A-Za-z0-9_.]*\\)\\_>"
       (1 font-lock-keyword-face))
      ("^[ \t]+\\([A-Za-z][A-Za-z0-9_.]*\\)\\_>"
       (1 font-lock-keyword-face))
      ;; AT&T / LLVM IR / MLIR registers and SSA values (`%rax', `%0', `%foo').
      ("\\(?:^\\|[^A-Za-z0-9_]\\)\\(%[A-Za-z0-9_.]+\\)"
       (1 font-lock-variable-name-face))
      ;; ARM64 / vector / named registers.
      ("\\_<\\(?:[xw][0-9]\\|[xw][12][0-9]\\|[xw]30\\)\\_>" . font-lock-variable-name-face)
      ("\\_<[xyz]mm\\(?:[0-9]\\|[12][0-9]\\|3[01]\\)\\_>" . font-lock-variable-name-face)
      ("\\_<v\\(?:[0-9]\\|[12][0-9]\\|3[01]\\)\\_>" . font-lock-variable-name-face)
      (,reg-re . font-lock-variable-name-face)
      ;; Hex and decimal immediates (optional `#` or `$` prefix).
      ("\\(?:^\\|[^A-Za-z0-9_.]\\)\\([#$]?\\(?:-?0[xX][0-9a-fA-F]+\\|-?[0-9]+\\)\\)\\_>"
       (1 font-lock-constant-face))))
  "Linear-time `font-lock-keywords' for `vice-asm-mode'.")

(defvar vice--asm-imenu-generic-expression
  `(("LLVM IR" "^define[ \t]+[^@\n]*@\\(\"[^\"]+\"\\|[-A-Za-z0-9_.$]+\\)" 1)
    ("MLIR" "^[ \t]*func\\.func[ \t]+\\(?:private[ \t]+\\|public[ \t]+\\)?@\\(\"[^\"]+\"\\|[-A-Za-z0-9_.$]+\\)" 1)
    ("Python" "^Disassembly of \\([^:\n]+\\):" 1)
    ("JVM" "^[ \t]*\\(?:public\\|private\\|protected\\|static\\|final\\)\\b[^(\n]*[ \t]\\([A-Za-z0-9_$<>]+\\)(" 1)
    ("Objdump" "^[ \t]*[0-9a-fA-F]+[ \t]+<\\([^>\n]+\\)>:" 1)
    (nil ,(concat "^\\(" vice--asm-nonlocal-label-re "\\):") 1))
  "`imenu-generic-expression' matching top-level symbols in `vice-asm-mode'.")

(defvar vice--asm-outline-regexp
  (concat
   "\\(?:"
   "define[ \t]+[^@\n]*@"
   "\\|[ \t]*func\\.func[ \t]+"
   "\\|Disassembly of [^\n]+:"
   "\\|[ \t]*[0-9a-fA-F]+[ \t]+<[^>\n]+>:"
   "\\|" vice--asm-nonlocal-label-re ":"
   "\\)")
  "`outline-regexp' matching top-level function headers in `vice-asm-mode'.")

(define-derived-mode vice-asm-mode special-mode "Vice-Asm"
  "Major mode for read-only `vice' compiler output buffers."
  (setq-local truncate-lines t)
  (setq-local font-lock-defaults '(vice--asm-font-lock-keywords t))
  (setq-local imenu-generic-expression vice--asm-imenu-generic-expression)
  (setq-local outline-regexp vice--asm-outline-regexp)
  (setq-local outline-level (lambda () 1))
  (vice--install-eldoc)
  (add-hook 'xref-backend-functions #'vice--xref-backend nil t)
  (add-hook 'post-command-hook #'vice--cursor-sync-post-command nil t))

(defvar vice-command-map
  (let ((map (make-sparse-keymap)))
    (define-key map (kbd "o") #'vice-open)
    (define-key map (kbd "c") #'vice-compile)
    (define-key map (kbd "f") #'vice-set-flags)
    (define-key map (kbd "b") #'vice-select-build-db)
    (define-key map (kbd "e") #'vice-toggle-dead-lines)
    (define-key map (kbd "d") #'vice-explain-opcode)
    (define-key map (kbd "R") #'vice-refresh-compilers)
    (define-key map (kbd "q") #'vice-close)
    (define-key map (kbd "s") #'vice-stop)
    map)
  "User-bindable prefix keymap for `vice' commands.
Never bound to `C-c <letter>' by default; bind it explicitly, e.g.
`(global-set-key (kbd \"C-c v\") vice-command-map)'.")

(defvar vice-mode-map (make-sparse-keymap)
  "Keymap for `vice-mode' (empty by default; bind `vice-command-map').")

;;;###autoload
(define-minor-mode vice-mode
  "Minor mode enabled in source buffers with an active `vice' pane."
  :init-value nil
  :lighter " vice"
  :keymap vice-mode-map
  :group 'vice
  (if vice-mode
      (progn
        (add-hook 'after-change-functions #'vice--schedule-compile nil t)
        (add-hook 'post-command-hook #'vice--cursor-sync-post-command nil t)
        (add-hook 'kill-buffer-hook #'vice--on-kill-buffer nil t)
        (vice--install-eldoc))
    (remove-hook 'after-change-functions #'vice--schedule-compile t)
    (remove-hook 'post-command-hook #'vice--cursor-sync-post-command t)
    (remove-hook 'kill-buffer-hook #'vice--on-kill-buffer t)
    (vice--remove-eldoc)
    (when (timerp vice--debounce-timer)
      (cancel-timer vice--debounce-timer)
      (setq vice--debounce-timer nil))
    (vice--clear-cursor-sync-overlays (current-buffer))
    (vice--clear-dead-line-overlays (current-buffer))
    (vice--clear-overlays (current-buffer))
    (setq vice--pane-symbols nil
          vice--build-db-seq (1+ vice--build-db-seq))
    (when (and (not vice--closing)
               vice--asm-buffer
               (buffer-live-p vice--asm-buffer))
      (vice-close))))

(defun vice--line-color (source-line)
  "Return theme-appropriate sync overlay hex color for 1-based SOURCE-LINE."
  (let ((palette (if (eq (frame-parameter nil 'background-mode) 'light)
                     vice-sync-light-colors
                   vice-sync-colors)))
    (nth (mod (max 0 (1- source-line)) (length palette)) palette)))

(defun vice--line-face (source-line)
  "Return theme-aware sync overlay face symbol for 1-based SOURCE-LINE."
  (nth (mod (max 0 (1- source-line)) (length vice--sync-faces)) vice--sync-faces))

(defun vice--clear-overlays (buf)
  "Remove all vice sync overlays in buffer BUF."
  (when (buffer-live-p buf)
    (with-current-buffer buf
      (mapc #'delete-overlay vice--sync-overlays)
      (setq vice--sync-overlays nil))))

(defun vice--clear-cursor-sync-overlays (buf)
  "Remove active cursor-sync overlays in buffer BUF."
  (when (buffer-live-p buf)
    (with-current-buffer buf
      (mapc #'delete-overlay vice--cursor-sync-overlays)
      (setq vice--cursor-sync-overlays nil))))

(defun vice--clear-dead-line-overlays (buf)
  "Remove opt-in elided-line dimming overlays in buffer BUF."
  (when (buffer-live-p buf)
    (with-current-buffer buf
      (mapc #'delete-overlay vice--dead-line-overlays)
      (setq vice--dead-line-overlays nil))))

(defun vice--apply-dead-line-overlays (src-buf)
  "Apply or clear opt-in elided-line dimming overlays in SRC-BUF."
  (when (buffer-live-p src-buf)
    (vice--clear-dead-line-overlays src-buf)
    (with-current-buffer src-buf
      (when vice-dim-dead-lines
        (let ((elided-tbl (and vice--source-cost-cache
                               (alist-get 'elided vice--source-cost-cache))))
          (when (hash-table-p elided-tbl)
            (let ((lines nil))
              (maphash (lambda (ln _v)
                         (when (and (integerp ln) (> ln 0))
                           (push ln lines)))
                       elided-tbl)
              (save-excursion
                (goto-char (point-min))
                (let ((prev-line 1))
                  (dolist (ln (sort lines #'<))
                    (when (zerop (forward-line (- ln prev-line)))
                      (setq prev-line ln)
                      (let* ((beg (line-beginning-position))
                             (end (min (point-max) (1+ (line-end-position))))
                             (ov (make-overlay beg end src-buf)))
                        (overlay-put ov 'face 'vice-dead-line-face)
                        (overlay-put ov 'help-echo vice--dead-line-help-echo)
                        (overlay-put ov 'priority 5)
                        (overlay-put ov 'vice-dead-line t)
                        (push ov vice--dead-line-overlays)))))))))))))

(defun vice--make-cursor-sync-overlay (line)
  "Create a cursor-sync highlight overlay at 1-based LINE."
  (save-excursion
    (goto-char (point-min))
    (when (zerop (forward-line (1- line)))
      (let* ((beg (line-beginning-position))
             (end (min (point-max) (1+ (line-end-position))))
             (ov (make-overlay beg end)))
        (overlay-put ov 'face 'vice-cursor-sync)
        (overlay-put ov 'priority 10)
        (overlay-put ov 'vice-cursor-sync t)
        (push ov vice--cursor-sync-overlays)
        ov))))

(defun vice--parse-line-key (raw-key)
  "Parse JSON alist key RAW-KEY into a positive 1-based line number or 0."
  (cond
   ((integerp raw-key) (if (> raw-key 0) raw-key 0))
   ((symbolp raw-key) (string-to-number (symbol-name raw-key)))
   ((stringp raw-key) (string-to-number raw-key))
   (t 0)))

(defun vice--update-line-maps (src-buf asm-buf mappings)
  "Rebuild O(1) bidirectional line lookup tables from MAPPINGS."
  (let ((src-map (make-hash-table :test 'eql))
        (asm-map (make-hash-table :test 'eql))
        (src-to-asm (alist-get 'source_to_asm mappings))
        (asm-to-src (alist-get 'asm_to_source mappings))
        (min-line nil)
        (max-line nil))
    (dolist (entry src-to-asm)
      (let ((sline (vice--parse-line-key (car entry)))
            (alines (cl-remove-if-not #'integerp (cdr entry))))
        (when (and (> sline 0) alines)
          (puthash sline alines src-map)
          (setq min-line (if min-line (min min-line sline) sline))
          (setq max-line (if max-line (max max-line sline) sline))
          (dolist (aline alines)
            (when (> aline 0)
              (let ((existing (gethash aline asm-map)))
                (unless (memq sline existing)
                  (puthash aline (append existing (list sline)) asm-map))))))))
    (dolist (entry asm-to-src)
      (let* ((aline (vice--parse-line-key (car entry)))
             (val (cdr entry))
             (sline (cond
                     ((integerp val) val)
                     ((and (listp val) (consp (car-safe val)))
                      (let ((fid (alist-get 'file_id val))
                            (line-val (alist-get 'line val)))
                        (if (and (or (null fid) (and (integerp fid) (eql fid 0)))
                                 (integerp line-val))
                            line-val
                          0)))
                     (t 0))))
        (when (and (> aline 0) (> sline 0))
          (let ((existing (gethash aline asm-map)))
            (unless (memq sline existing)
              (puthash aline (append existing (list sline)) asm-map))))))
    (when (buffer-live-p src-buf)
      (with-current-buffer src-buf
        (setq vice--src-to-asm-map src-map
              vice--mapped-min-line min-line
              vice--mapped-max-line max-line
              vice--last-sync-line nil)))
    (when (buffer-live-p asm-buf)
      (with-current-buffer asm-buf
        (setq vice--asm-to-src-map asm-map
              vice--last-sync-line nil)))))

(defun vice--cursor-sync-update (&optional force)
  "Update cursor-sync overlays for the current buffer and its linked peer.
When FORCE is non-nil, ignore `vice--last-sync-line'."
  (unless vice--in-cursor-sync
    (let* ((cur-buf (current-buffer))
           (in-asm (derived-mode-p 'vice-asm-mode))
           (peer-buf (if in-asm vice--source-buffer vice--asm-buffer))
           (line-map (if in-asm vice--asm-to-src-map vice--src-to-asm-map))
           (cur-line (line-number-at-pos)))
      (when (and (buffer-live-p peer-buf)
                 (hash-table-p line-map)
                 (or force (not (eql cur-line vice--last-sync-line))))
        (let ((vice--in-cursor-sync t))
          (setq vice--last-sync-line cur-line)
          (vice--clear-cursor-sync-overlays cur-buf)
          (vice--clear-cursor-sync-overlays peer-buf)
          (setf (buffer-local-value 'vice--last-sync-line peer-buf) nil)
          (let ((mapped (gethash cur-line line-map)))
            (when mapped
              (with-current-buffer cur-buf
                (vice--make-cursor-sync-overlay cur-line))
              (with-current-buffer peer-buf
                (dolist (mline mapped)
                  (when (and (integerp mline) (> mline 0))
                    (vice--make-cursor-sync-overlay mline)))))))))))

(defun vice--cursor-sync-post-command ()
  "Post-command hook keeping active cursor-sync overlays in lockstep."
  (let* ((in-asm (derived-mode-p 'vice-asm-mode))
         (peer-buf (if in-asm vice--source-buffer vice--asm-buffer))
         (line-map (if in-asm vice--asm-to-src-map vice--src-to-asm-map)))
    (when (and (buffer-live-p peer-buf) (hash-table-p line-map))
      (vice--cursor-sync-update))))

(defun vice--set-stale (asm-buf stale-p &optional reason)
  "Toggle stale-output dimming overlay and status in ASM-BUF.
When STALE-P is non-nil, dim existing output and note optional REASON."
  (when (buffer-live-p asm-buf)
    (with-current-buffer asm-buf
      (if stale-p
          (progn
            (setq vice--is-stale t
                  vice--stale-error reason
                  mode-name "Vice-Asm (stale)"
                  header-line-format
                  (let* ((raw (or reason "compile error"))
                         (one-line (replace-regexp-in-string "[\r\n]+" " " raw))
                         (escaped (replace-regexp-in-string "%" "%%" one-line t t)))
                    (format "vice: stale output — %s" escaped)))
            (when (> (buffer-size) 0)
              (if (overlayp vice--stale-overlay)
                  (move-overlay vice--stale-overlay (point-min) (point-max) asm-buf)
                (setq vice--stale-overlay (make-overlay (point-min) (point-max) asm-buf))
                (overlay-put vice--stale-overlay 'face 'vice-stale-face)
                (overlay-put vice--stale-overlay 'priority 20)
                (overlay-put vice--stale-overlay 'vice-stale t))))
        (when (overlayp vice--stale-overlay)
          (delete-overlay vice--stale-overlay)
          (setq vice--stale-overlay nil))
        (setq vice--is-stale nil
              vice--stale-error nil
              mode-name "Vice-Asm"
              header-line-format nil))
      (force-mode-line-update))))

(defun vice--cache-opcode-summary (key summary)
  "Store SUMMARY (or `:not-found') under KEY with FIFO eviction."
  (unless (gethash key vice--opcode-cache)
    (while (>= (length vice--opcode-cache-keys) vice--opcode-cache-max)
      (let ((oldest (pop vice--opcode-cache-keys)))
        (remhash oldest vice--opcode-cache)))
    (setq vice--opcode-cache-keys (nconc vice--opcode-cache-keys (list key))))
  (puthash key summary vice--opcode-cache))

(defun vice--format-opcode-summary (mnemonic result)
  "Format a concise 1-line `eldoc' summary for MNEMONIC from RESULT."
  (when (eq (alist-get 'found result) t)
    (let* ((arch (alist-get 'arch result))
           (summary (or (alist-get 'summary result)
                        (cadr (alist-get 'lines result))
                        (car (alist-get 'lines result))
                        ""))
           (clean (replace-regexp-in-string "[\r\n]+" " " (string-trim summary))))
      (when (not (string-empty-p clean))
        (if (and (stringp arch) (not (string-empty-p arch)))
            (format "%s [%s]: %s" mnemonic arch clean)
          (format "%s: %s" mnemonic clean))))))

(defun vice--asm-mnemonic-at-point ()
  "Return candidate instruction mnemonic at point in `vice-asm-mode', or nil."
  (let* ((face (get-text-property (point) 'face))
         (faces (if (listp face) face (list face)))
         (sym (and (not (memq 'font-lock-comment-face faces))
                   (not (memq 'font-lock-string-face faces))
                   (thing-at-point 'symbol t))))
    (when (and sym
               (<= (length sym) 64)
               (string-match-p "\\`[A-Za-z][A-Za-z0-9_.]*\\'" sym)
               (not (looking-at-p "[A-Za-z0-9_.]*:")))
      sym)))

(defun vice--boilerplate-line-p (line-text)
  "Return non-nil when LINE-TEXT is blank, comment-only, or punctuation."
  (let ((trimmed (string-trim (or line-text ""))))
    (or (string-empty-p trimmed)
        (string-match-p "\\`\\(//\\|/\\*\\|\\*/\\|\\*\\|#\\|;\\|--\\)" trimmed)
        (string-match-p "\\`[{}();, \t]+\\'" trimmed))))

(defun vice--format-source-cost-entry (entry)
  "Format a `source_cost' line ENTRY alist into a 1-line `eldoc' string."
  (let ((insns (or (alist-get 'instruction_count entry) 0))
        (bytes (or (alist-get 'byte_count entry) 0))
        (cycles (or (alist-get 'mca_latency entry) 0))
        (inlined (or (alist-get 'inlined_instruction_count entry) 0)))
    (when (> insns 0)
      (let ((unit (if (= insns 1) "insn" "insns"))
            (parts nil))
        (when (> bytes 0) (push (format "%dB" bytes) parts))
        (when (> cycles 0) (push (format "%dc" cycles) parts))
        (when (> inlined 0) (push (format "+%d inl" inlined) parts))
        (if parts
            (format "vice: %d %s [%s]" insns unit (mapconcat #'identity (nreverse parts) " · "))
          (format "vice: %d %s" insns unit))))))

(defun vice--eldoc-source-summary (line)
  "Return a 1-line `vice' cost summary for 1-based source LINE, or nil."
  (let* ((cost-lines (and vice--source-cost-cache (alist-get 'lines vice--source-cost-cache)))
         (cost-elided (and vice--source-cost-cache (alist-get 'elided vice--source-cost-cache)))
         (entry (and (hash-table-p cost-lines) (gethash line cost-lines)))
         (line-text (buffer-substring-no-properties
                     (line-beginning-position) (line-end-position))))
    (cond
     (entry
      (vice--format-source-cost-entry entry))
     ((and (hash-table-p cost-elided) (gethash line cost-elided))
      "vice: no directly attributed code (possibly folded or elided)")
     ((and vice--last-result (hash-table-p vice--src-to-asm-map))
      (let ((mapped (gethash line vice--src-to-asm-map)))
        (if mapped
            (let* ((asm-lines (alist-get 'lines vice--last-result))
                   (count 0))
              (if (and asm-lines (cl-some (lambda (ln) (alist-get 'kind ln)) asm-lines))
                  (let ((by-num (make-hash-table :test 'eql)))
                    (dolist (ln asm-lines)
                      (let ((num (alist-get 'asm_line ln)))
                        (when (integerp num) (puthash num ln by-num))))
                    (dolist (al mapped)
                      (let ((rec (gethash al by-num)))
                        (when (or (null rec) (equal (alist-get 'kind rec) "instruction"))
                          (setq count (1+ count))))))
                (setq count (length mapped)))
              (when (> count 0)
                (format "vice: %d %s" count (if (= count 1) "insn" "insns"))))
          (when (and vice--mapped-min-line vice--mapped-max-line
                     (> line vice--mapped-min-line)
                     (< line vice--mapped-max-line)
                     (not (vice--boilerplate-line-p line-text)))
            "vice: no directly attributed code (possibly folded or elided)"))))
     (t nil))))

(defun vice--eldoc-function (callback &rest _ignored)
  "Provide non-blocking 1-line `eldoc' docs for `vice' buffers.
In `vice-asm-mode', returns cached opcode summaries and optionally triggers
one async `explain_opcode' RPC when CALLBACK is non-nil.  In source buffers,
returns cached instruction/cost or elided-line summaries synchronously."
  (if (derived-mode-p 'vice-asm-mode)
      (let ((mnem (vice--asm-mnemonic-at-point)))
        (when mnem
          (let* ((src-buf vice--source-buffer)
                 (last-res (and (buffer-live-p src-buf)
                                (buffer-local-value 'vice--last-result src-buf)))
                 (comp-info (and last-res (alist-get 'compiler last-res)))
                 (resolved-cid (and comp-info (alist-get 'id comp-info)))
                 (resolved-target (and comp-info (alist-get 'target comp-info)))
                 (cid (or (and (stringp resolved-cid)
                               (not (string-empty-p resolved-cid))
                               resolved-cid)
                          (and (buffer-live-p src-buf)
                               (buffer-local-value 'vice--compiler-id src-buf))
                          "auto"))
                 (target (and (stringp resolved-target)
                              (not (string-empty-p resolved-target))
                              resolved-target))
                 (key (list cid (or target "") (downcase mnem)))
                 (cached (gethash key vice--opcode-cache :miss)))
            (cond
             ((eq cached :not-found) nil)
             ((stringp cached) cached)
             ((and vice--process
                   (process-live-p vice--process)
                   (not (gethash key vice--opcode-inflight)))
              (puthash key t vice--opcode-inflight)
              (let* ((params `((mnemonic . ,mnem)
                               (arch . "auto")
                               (compiler_id . ,cid)
                               ,@(when target `((target . ,target)))))
                     (req-id (vice--rpc-request
                              "explain_opcode"
                              params
                              (lambda (result err)
                                (remhash key vice--opcode-inflight)
                                (unless err
                                  (let ((summary (vice--format-opcode-summary mnem result)))
                                    (vice--cache-opcode-summary key (or summary :not-found))
                                    (when (and callback summary)
                                      (funcall callback summary))))))))
                (and callback req-id t)))
             (t nil)))))
    (when (and vice--asm-buffer (buffer-live-p vice--asm-buffer))
      (vice--eldoc-source-summary (line-number-at-pos)))))

(defun vice--eldoc-function-legacy ()
  "Emacs 27.1 `eldoc-documentation-function' adapter."
  (let ((res (vice--eldoc-function nil)))
    (and (stringp res) res)))

(defun vice--install-eldoc ()
  "Register `vice' documentation hook compatibly on Emacs 27.1+."
  (if (>= emacs-major-version 28)
      (add-hook 'eldoc-documentation-functions #'vice--eldoc-function nil t)
    (unless (and (boundp 'eldoc-documentation-function)
                 (eq eldoc-documentation-function #'vice--eldoc-function-legacy))
      (setq vice--prev-eldoc-function
            (and (boundp 'eldoc-documentation-function) eldoc-documentation-function)))
    (setq-local eldoc-documentation-function #'vice--eldoc-function-legacy)))

(defun vice--remove-eldoc ()
  "Unregister `vice' documentation hook compatibly on Emacs 27.1+."
  (if (>= emacs-major-version 28)
      (remove-hook 'eldoc-documentation-functions #'vice--eldoc-function t)
    (when (and (boundp 'eldoc-documentation-function)
               (eq eldoc-documentation-function #'vice--eldoc-function-legacy))
      (setq-local eldoc-documentation-function vice--prev-eldoc-function))))

(defun vice--store-source-cost (src-buf report)
  "Index `source_cost' RPC REPORT into SRC-BUF's local cache."
  (when (and (buffer-live-p src-buf) (eq (alist-get 'ok report) t))
    (let ((lines-tbl (make-hash-table :test 'eql))
          (elided-tbl (make-hash-table :test 'eql)))
      (dolist (entry (alist-get 'lines report))
        (let ((ln (alist-get 'line entry))
              (fid (or (alist-get 'file_id entry) 0)))
          (when (and (integerp ln) (> ln 0) (= fid 0))
            (puthash ln entry lines-tbl))))
      (dolist (ln (alist-get 'elided_lines report))
        (when (and (integerp ln) (> ln 0))
          (puthash ln t elided-tbl)))
      (with-current-buffer src-buf
        (setq vice--source-cost-cache
              `((lines . ,lines-tbl) (elided . ,elided-tbl)))))))

(defun vice--fetch-source-cost (src-buf asm-buf seq)
  "Asynchronously request `source_cost' for SRC-BUF guarded by SEQ."
  (when (and (buffer-live-p src-buf) vice--process (process-live-p vice--process))
    (let* ((pane-id (format "emacs-%s" (buffer-name src-buf)))
           (text (with-current-buffer src-buf
                   (buffer-substring-no-properties (point-min) (point-max))))
           (lang (with-current-buffer src-buf
                   (symbol-name major-mode)))
           (utf8-bytes (condition-case nil
                           (encode-coding-string text 'utf-8 t)
                         (error nil)))
           (params `((pane_id . ,pane-id)
                     (file_id . 0)
                     ,@(when (and utf8-bytes
                                  (<= (string-bytes utf8-bytes) vice--max-elided-source-bytes))
                         `((source_text . ,text)
                           (language . ,lang))))))
      (vice--rpc-request
       "source_cost"
       params
       (lambda (report err)
         (when (and (not err)
                    (buffer-live-p src-buf)
                    (buffer-live-p asm-buf)
                    (= seq (buffer-local-value 'vice--compile-seq src-buf))
                    (eq asm-buf (buffer-local-value 'vice--asm-buffer src-buf)))
           (vice--store-source-cost src-buf report)
           (vice--apply-dead-line-overlays src-buf)))))))

(defun vice--fetch-pane-symbols (src-buf asm-buf seq)
  "Asynchronously request `pane_symbols' for SRC-BUF/ASM-BUF guarded by SEQ."
  (when (and (buffer-live-p src-buf)
             (buffer-live-p asm-buf)
             vice--process
             (process-live-p vice--process))
    (let ((pane-id (format "emacs-%s" (buffer-name src-buf))))
      (vice--rpc-request
       "pane_symbols"
       `((pane_id . ,pane-id))
       (lambda (symbols err)
         (when (and (not err)
                    (buffer-live-p src-buf)
                    (buffer-live-p asm-buf)
                    (= seq (buffer-local-value 'vice--compile-seq src-buf))
                    (eq asm-buf (buffer-local-value 'vice--asm-buffer src-buf))
                    (eq (alist-get 'ok symbols) t))
           (with-current-buffer src-buf
             (setq vice--pane-symbols symbols))
           (with-current-buffer asm-buf
             (setq vice--pane-symbols symbols))))))))

(defun vice--symbol-key-string (key)
  "Return string name for JSON alist label KEY."
  (cond
   ((stringp key) key)
   ((symbolp key) (symbol-name key))
   (t (format "%s" key))))

(defun vice--lookup-label-in-symbols (symbols label line)
  "Resolve LABEL in SYMBOLS preferring enclosing function at 1-based LINE."
  (when (and (listp symbols) (stringp label) (not (string-empty-p label)))
    (let ((candidates (if (or (string-prefix-p "^" label) (string-prefix-p "%" label))
                          (list label (substring label 1))
                        (list label)))
          (found nil))
      (dolist (fn (alist-get 'functions symbols))
        (let ((start (alist-get 'asm_start fn))
              (end (alist-get 'asm_end fn))
              (lbls (alist-get 'labels fn)))
          (when (and (not found)
                     (integerp start) (integerp end)
                     (>= line start) (<= line end)
                     (listp lbls))
            (dolist (entry lbls)
              (when (and (not found)
                         (member (vice--symbol-key-string (car entry)) candidates))
                (setq found (cdr entry)))))))
      (unless found
        (let ((top (alist-get 'labels symbols)))
          (when (listp top)
            (dolist (entry top)
              (when (and (not found)
                         (member (vice--symbol-key-string (car entry)) candidates))
                (setq found (cdr entry)))))))
      found)))

(defun vice--collect-symbol-names (symbols)
  "Return deduplicated list of all label names present in SYMBOLS."
  (let ((names nil))
    (when (listp symbols)
      (dolist (fn (alist-get 'functions symbols))
        (dolist (entry (alist-get 'labels fn))
          (push (vice--symbol-key-string (car entry)) names)))
      (dolist (entry (alist-get 'labels symbols))
        (push (vice--symbol-key-string (car entry)) names)))
    (delete-dups (nreverse names))))

(defun vice--xref-make-line-item (buf line summary)
  "Build an `xref' item targeting 1-based LINE inside BUF with SUMMARY."
  (let ((pos (with-current-buffer buf
               (save-excursion
                 (goto-char (point-min))
                 (forward-line (max 0 (1- line)))
                 (point)))))
    (xref-make summary (xref-make-buffer-location buf pos))))

(defun vice--xref-backend ()
  "Return `vice' xref backend when `vice--pane-symbols' is available."
  (when (and (derived-mode-p 'vice-asm-mode) vice--pane-symbols)
    'vice))

(cl-defmethod xref-backend-identifier-at-point ((_backend (eql vice)))
  "Return label token at point in `vice-asm-mode'."
  (let ((bounds (save-excursion
                  (skip-chars-backward "A-Za-z0-9_.$@^%-")
                  (let ((beg (point)))
                    (skip-chars-forward "A-Za-z0-9_.$@^%-")
                    (when (> (point) beg)
                      (cons beg (point)))))))
    (when bounds
      (buffer-substring-no-properties (car bounds) (cdr bounds)))))

(cl-defmethod xref-backend-identifier-completion-table ((_backend (eql vice)))
  "Return completion list of labels from cached `vice--pane-symbols'."
  (vice--collect-symbol-names vice--pane-symbols))

(cl-defmethod xref-backend-definitions ((_backend (eql vice)) identifier)
  "Return label definition xref location for IDENTIFIER from cache."
  (let* ((info (vice--lookup-label-in-symbols
                vice--pane-symbols identifier (line-number-at-pos)))
         (def-line (and info (alist-get 'def_line info))))
    (when (and (integerp def-line) (> def-line 0))
      (list (vice--xref-make-line-item
             (current-buffer) def-line (format "%s: (def)" identifier))))))

(cl-defmethod xref-backend-references ((_backend (eql vice)) identifier)
  "Return label definition and reference xrefs for IDENTIFIER from cache."
  (let* ((info (vice--lookup-label-in-symbols
                vice--pane-symbols identifier (line-number-at-pos)))
         (def-line (and info (alist-get 'def_line info)))
         (ref-lines (and info (alist-get 'ref_lines info)))
         (items nil)
         (seen (make-hash-table :test 'eql)))
    (when (and (integerp def-line) (> def-line 0))
      (puthash def-line t seen)
      (push (vice--xref-make-line-item
             (current-buffer) def-line (format "%s: (def)" identifier))
            items))
    (dolist (rl ref-lines)
      (when (and (integerp rl) (> rl 0) (not (gethash rl seen)))
        (puthash rl t seen)
        (push (vice--xref-make-line-item
               (current-buffer) rl (format "%s (ref)" identifier))
              items)))
    (nreverse items)))

(defun vice--make-line-overlay (line face-or-color)
  "Create a full-line background overlay at 1-based LINE with FACE-OR-COLOR.
FACE-OR-COLOR may be a face symbol (recommended for automatic light/dark
theme switching) or a hex color string."
  (save-excursion
    (goto-char (point-min))
    (when (zerop (forward-line (1- line)))
      (let* ((beg (line-beginning-position))
             (end (min (point-max) (1+ (line-end-position))))
             (ov (make-overlay beg end)))
        (overlay-put ov 'face (if (stringp face-or-color)
                                  `(:background ,face-or-color :extend t)
                                face-or-color))
        (overlay-put ov 'vice-sync t)
        (push ov vice--sync-overlays)
        ov))))

(defun vice--apply-sync-overlays (src-buf asm-buf source-to-asm)
  "Apply bidirectional 16-color sync overlays to SRC-BUF and ASM-BUF.
SOURCE-TO-ASM is an alist mapping string/integer 1-based source line keys
to lists of 1-based assembly line numbers."
  (vice--clear-overlays src-buf)
  (vice--clear-overlays asm-buf)
  (dolist (entry source-to-asm)
    (let* ((raw-key (car entry))
           (src-line (cond
                      ((integerp raw-key) raw-key)
                      ((symbolp raw-key) (string-to-number (symbol-name raw-key)))
                      ((stringp raw-key) (string-to-number raw-key))
                      (t 0)))
           (asm-lines (cdr entry))
           (face (when (> src-line 0) (vice--line-face src-line))))
      (when (and face asm-lines)
        (when (buffer-live-p src-buf)
          (with-current-buffer src-buf
            (vice--make-line-overlay src-line face)))
        (when (buffer-live-p asm-buf)
          (with-current-buffer asm-buf
            (dolist (aline asm-lines)
              (when (integerp aline)
                (vice--make-line-overlay aline face)))))))))

(defun vice--parse-ndjson-chunk (chunk)
  "Append CHUNK to `vice--rx-buffer' and return complete parsed JSON messages.
Resets `vice--rx-buffer' if an incomplete line exceeds `vice--max-rx-bytes'."
  (setq vice--rx-buffer (concat vice--rx-buffer chunk))
  (let ((messages nil)
        (nl-pos nil))
    (while (setq nl-pos (string-match "\n" vice--rx-buffer))
      (let ((line (string-trim (substring vice--rx-buffer 0 nl-pos))))
        (setq vice--rx-buffer (substring vice--rx-buffer (1+ nl-pos)))
        (when (and (not (string-empty-p line))
                   (<= (string-bytes line) vice--max-rx-bytes))
          (condition-case nil
              (push (json-parse-string line
                                       :object-type 'alist
                                       :array-type 'list
                                       :null-object nil
                                       :false-object :false)
                    messages)
            (json-error nil)))))
    (when (> (string-bytes vice--rx-buffer) vice--max-rx-bytes)
      (setq vice--rx-buffer ""))
    (nreverse messages)))

(defun vice--compiler-choices ()
  "Return deduplicated compiler IDs and aliases for `completing-read'."
  (delete-dups (append (copy-sequence vice--builtin-compilers)
                       (copy-sequence vice--cached-compilers))))

(defun vice--compute-backoff-seconds (consecutive-crashes)
  "Compute exponential crash backoff delay in seconds for CONSECUTIVE-CRASHES.
Returns 0.0 until `vice--crash-backoff-threshold' is reached."
  (if (< consecutive-crashes vice--crash-backoff-threshold)
      0.0
    (min vice--crash-backoff-max-seconds
         (* vice--crash-backoff-base-seconds
            (expt 2.0 (- consecutive-crashes vice--crash-backoff-threshold))))))

(defun vice--record-process-exit (event uptime-seconds)
  "Update crash backoff state after exit with EVENT and UPTIME-SECONDS."
  (let ((normal-exit (string-prefix-p "finished" (string-trim event))))
    (if (and (not normal-exit) (<= uptime-seconds vice--crash-stable-uptime-seconds))
        (progn
          (setq vice--consecutive-crashes (1+ vice--consecutive-crashes))
          (let ((delay (vice--compute-backoff-seconds vice--consecutive-crashes)))
            (when (> delay 0.0)
              (setq vice--backoff-until (+ (float-time) delay)))))
      (setq vice--consecutive-crashes 0
            vice--backoff-until 0.0))))

(defun vice--dispatch-message (msg)
  "Dispatch a single parsed JSON-RPC 2.0 object MSG."
  (when (and (listp msg) (consp (car-safe msg)))
    (let* ((id (alist-get 'id msg))
           (cb (and (integerp id) (gethash id vice--pending)))
           (should-refresh nil))
      (when (integerp id)
        (setq vice--consecutive-crashes 0
              vice--backoff-until 0.0)
        (when (and (not vice--compilers-refreshed)
                   vice--process
                   (process-live-p vice--process))
          (setq vice--compilers-refreshed t
                should-refresh t)))
      (when cb
        (remhash id vice--pending)
        (funcall cb (alist-get 'result msg) (alist-get 'error msg)))
      (when (and should-refresh vice--process (process-live-p vice--process))
        (vice-refresh-compilers)))))

(defun vice--process-filter (_proc chunk)
  "Process filter reading NDJSON lines from `vice serve'."
  (dolist (msg (vice--parse-ndjson-chunk chunk))
    (vice--dispatch-message msg)))

(defun vice--fail-all-pending (reason)
  "Invoke every pending RPC callback with an error alist describing REASON."
  (let ((err `((code . -32000) (message . ,reason)))
        (cbs nil))
    (maphash (lambda (_id cb) (push cb cbs)) vice--pending)
    (clrhash vice--pending)
    (dolist (cb cbs)
      (funcall cb nil err))))

(defun vice--process-sentinel (proc event)
  "Handle termination of `vice serve' process PROC on EVENT."
  (when (and (eq proc vice--process) (not (process-live-p proc)))
    (let ((uptime (- (float-time) vice--process-start-time)))
      (setq vice--process nil)
      (setq vice--compilers-refreshed nil)
      (setq vice--rx-buffer "")
      (vice--record-process-exit event uptime)
      (vice--fail-all-pending (format "vice serve exited: %s" (string-trim event))))))

(defun vice--windows-store-stub-p (path)
  "Return non-nil when PATH points to a Windows Store Python alias stub."
  (and (stringp path)
       (let ((case-fold-search t))
         (or (string-match-p "[\\\\/]Microsoft[\\\\/]WindowsApps[\\\\/]" path)
             (let ((real (ignore-errors (file-truename path))))
               (and (stringp real)
                    (string-match-p "[\\\\/]Microsoft[\\\\/]WindowsApps[\\\\/]" real)))))))

(defun vice--python-candidates ()
  "Return ordered Python command prefixes to probe on the current OS."
  (if (eq system-type 'windows-nt)
      '(("py" "-3") ("python") ("python3"))
    '(("python3") ("python"))))

(defun vice--probe-python-candidate (cmd-prefix)
  "Probe Python CMD-PREFIX for version >= 3.11 and `vice_core' availability.
Returns a plist with `:cmd', `:version', and `:has-vice-core', or nil."
  (let ((resolved (executable-find (car cmd-prefix))))
    (when (and resolved (not (vice--windows-store-stub-p resolved)))
      (let* ((probe-code
              (concat
               "import sys, importlib.util; "
               "print('%d.%d|%d' % (sys.version_info[0], sys.version_info[1], "
               "1 if importlib.util.find_spec('vice_core') else 0))"))
             (args (append (cdr cmd-prefix) (list "-P" "-c" probe-code)))
             (default-directory (or (file-name-directory resolved) invocation-directory))
             (process-environment (cons "PYTHONSAFEPATH=1" process-environment)))
        (with-temp-buffer
          (let ((status (condition-case nil
                            (apply #'call-process resolved nil '(t nil) nil args)
                          (error nil))))
            (when (eql status 0)
              (let ((lines (nreverse (split-string (buffer-string) "\r?\n" t "[ \t]+"))))
                (cl-loop for line in lines
                         when (string-match "\\`\\([0-9]+\\)\\.\\([0-9]+\\)|\\([01]\\)\\'" line)
                         return (let ((major (string-to-number (match-string 1 line)))
                                      (minor (string-to-number (match-string 2 line)))
                                      (has-core (string= (match-string 3 line) "1")))
                                  (when (or (> major 3) (and (= major 3) (>= minor 11)))
                                    (list :cmd (append (list resolved)
                                                       (cdr cmd-prefix)
                                                       '("-P" "-m" "vice_core" "serve"))
                                          :version (format "%d.%d" major minor)
                                          :has-vice-core has-core))))))))))))

(defun vice--resolve-command ()
  "Resolve the command used to launch `vice serve'.
Uses `vice-command' when customized; otherwise tries `vice' on `PATH'
and falls back to Python 3.11+ running `-P -m vice_core serve'."
  (if (and vice-command (not (equal vice-command '("vice" "serve"))))
      (list :cmd vice-command :python-fallback nil)
    (let ((vice-exe (executable-find "vice")))
      (if (and vice-exe (not (vice--windows-store-stub-p vice-exe)))
          (list :cmd (list vice-exe "serve") :python-fallback nil)
        (let ((found nil)
              (python-without-core nil))
          (dolist (candidate (vice--python-candidates))
            (unless found
              (let ((info (vice--probe-python-candidate candidate)))
                (when info
                  (if (plist-get info :has-vice-core)
                      (setq found info)
                    (unless python-without-core
                      (setq python-without-core info)))))))
          (cond
           (found
            (list :cmd (plist-get found :cmd) :python-fallback t))
           (python-without-core
            (error
             "vice engine not found: Python %s detected without `vice_core'; run `pip install vice-core' or customize `vice-command'"
             (plist-get python-without-core :version)))
           (t
            (error
             "vice engine not found: install `vice-core' with Python 3.11+ or customize `vice-command'"))))))))

(defun vice--ensure-process ()
  "Return live `vice serve' process, starting one if necessary."
  (unless (and vice--process (process-live-p vice--process))
    (let* ((now (float-time))
           (raw-remaining (- vice--backoff-until now))
           (remaining (min vice--crash-backoff-max-seconds (max 0.0 raw-remaining))))
      (when (> raw-remaining vice--crash-backoff-max-seconds)
        (setq vice--backoff-until (+ now vice--crash-backoff-max-seconds)))
      (when (> remaining 0.0)
        (error "vice serve crashed repeatedly; backing off for %.1fs" remaining)))
    (setq vice--rx-buffer "")
    (setq vice--process-start-time (float-time))
    (condition-case err
        (let* ((resolved (vice--resolve-command))
               (cmd (plist-get resolved :cmd))
               (default-directory
                (or (and (stringp (car-safe cmd))
                         (file-name-directory (car cmd)))
                    invocation-directory
                    temporary-file-directory))
               (process-environment (if (plist-get resolved :python-fallback)
                                        (cons "PYTHONSAFEPATH=1" process-environment)
                                      process-environment)))
          (setq vice--process
                (make-process
                 :name "vice-serve"
                 :command cmd
                 :connection-type 'pipe
                 :coding 'utf-8-unix
                 :noquery t
                 :filter #'vice--process-filter
                 :sentinel #'vice--process-sentinel)))
      (error
       (setq vice--process nil)
       (vice--record-process-exit "spawn failed" 0.0)
       (signal (car err) (cdr err)))))
  vice--process)

(defun vice--rpc-request (method params callback)
  "Send async JSON-RPC 2.0 request METHOD with PARAMS and invoke CALLBACK."
  (let ((proc nil))
    (condition-case err
        (setq proc (vice--ensure-process))
      (error
       (funcall callback nil `((code . -32000) (message . ,(error-message-string err))))
       (setq proc nil)))
    (when proc
      (let* ((id vice--next-id)
             (payload `((jsonrpc . "2.0")
                        (id . ,id)
                        (method . ,method)
                        (params . ,params))))
        (setq vice--next-id (1+ vice--next-id))
        (puthash id callback vice--pending)
        (condition-case err
            (progn
              (process-send-string proc (concat (json-serialize payload) "\n"))
              id)
          (error
           (remhash id vice--pending)
           (funcall callback nil `((code . -32000) (message . ,(error-message-string err))))
           nil))))))

;;;###autoload
(defun vice-refresh-compilers (&optional callback)
  "Query `vice serve' for available compilers and cache their IDs.
When CALLBACK is non-nil, call it with the updated choice list."
  (interactive)
  (let ((interactive-p (called-interactively-p 'any)))
    (vice--rpc-request
     "list_compilers"
     nil
     (lambda (result err)
       (if err
           (when interactive-p
             (message "vice list_compilers error: %s" (or (alist-get 'message err) err)))
         (let ((entries (alist-get 'compilers result))
               (ids nil))
           (clrhash vice--cached-compiler-entries)
           (dolist (entry entries)
             (let ((cid (alist-get 'id entry)))
               (when (and (stringp cid) (not (string-empty-p cid)))
                 (puthash cid entry vice--cached-compiler-entries)
                 (push cid ids))))
           (setq vice--cached-compilers (nreverse ids))
           (when (functionp callback)
             (funcall callback (vice--compiler-choices)))))))))

(defun vice--build-compile-params (src-buf)
  "Build `compile' RPC params alist from source buffer SRC-BUF."
  (with-current-buffer src-buf
    (let* ((src-path (or (buffer-file-name src-buf) (buffer-name src-buf)))
           (cid (or vice--compiler-id vice-default-compiler))
           (pane-id (format "emacs-%s" (buffer-name src-buf)))
           (text (buffer-substring-no-properties (point-min) (point-max)))
           (args (vconcat (or vice--extra-args nil))))
      `((source_text . ,text)
        (source_path . ,src-path)
        (compiler_id . ,cid)
        (pane_id . ,pane-id)
        (extra_args . ,args)
        (syntax . ,vice-syntax)
        (demangle . ,(if vice-demangle t :false))
        ,@(when (and (stringp vice--compile-db-path)
                     (not (string-empty-p vice--compile-db-path)))
            `((compile_db_path . ,vice--compile-db-path)))))))

(defun vice--render-result (src-buf asm-buf result)
  "Render `compile' RPC RESULT into read-only ASM-BUF and paint sync overlays.
When RESULT reports failure (`ok' is `:false') with no lines after prior
output was rendered, retain previous output and dim it as stale."
  (when (buffer-live-p asm-buf)
    (let* ((lines (alist-get 'lines result))
           (mappings (alist-get 'mappings result))
           (src-to-asm (alist-get 'source_to_asm mappings))
           (diags (alist-get 'diagnostics result))
           (has-prev (buffer-local-value 'vice--has-rendered-output asm-buf))
           (explicit-fail (eq (alist-get 'ok result) :false)))
      (if (and explicit-fail (null lines) has-prev)
          (let ((reason (or (and diags (alist-get 'message (car diags)))
                            "compile error")))
            (vice--set-stale asm-buf t reason))
        (let ((text (if lines
                        (mapconcat (lambda (ln) (or (alist-get 'text ln) "")) lines "\n")
                      (if diags
                          (mapconcat (lambda (d)
                                       (format "; %s" (or (alist-get 'message d) "error")))
                                     diags "\n")
                        "; (no output)"))))
          (with-current-buffer asm-buf
            (let ((inhibit-read-only t)
                  (pos (point)))
              (erase-buffer)
              (insert text "\n")
              (goto-char (min pos (point-max))))
            (setq vice--has-rendered-output (not (null lines))))
          (vice--set-stale asm-buf nil)
          (when (buffer-live-p src-buf)
            (with-current-buffer src-buf
              (setq vice--last-result (if lines result nil)
                    vice--source-cost-cache nil)
              (unless lines
                (setq vice--pane-symbols nil)
                (vice--clear-dead-line-overlays src-buf))))
          (unless lines
            (when (buffer-live-p asm-buf)
              (with-current-buffer asm-buf
                (setq vice--pane-symbols nil))))
          (vice--update-line-maps src-buf asm-buf mappings)
          (vice--apply-sync-overlays src-buf asm-buf src-to-asm)
          (when (buffer-live-p src-buf)
            (with-current-buffer src-buf
              (vice--cursor-sync-update t))))))))

(defun vice--format-explain-result (mnemonic result)
  "Format `explain_opcode' RPC RESULT for MNEMONIC, handling JSON `:false'."
  (if (eq (alist-get 'found result) t)
      (mapconcat #'identity (alist-get 'lines result) " | ")
    (format "No opcode help found for '%s'" mnemonic)))

(defun vice--schedule-compile (&rest _ignored)
  "Schedule an idle-debounced recompilation for the current source buffer."
  (when (and vice--asm-buffer (buffer-live-p vice--asm-buffer))
    (when (timerp vice--debounce-timer)
      (cancel-timer vice--debounce-timer))
    (let ((buf (current-buffer)))
      (setq vice--debounce-timer
            (run-with-idle-timer
             vice-debounce-seconds
             nil
             (lambda ()
               (when (buffer-live-p buf)
                 (with-current-buffer buf
                   (setq vice--debounce-timer nil)
                   (when (and vice--asm-buffer (buffer-live-p vice--asm-buffer))
                     (vice-compile))))))))))

(defun vice--on-kill-buffer ()
  "Clean up vice timers, overlays, and linked pane when a buffer is killed."
  (unless vice--closing
    (vice-close t)))

;;;###autoload
(defun vice-compile ()
  "Compile the current source buffer via `vice serve' and refresh the mirror pane."
  (interactive)
  (let ((src-buf (current-buffer)))
    (unless (and vice--asm-buffer (buffer-live-p vice--asm-buffer))
      (user-error "No active vice pane for this buffer; run M-x vice-open first"))
    (setq vice--compile-seq (1+ vice--compile-seq))
    (let ((asm-buf vice--asm-buffer)
          (seq vice--compile-seq)
          (params (vice--build-compile-params src-buf)))
      (vice--rpc-request
       "compile"
       params
       (lambda (result err)
         (when (and (buffer-live-p src-buf)
                    (buffer-live-p asm-buf)
                    (= seq (buffer-local-value 'vice--compile-seq src-buf))
                    (eq asm-buf (buffer-local-value 'vice--asm-buffer src-buf)))
           (if err
               (let ((msg (or (alist-get 'message err) (format "%s" err))))
                 (when (buffer-local-value 'vice--has-rendered-output asm-buf)
                   (vice--set-stale asm-buf t msg))
                 (message "vice error: %s" msg))
             (vice--render-result src-buf asm-buf result)
             (when (and (alist-get 'lines result)
                        (not (eq (alist-get 'ok result) :false)))
               (vice--fetch-source-cost src-buf asm-buf seq)
               (vice--fetch-pane-symbols src-buf asm-buf seq)))))))))

(defun vice--compiler-annotation (compiler-id)
  "Return completion annotation describing COMPILER-ID availability and target."
  (let ((entry (gethash compiler-id vice--cached-compiler-entries)))
    (if (not entry)
        ""
      (let ((avail (alist-get 'available entry))
            (target (alist-get 'target entry)))
        (cond
         ((eq avail t)
          (if (and (stringp target) (not (string-empty-p target)))
              (format "  [available · %s]" target)
            "  [available]"))
         ((eq avail :false)
          "  [not installed]")
         (t ""))))))

(defun vice--compiler-completion-table (candidates)
  "Return a completion table over CANDIDATES with compiler annotations."
  (lambda (str pred action)
    (if (eq action 'metadata)
        '(metadata (annotation-function . vice--compiler-annotation))
      (complete-with-action action candidates str pred))))

(defun vice--split-flags (flags)
  "Split compiler FLAGS string into argv tokens without mangling backslashes."
  (let ((tokens nil)
        (buf nil)
        (in-quote nil)
        (in-token nil)
        (len (length (or flags "")))
        (i 0))
    (while (< i len)
      (let ((ch (aref flags i)))
        (cond
         ((eq in-quote ?')
          (if (eq ch ?')
              (setq in-quote nil)
            (push ch buf))
          (setq i (1+ i)))
         ((eq in-quote ?\")
          (cond
           ((eq ch ?\")
            (setq in-quote nil)
            (setq i (1+ i)))
           ((and (eq ch ?\\)
                 (< (1+ i) len)
                 (memq (aref flags (1+ i)) '(?\" ?\\)))
            (push (aref flags (1+ i)) buf)
            (setq i (+ i 2)))
           (t
            (push ch buf)
            (setq i (1+ i)))))
         ((memq ch '(?\s ?\t ?\n ?\r))
          (when in-token
            (push (apply #'string (nreverse buf)) tokens)
            (setq buf nil
                  in-token nil))
          (setq i (1+ i)))
         ((memq ch '(?' ?\"))
          (setq in-quote ch
                in-token t
                i (1+ i)))
         (t
          (push ch buf)
          (setq in-token t
                i (1+ i))))))
    (when in-token
      (push (apply #'string (nreverse buf)) tokens))
    (nreverse tokens)))

(defun vice--join-flags (args)
  "Format compiler ARGS list as an editable flag string for `vice-set-flags'."
  (mapconcat
   (lambda (arg)
     (if (or (string-empty-p arg) (string-match-p "[ \t\n\r'\"]" arg))
         (let* ((esc (replace-regexp-in-string "\\(\\\\*\\)\"" "\\1\\1\\\\\"" arg t))
                (esc (replace-regexp-in-string "\\\\+\\'" "\\&\\&" esc t)))
           (format "\"%s\"" esc))
       arg))
   args
   " "))

;;;###autoload
(defun vice-open (&optional compiler-id)
  "Open a side-by-side `vice' compiler output pane for the current buffer.
Without a prefix argument, open immediately using `vice-default-compiler'.
With a prefix argument (`C-u M-x vice-open'), prompt for COMPILER-ID with
availability and target annotations."
  (interactive
   (list (if current-prefix-arg
             (completing-read
              (format "Compiler (%s): " vice-default-compiler)
              (vice--compiler-completion-table (vice--compiler-choices))
              nil nil nil nil vice-default-compiler)
           vice-default-compiler)))
  (let* ((src-buf (current-buffer))
         (cid (if (and compiler-id (not (string-empty-p compiler-id)))
                  compiler-id
                vice-default-compiler))
         (asm-name (format "*vice: %s*" (buffer-name src-buf)))
         (asm-buf (get-buffer-create asm-name)))
    (with-current-buffer asm-buf
      (vice--set-stale asm-buf nil)
      (vice--clear-cursor-sync-overlays asm-buf)
      (vice--clear-overlays asm-buf)
      (vice-asm-mode)
      (setq vice--source-buffer src-buf)
      (add-hook 'kill-buffer-hook #'vice--on-kill-buffer nil t))
    (setq vice--compiler-id cid)
    (setq vice--asm-buffer asm-buf)
    (vice-mode 1)
    (display-buffer-in-side-window asm-buf '((side . right) (slot . 0) (window-width . 0.5)))
    (vice-compile)))

;;;###autoload
(defun vice-set-flags (flags)
  "Set compiler FLAGS string for the current buffer and recompile."
  (interactive
   (list (read-string "Compiler flags: "
                      (vice--join-flags vice--extra-args)
                      'vice-flags-history)))
  (setq vice-flags-history
        (cl-remove-if
         (lambda (entry)
           (or (not (stringp entry))
               (> (length entry) vice--flags-history-entry-max)))
         vice-flags-history))
  (when (> (length vice-flags-history) vice--flags-history-max)
    (setq vice-flags-history (cl-subseq vice-flags-history 0 vice--flags-history-max)))
  (setq vice--extra-args (vice--split-flags flags))
  (when (and vice--asm-buffer (buffer-live-p vice--asm-buffer))
    (vice-compile)))

(defun vice--format-build-db-annotation (entry)
  "Format completion annotation string for a `list_compile_dbs' ENTRY alist."
  (when entry
    (let* ((trusted (eq (alist-get 'trusted entry) t))
           (trust-tag (if trusted "[trusted]" "[untrusted]"))
           (hint (alist-get 'build_type_hint entry))
           (has-entry (alist-get 'has_entry_for_file entry))
           (err (alist-get 'error entry))
           (parts (list trust-tag)))
      (when (and (stringp hint) (not (string-empty-p hint)))
        (push hint parts))
      (cond
       ((eq has-entry t) (push "has entry" parts))
       ((eq has-entry :false) (push "no entry" parts)))
      (when (and (stringp err) (not (string-empty-p err)))
        (push (format "error: %s" err) parts))
      (concat "  " (mapconcat #'identity (nreverse parts) " · ")))))

(defun vice--build-db-still-valid-p (src-buf asm-buf seq)
  "Return non-nil when SRC-BUF, ASM-BUF, and build-DB SEQ remain current."
  (and (buffer-live-p src-buf)
       (= seq (buffer-local-value 'vice--build-db-seq src-buf))
       (eq asm-buf (buffer-local-value 'vice--asm-buffer src-buf))))

(defun vice--present-build-db-picker (src-buf asm-buf seq dbs)
  "Prompt user outside the process filter to choose a build DB or Auto."
  (when (vice--build-db-still-valid-p src-buf asm-buf seq)
    (condition-case nil
        (let* ((auto-label "Auto (default)")
               (by-label (make-hash-table :test 'equal))
               (choices (list auto-label)))
          (dolist (db dbs)
            (when (and (listp db) (consp (car-safe db)))
              (let ((rel (or (alist-get 'rel_path db) (alist-get 'path db))))
                (when (and (stringp rel) (not (string-empty-p rel)))
                  (let ((label rel)
                        (n 2))
                    (while (gethash label by-label)
                      (setq label (format "%s (%d)" rel n))
                      (setq n (1+ n)))
                    (puthash label db by-label)
                    (push label choices))))))
          (setq choices (nreverse choices))
          (if (<= (length choices) 1)
              (message "vice: No compile_commands.json found in workspace")
            (let* ((table (lambda (str pred action)
                            (if (eq action 'metadata)
                                `(metadata
                                  (annotation-function
                                   . ,(lambda (cand)
                                        (if (string= cand auto-label)
                                            "  [clear override]"
                                          (or (vice--format-build-db-annotation
                                               (gethash cand by-label))
                                              "")))))
                              (complete-with-action action choices str pred))))
                   (picked (completing-read "Build DB: " table nil t nil nil auto-label)))
              (when (vice--build-db-still-valid-p src-buf asm-buf seq)
                (cond
                 ((string= picked auto-label)
                  (with-current-buffer src-buf
                    (setq vice--compile-db-path nil)
                    (when (and vice--asm-buffer (buffer-live-p vice--asm-buffer))
                      (vice-compile)))
                  (message "vice: Build DB reset to Auto (default)."))
                 (t
                  (let* ((entry (gethash picked by-label))
                         (exact-path (and entry (alist-get 'path entry)))
                         (is-trusted (and entry (eq (alist-get 'trusted entry) t)))
                         (err-str (and entry (alist-get 'error entry)))
                         (has-err (and (stringp err-str) (not (string-empty-p err-str)))))
                    (when (and (stringp exact-path) (not (string-empty-p exact-path)))
                      (cond
                       ((and (not is-trusted) has-err)
                        (message "vice: Cannot trust build DB '%s' (error: %s)"
                                 picked err-str))
                       (is-trusted
                        (with-current-buffer src-buf
                          (setq vice--compile-db-path exact-path)
                          (when (and vice--asm-buffer (buffer-live-p vice--asm-buffer))
                            (vice-compile)))
                        (message "vice: Using build DB %s" picked))
                       ((yes-or-no-p
                         (format "Trust and use untrusted build DB '%s'? " exact-path))
                        (when (vice--build-db-still-valid-p src-buf asm-buf seq)
                          (vice--rpc-request
                           "trust"
                           `((path . ,exact-path))
                           (lambda (_tres terr)
                             (cond
                              (terr
                               (message "vice trust error: %s"
                                        (or (alist-get 'message terr) terr)))
                              ((vice--build-db-still-valid-p src-buf asm-buf seq)
                               (with-current-buffer src-buf
                                 (setq vice--compile-db-path exact-path)
                                 (when (and vice--asm-buffer (buffer-live-p vice--asm-buffer))
                                   (vice-compile)))
                               (message "vice: Trusted and using %s" picked))))))))))))))))
      (quit (message "vice: Build DB selection cancelled.")))))

;;;###autoload
(defun vice-select-build-db ()
  "Select a `compile_commands.json' database for the active buffer.
Always includes \"Auto (default)\" and requires explicit confirmation before
trusting an untrusted compilation database."
  (interactive)
  (let* ((src-buf (if (derived-mode-p 'vice-asm-mode)
                      vice--source-buffer
                    (current-buffer)))
         (src-path (and (buffer-live-p src-buf) (buffer-file-name src-buf))))
    (unless src-path
      (user-error "Save the source file before selecting a compile_commands.json database"))
    (let* ((asm-buf (buffer-local-value 'vice--asm-buffer src-buf))
           (seq (with-current-buffer src-buf
                  (setq vice--build-db-seq (1+ vice--build-db-seq))))
           (ws-root (or (locate-dominating-file src-path ".git")
                        (file-name-directory src-path)))
           (params `((source_path . ,src-path)
                     ,@(when (and ws-root (stringp ws-root))
                         `((workspace_root . ,(expand-file-name ws-root)))))))
      (vice--rpc-request
       "list_compile_dbs"
       params
       (lambda (result err)
         (cond
          (err
           (message "vice list_compile_dbs error: %s" (or (alist-get 'message err) err)))
          ((not (vice--build-db-still-valid-p src-buf asm-buf seq)) nil)
          (t
           (let ((dbs (alist-get 'databases result)))
             (cond
              ((or (not (listp dbs)) (null dbs))
               (message "vice: No compile_commands.json found in workspace"))
              (t
               ;; Defer interactive prompts out of `vice--process-filter'.
               (run-at-time 0 nil
                            (lambda ()
                              (vice--present-build-db-picker
                               src-buf asm-buf seq dbs)))))))))))))

;;;###autoload
(defun vice-toggle-dead-lines ()
  "Toggle opt-in soft dimming for source lines with no directly attributed code."
  (interactive)
  (let ((src-buf (if (derived-mode-p 'vice-asm-mode)
                     vice--source-buffer
                   (current-buffer))))
    (unless (buffer-live-p src-buf)
      (user-error "No active vice source buffer"))
    (with-current-buffer src-buf
      (setq-local vice-dim-dead-lines (not vice-dim-dead-lines))
      (if vice-dim-dead-lines
          (if vice--source-cost-cache
              (vice--apply-dead-line-overlays src-buf)
            (when (and vice--asm-buffer (buffer-live-p vice--asm-buffer))
              (vice--fetch-source-cost src-buf vice--asm-buffer vice--compile-seq)))
        (vice--clear-dead-line-overlays src-buf))
      (message "vice: Elided-line dimming %s."
               (if vice-dim-dead-lines "enabled" "disabled")))))

;;;###autoload
(defun vice-explain-opcode (&optional mnemonic)
  "Display offline ISA documentation for MNEMONIC (defaults to symbol at point)."
  (interactive
   (list (let ((sym (thing-at-point 'symbol t)))
           (read-string (if sym (format "Opcode (%s): " sym) "Opcode: ") nil nil sym))))
  (when (and mnemonic (not (string-empty-p mnemonic)))
    (let* ((src-buf (if (derived-mode-p 'vice-asm-mode) vice--source-buffer (current-buffer)))
           (cid (when (buffer-live-p src-buf)
                  (buffer-local-value 'vice--compiler-id src-buf)))
           (params `((mnemonic . ,mnemonic)
                     (arch . "auto")
                     ,@(when cid `((compiler_id . ,cid))))))
      (vice--rpc-request
       "explain_opcode"
       params
       (lambda (result err)
         (if err
             (message "vice explain error: %s" (or (alist-get 'message err) err))
           (message "%s" (vice--format-explain-result mnemonic result))))))))

;;;###autoload
(defun vice-close (&optional from-kill-hook)
  "Close the `vice' output pane and clear sync overlays.
Works from either the source buffer or the `*vice: ...*' output buffer.
When FROM-KILL-HOOK is non-nil, avoids re-killing the buffer being killed."
  (interactive)
  (let* ((trigger-buf (current-buffer))
         (in-asm (derived-mode-p 'vice-asm-mode))
         (src-buf (if in-asm vice--source-buffer trigger-buf))
         (asm-buf (if in-asm
                      trigger-buf
                    (when (buffer-live-p src-buf)
                      (buffer-local-value 'vice--asm-buffer src-buf)))))
    (when (buffer-live-p src-buf)
      (with-current-buffer src-buf
        (unless vice--closing
          (setq vice--closing t)
          (unwind-protect
              (progn
                (setq vice--compile-seq (1+ vice--compile-seq)
                      vice--build-db-seq (1+ vice--build-db-seq))
                (when (timerp vice--debounce-timer)
                  (cancel-timer vice--debounce-timer)
                  (setq vice--debounce-timer nil))
                (remove-hook 'after-change-functions #'vice--schedule-compile t)
                (remove-hook 'post-command-hook #'vice--cursor-sync-post-command t)
                (remove-hook 'kill-buffer-hook #'vice--on-kill-buffer t)
                (vice--remove-eldoc)
                (vice--clear-cursor-sync-overlays src-buf)
                (vice--clear-dead-line-overlays src-buf)
                (vice--clear-overlays src-buf)
                (setq vice--asm-buffer nil
                      vice--last-result nil
                      vice--pane-symbols nil
                      vice--source-cost-cache nil
                      vice--src-to-asm-map nil
                      vice--mapped-min-line nil
                      vice--mapped-max-line nil
                      vice--last-sync-line nil)
                (when (bound-and-true-p vice-mode)
                  (vice-mode -1)))
            (setq vice--closing nil)))))
    (when (buffer-live-p asm-buf)
      (with-current-buffer asm-buf
        (unless vice--closing
          (setq vice--closing t)
          (unwind-protect
              (progn
                (remove-hook 'post-command-hook #'vice--cursor-sync-post-command t)
                (remove-hook 'kill-buffer-hook #'vice--on-kill-buffer t)
                (vice--remove-eldoc)
                (vice--set-stale asm-buf nil)
                (vice--clear-cursor-sync-overlays asm-buf)
                (vice--clear-overlays asm-buf)
                (setq vice--source-buffer nil
                      vice--pane-symbols nil
                      vice--asm-to-src-map nil
                      vice--has-rendered-output nil
                      vice--last-sync-line nil)
                (unless (and from-kill-hook (eq asm-buf trigger-buf))
                  (kill-buffer asm-buf)))
            (setq vice--closing nil)))))))

;;;###autoload
(defun vice-stop ()
  "Terminate the background `vice serve' subprocess."
  (interactive)
  (when (and vice--process (process-live-p vice--process))
    (delete-process vice--process))
  (setq vice--process nil)
  (setq vice--process-start-time 0.0)
  (setq vice--consecutive-crashes 0)
  (setq vice--backoff-until 0.0)
  (setq vice--compilers-refreshed nil)
  (setq vice--rx-buffer "")
  (vice--fail-all-pending "vice serve stopped"))

(provide 'vice)

;;; vice.el ends here
