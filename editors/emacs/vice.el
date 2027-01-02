;;; vice.el --- Thin interactive compiler explorer client -*- lexical-binding: t; -*-

;; Copyright (C) 2026 vstiago
;; Author: vstiago
;; URL: https://vstiago.github.io/vice/
;; Version: 0.9.2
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

(defvar-local vice--sync-overlays nil
  "List of bidirectional sync overlays owned by vice in this buffer.")

(defconst vice--asm-nonlocal-label-re
  (concat
   "\\(?:"
   "[AC-KM-Za-z_][A-Za-z0-9_.$@]*"
   "\\|L\\(?:[AC-Za-z0-9_.$@][A-Za-z0-9_.$@]*\\|B\\(?:[AC-Za-z0-9_.$@][A-Za-z0-9_.$@]*\\)?\\)?"
   "\\|B\\(?:[AC-Za-z0-9_.$@][A-Za-z0-9_.$@]*\\|B[0-9]*[A-Za-z_.$@][A-Za-z0-9_.$@]*\\)?"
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
      ("\\(?:^\\|[^A-Za-z0-9_.]\\)\\([#$]?-?0[xX][0-9a-fA-F]+\\|-?[0-9]+\\)\\_>"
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
  (setq-local outline-level (lambda () 1)))

(defvar vice-command-map
  (let ((map (make-sparse-keymap)))
    (define-key map (kbd "o") #'vice-open)
    (define-key map (kbd "c") #'vice-compile)
    (define-key map (kbd "f") #'vice-set-flags)
    (define-key map (kbd "d") #'vice-explain-opcode)
    (define-key map (kbd "R") #'vice-refresh-compilers)
    (define-key map (kbd "q") #'vice-close)
    (define-key map (kbd "s") #'vice-stop)
    map)
  "User-bindable prefix keymap for `vice' commands.
Never bound to `C-c <letter>' by default; bind it explicitly, e.g.
`(global-set-key (kbd \"C-c v\") vice-command-map)'.")

;;;###autoload
(define-minor-mode vice-mode
  "Minor mode enabled in source buffers with an active `vice' pane."
  :init-value nil
  :lighter " vice"
  :keymap nil
  :group 'vice
  (if vice-mode
      (progn
        (add-hook 'after-change-functions #'vice--schedule-compile nil t)
        (add-hook 'kill-buffer-hook #'vice--on-kill-buffer nil t))
    (remove-hook 'after-change-functions #'vice--schedule-compile t)
    (remove-hook 'kill-buffer-hook #'vice--on-kill-buffer t)
    (when (timerp vice--debounce-timer)
      (cancel-timer vice--debounce-timer)
      (setq vice--debounce-timer nil))
    (vice--clear-overlays (current-buffer))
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
        (setq vice--process
              (make-process
               :name "vice-serve"
               :command vice-command
               :connection-type 'pipe
               :coding 'utf-8-unix
               :noquery t
               :filter #'vice--process-filter
               :sentinel #'vice--process-sentinel))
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
           (dolist (entry entries)
             (let ((cid (alist-get 'id entry)))
               (when (and (stringp cid) (not (string-empty-p cid)))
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
        (demangle . ,(if vice-demangle t :false))))))

(defun vice--render-result (src-buf asm-buf result)
  "Render `compile' RPC RESULT into read-only ASM-BUF and paint sync overlays."
  (when (buffer-live-p asm-buf)
    (let* ((lines (alist-get 'lines result))
           (mappings (alist-get 'mappings result))
           (src-to-asm (alist-get 'source_to_asm mappings))
           (diags (alist-get 'diagnostics result))
           (text (if lines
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
          (goto-char (min pos (point-max)))))
      (vice--apply-sync-overlays src-buf asm-buf src-to-asm))))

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
               (message "vice error: %s" (or (alist-get 'message err) err))
             (vice--render-result src-buf asm-buf result))))))))

;;;###autoload
(defun vice-open (&optional compiler-id)
  "Open a side-by-side `vice' compiler output pane for the current buffer.
With optional COMPILER-ID, select that compiler adapter."
  (interactive
   (list (completing-read
          (format "Compiler (%s): " vice-default-compiler)
          (vice--compiler-choices)
          nil nil nil nil vice-default-compiler)))
  (let* ((src-buf (current-buffer))
         (cid (if (and compiler-id (not (string-empty-p compiler-id)))
                  compiler-id
                vice-default-compiler))
         (asm-name (format "*vice: %s*" (buffer-name src-buf)))
         (asm-buf (get-buffer-create asm-name)))
    (with-current-buffer asm-buf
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
  (interactive "sCompiler flags: ")
  (setq vice--extra-args (split-string-and-unquote flags))
  (when (and vice--asm-buffer (buffer-live-p vice--asm-buffer))
    (vice-compile)))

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
                (setq vice--compile-seq (1+ vice--compile-seq))
                (when (timerp vice--debounce-timer)
                  (cancel-timer vice--debounce-timer)
                  (setq vice--debounce-timer nil))
                (remove-hook 'after-change-functions #'vice--schedule-compile t)
                (remove-hook 'kill-buffer-hook #'vice--on-kill-buffer t)
                (vice--clear-overlays src-buf)
                (setq vice--asm-buffer nil)
                (when (bound-and-true-p vice-mode)
                  (vice-mode -1)))
            (setq vice--closing nil)))))
    (when (buffer-live-p asm-buf)
      (with-current-buffer asm-buf
        (unless vice--closing
          (setq vice--closing t)
          (unwind-protect
              (progn
                (remove-hook 'kill-buffer-hook #'vice--on-kill-buffer t)
                (vice--clear-overlays asm-buf)
                (setq vice--source-buffer nil)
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
