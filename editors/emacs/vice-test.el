;;; vice-test.el --- ERT unit tests for vice.el -*- lexical-binding: t; -*-

;;; Commentary:
;; Offline ERT tests covering NDJSON framing, JSON-RPC dispatch, 16-color
;; bidirectional sync overlays, parameter building, diagnostics, stale
;; sequence/sentinel rejection, explain_opcode :false handling, and cleanup.

;;; Code:

(require 'cl-lib)
(require 'ert)
(require 'imenu)
(require 'vice)

(ert-deftest vice-test-ndjson-chunk-framing ()
  "Verify partial chunks are buffered until newline and parsed completely."
  (let ((vice--rx-buffer ""))
    (should (null (vice--parse-ndjson-chunk "{\"jsonrpc\":\"2.0\",\"id\":1")))
    (let ((msgs (vice--parse-ndjson-chunk
                 ",\"result\":{\"ok\":true}}\n{\"jsonrpc\":\"2.0\",\"id\":2,\"result\":{\"x\":42}}\n")))
      (should (= (length msgs) 2))
      (should (= (alist-get 'id (nth 0 msgs)) 1))
      (should (= (alist-get 'id (nth 1 msgs)) 2))
      (should (eq (alist-get 'ok (alist-get 'result (nth 0 msgs))) t))
      (should (= (alist-get 'x (alist-get 'result (nth 1 msgs))) 42)))
    (should (string-empty-p vice--rx-buffer))))

(ert-deftest vice-test-ndjson-malformed-and-oversized ()
  "Malformed lines are skipped and oversized partial buffers reset cleanly."
  (let ((vice--rx-buffer "")
        (vice--max-rx-bytes 32))
    (let ((msgs (vice--parse-ndjson-chunk "not-json\n{\"id\":9,\"result\":\"ok\"}\n")))
      (should (= (length msgs) 1))
      (should (= (alist-get 'id (car msgs)) 9)))
    (should (null (vice--parse-ndjson-chunk (make-string 64 ?x))))
    (should (string-empty-p vice--rx-buffer))))

(ert-deftest vice-test-dispatch-guards-and-unknown-ids ()
  "Dispatch handles valid IDs, ignores unknown IDs, and skips non-objects."
  (let ((vice--pending (make-hash-table :test 'eql))
        (captured nil))
    (puthash 7 (lambda (res err) (setq captured (list res err))) vice--pending)
    ;; Non-object JSON values must not error.
    (vice--dispatch-message [1 2 3])
    (vice--dispatch-message "hello")
    (vice--dispatch-message nil)
    (vice--dispatch-message '((id . 999) (result . "unknown")))
    (should (= (hash-table-count vice--pending) 1))
    (vice--dispatch-message '((id . 7) (result . ((instruction_count . 3)))))
    (should (equal (alist-get 'instruction_count (car captured)) 3))
    (should (null (cadr captured)))
    (should (= (hash-table-count vice--pending) 0))))

(ert-deftest vice-test-stale-sentinel-ignored ()
  "Exit of an old process does not fail pending requests for a newer process."
  (let ((vice--process 'new-proc)
        (vice--pending (make-hash-table :test 'eql))
        (called nil))
    (puthash 1 (lambda (_r _e) (setq called t)) vice--pending)
    (cl-letf (((symbol-function 'process-live-p) (lambda (_p) nil)))
      (vice--process-sentinel 'old-proc "exited abnormally\n"))
    (should-not called)
    (should (= (hash-table-count vice--pending) 1))))

(ert-deftest vice-test-line-color-wraps-16-palette ()
  "Line color wraps across both dark and light 16-color palettes."
  (should (= (length vice-sync-colors) 16))
  (should (= (length vice-sync-light-colors) 16))
  (cl-letf (((symbol-function 'frame-parameter) (lambda (_f _p) 'dark)))
    (should (string= (vice--line-color 1) (nth 0 vice-sync-colors)))
    (should (string= (vice--line-color 16) (nth 15 vice-sync-colors)))
    (should (string= (vice--line-color 17) (nth 0 vice-sync-colors))))
  (cl-letf (((symbol-function 'frame-parameter) (lambda (_f _p) 'light)))
    (should (string= (vice--line-color 1) (nth 0 vice-sync-light-colors)))
    (should (string= (vice--line-color 16) (nth 15 vice-sync-light-colors)))
    (should (string= (vice--line-color 17) (nth 0 vice-sync-light-colors)))))

(ert-deftest vice-test-command-is-risky-and-faces-theme-aware ()
  "`vice-command' is risky and sync faces define light/dark specs."
  (should (get 'vice-command 'risky-local-variable))
  (should (= (length vice--sync-faces) 16))
  (should (eq (vice--line-face 1) 'vice-sync-face-1))
  (should (eq (vice--line-face 16) 'vice-sync-face-16))
  (should (eq (vice--line-face 17) 'vice-sync-face-1))
  (dolist (face vice--sync-faces)
    (let ((spec (get face 'face-defface-spec)))
      (should (listp spec))
      (should (cl-some (lambda (entry)
                         (equal (car entry) '((class color) (background light))))
                       spec))
      (should (cl-some (lambda (entry)
                         (equal (car entry) '((class color) (background dark))))
                       spec)))))

(ert-deftest vice-test-build-compile-params ()
  "Compile RPC params include buffer text, path, compiler_id, pane_id, and flags."
  (with-temp-buffer
    (insert "int add(int a, int b) { return a + b; }\n")
    (setq vice--compiler-id "clang")
    (setq vice--extra-args '("-O2" "-std=c17"))
    (let ((params (vice--build-compile-params (current-buffer))))
      (should (string= (alist-get 'compiler_id params) "clang"))
      (should (string-prefix-p "emacs-" (alist-get 'pane_id params)))
      (should (equal (alist-get 'extra_args params) ["-O2" "-std=c17"]))
      (should (string= (alist-get 'syntax params) vice-syntax))
      (should (string-match-p "int add" (alist-get 'source_text params))))))

(ert-deftest vice-test-explain-opcode-false-handling ()
  "JSON `:false' for `found' must report not-found instead of empty output."
  (should (string= (vice--format-explain-result "zzz" '((found . :false)))
                   "No opcode help found for 'zzz'"))
  (should (string= (vice--format-explain-result "add" '((found . t) (lines . ("add [x86-64]" "Integer addition"))))
                   "add [x86-64] | Integer addition")))

(ert-deftest vice-test-render-diagnostics-and-sync-overlays ()
  "Rendering populates assembly or diagnostics and paints bidirectional overlays."
  (let ((src-buf (generate-new-buffer " *vice-test-src*"))
        (asm-buf (generate-new-buffer " *vice-test-asm*")))
    (unwind-protect
        (progn
          (with-current-buffer src-buf
            (insert "int add(int a, int b) {\n  return a + b;\n}\n"))
          (with-current-buffer asm-buf
            (vice-asm-mode))
          (vice--render-result
           src-buf
           asm-buf
           '((lines . (((text . "add:"))
                       ((text . "  lea eax, [rdi+rsi]"))
                       ((text . "  ret"))))
             (mappings . ((source_to_asm . ((2 . (2 3))))))))
          (with-current-buffer asm-buf
            (should (string-match-p "lea eax" (buffer-string)))
            (should (= (length vice--sync-overlays) 2)))
          (with-current-buffer src-buf
            (should (= (length vice--sync-overlays) 1)))
          (vice--render-result
           src-buf
           asm-buf
           '((diagnostics . (((message . "syntax error"))))))
          (with-current-buffer asm-buf
            (should (string-match-p "; syntax error" (buffer-string)))
            (should (null vice--sync-overlays))))
      (when (buffer-live-p src-buf) (kill-buffer src-buf))
      (when (buffer-live-p asm-buf) (kill-buffer asm-buf)))))

(ert-deftest vice-test-stale-compile-response-ignored ()
  "A delayed compile callback with an older sequence number is dropped."
  (let ((src-buf (generate-new-buffer " *vice-test-seq-src*"))
        (asm-buf (generate-new-buffer " *vice-test-seq-asm*"))
        (saved-cb nil))
    (unwind-protect
        (cl-letf (((symbol-function 'vice--rpc-request)
                   (lambda (_method _params cb) (setq saved-cb cb) 1)))
          (with-current-buffer asm-buf (vice-asm-mode))
          (with-current-buffer src-buf
            (setq vice--asm-buffer asm-buf)
            (vice-compile)
            (let ((cb1 saved-cb))
              (vice-compile)
              (funcall cb1 '((lines . (((text . "STALE"))))) nil)
              (with-current-buffer asm-buf
                (should-not (string-match-p "STALE" (buffer-string))))
              (funcall saved-cb '((lines . (((text . "FRESH"))))) nil)
              (with-current-buffer asm-buf
                (should (string-match-p "FRESH" (buffer-string)))))))
      (when (buffer-live-p src-buf) (kill-buffer src-buf))
      (when (buffer-live-p asm-buf) (kill-buffer asm-buf)))))

(ert-deftest vice-test-close-and-kill-cleanup ()
  "Closing from asm buffer or killing src buffer cancels timer and clears overlays."
  (let ((src-buf (generate-new-buffer " *vice-test-close-src*"))
        (asm-buf (generate-new-buffer " *vice-test-close-asm*")))
    (with-current-buffer asm-buf
      (vice-asm-mode)
      (setq vice--source-buffer src-buf)
      (add-hook 'kill-buffer-hook #'vice--on-kill-buffer nil t))
    (with-current-buffer src-buf
      (insert "int f() { return 1; }\n")
      (setq vice--asm-buffer asm-buf)
      (add-hook 'kill-buffer-hook #'vice--on-kill-buffer nil t)
      (vice--schedule-compile)
      (let ((t1 vice--debounce-timer))
        (should (timerp t1))
        (vice--schedule-compile)
        (should (timerp vice--debounce-timer))
        (should-not (eq t1 vice--debounce-timer))))
    (with-current-buffer asm-buf
      (vice-close))
    (should-not (buffer-live-p asm-buf))
    (with-current-buffer src-buf
      (should (null vice--asm-buffer))
      (should (null vice--debounce-timer)))
    (kill-buffer src-buf)))

(ert-deftest vice-test-kill-src-kills-asm ()
  "Killing the source buffer cancels its timer and kills the linked asm buffer."
  (let ((src-buf (generate-new-buffer " *vice-test-ksrc-src*"))
        (asm-buf (generate-new-buffer " *vice-test-ksrc-asm*")))
    (with-current-buffer asm-buf
      (vice-asm-mode)
      (setq vice--source-buffer src-buf)
      (add-hook 'kill-buffer-hook #'vice--on-kill-buffer nil t))
    (with-current-buffer src-buf
      (setq vice--asm-buffer asm-buf)
      (add-hook 'kill-buffer-hook #'vice--on-kill-buffer nil t)
      (vice--schedule-compile))
    (kill-buffer src-buf)
    (should-not (buffer-live-p src-buf))
    (should-not (buffer-live-p asm-buf))))

(ert-deftest vice-test-fail-all-pending ()
  "Failing pending requests invokes every callback with an error alist."
  (let ((vice--pending (make-hash-table :test 'eql))
        (errors nil))
    (puthash 1 (lambda (_r e) (push e errors)) vice--pending)
    (puthash 2 (lambda (_r e) (push e errors)) vice--pending)
    (vice--fail-all-pending "boom")
    (should (= (length errors) 2))
    (should (= (hash-table-count vice--pending) 0))
    (should (string= (alist-get 'message (car errors)) "boom"))))

(ert-deftest vice-test-crash-backoff-and-reset ()
  "Exponential crash backoff engages after 3 quick crashes and resets cleanly."
  (should (= (vice--compute-backoff-seconds 0) 0.0))
  (should (= (vice--compute-backoff-seconds 2) 0.0))
  (should (= (vice--compute-backoff-seconds 3) 1.0))
  (should (= (vice--compute-backoff-seconds 4) 2.0))
  (should (= (vice--compute-backoff-seconds 5) 4.0))
  (should (= (vice--compute-backoff-seconds 10) 30.0))
  (let ((vice--process nil)
        (vice--process-start-time 0.0)
        (vice--consecutive-crashes 0)
        (vice--backoff-until 0.0)
        (vice--pending (make-hash-table :test 'eql)))
    (vice--record-process-exit "exited abnormally with code 1\n" 0.2)
    (vice--record-process-exit "exited abnormally with code 1\n" 0.2)
    (should (= vice--consecutive-crashes 2))
    (should (= vice--backoff-until 0.0))
    (vice--record-process-exit "exited abnormally with code 1\n" 0.2)
    (should (= vice--consecutive-crashes 3))
    (should (> vice--backoff-until (float-time)))
    (should-error (vice--ensure-process))
    ;; Clean JSON-RPC response resets backoff state.
    (vice--dispatch-message '((id . 42) (result . ((ok . t)))))
    (should (= vice--consecutive-crashes 0))
    (should (= vice--backoff-until 0.0))
    ;; Stable uptime exit does not trigger crash count.
    (vice--record-process-exit "exited abnormally with code 1\n" 5.0)
    (should (= vice--consecutive-crashes 0))
    (should (= vice--backoff-until 0.0))
    ;; Normal finish resets quick exit count.
    (vice--record-process-exit "exited abnormally with code 1\n" 0.1)
    (should (= vice--consecutive-crashes 1))
    (vice--record-process-exit "finished\n" 0.1)
    (should (= vice--consecutive-crashes 0))
    ;; Explicit stop clears backoff state too.
    (setq vice--consecutive-crashes 4
          vice--backoff-until (+ (float-time) 10.0))
    (vice-stop)
    (should (= vice--consecutive-crashes 0))
    (should (= vice--backoff-until 0.0))))

(ert-deftest vice-test-compiler-choices-and-refresh ()
  "Compiler completion includes built-ins and merges cached worker IDs."
  (let ((vice--cached-compilers '("clang" "my-custom-cc")))
    (let ((choices (vice--compiler-choices)))
      (should (= (length vice--builtin-compilers) 77))
      (should (member "auto" choices))
      (should (member "clang" choices))
      (should (member "odin" choices))
      (should (member "my-custom-cc" choices))
      (should (= (cl-count "clang" choices :test #'string=) 1))))
  (let ((vice--cached-compilers nil)
        (seen nil))
    (cl-letf (((symbol-function 'vice--rpc-request)
               (lambda (method _params cb)
                 (should (string= method "list_compilers"))
                 (funcall cb '((compilers . (((id . "gcc")) ((id . "extra-cc"))))) nil)
                 1)))
      (vice-refresh-compilers (lambda (choices) (setq seen choices))))
    (should (equal vice--cached-compilers '("gcc" "extra-cc")))
    (should (member "extra-cc" seen))))

(ert-deftest vice-test-backoff-clamped-on-clock-jump ()
  "Remaining backoff delay is clamped to `vice--crash-backoff-max-seconds'."
  (let ((vice--process nil)
        (vice--backoff-until (+ (float-time) 3600.0)))
    (let ((err (should-error (vice--ensure-process) :type 'error)))
      (should (<= (- vice--backoff-until (float-time)) vice--crash-backoff-max-seconds))
      (should (string-match-p
               (regexp-quote (format "%.1fs" vice--crash-backoff-max-seconds))
               (error-message-string err))))))

(ert-deftest vice-test-rpc-send-error-cleans-pending ()
  "Synchronous `process-send-string' errors remove the pending request entry."
  (let ((vice--pending (make-hash-table :test 'eql))
        (vice--next-id 1)
        (captured-err nil))
    (cl-letf (((symbol-function 'vice--ensure-process) (lambda () 'fake-proc))
              ((symbol-function 'process-send-string)
               (lambda (_proc _data) (signal 'error '("broken pipe")))))
      (should (null (vice--rpc-request
                     "ping"
                     nil
                     (lambda (_res err) (setq captured-err err))))))
    (should (= (hash-table-count vice--pending) 0))
    (should (string-match-p "broken pipe" (alist-get 'message captured-err)))))

(ert-deftest vice-test-auto-refresh-compilers-once ()
  "First live RPC response triggers one silent `vice-refresh-compilers' call."
  (let ((vice--process 'live-proc)
        (vice--pending (make-hash-table :test 'eql))
        (vice--consecutive-crashes 0)
        (vice--backoff-until 0.0)
        (vice--compilers-refreshed nil)
        (refresh-count 0))
    (cl-letf (((symbol-function 'process-live-p) (lambda (_proc) t))
              ((symbol-function 'delete-process) (lambda (_proc) nil))
              ((symbol-function 'vice-refresh-compilers)
               (lambda (&optional _cb) (setq refresh-count (1+ refresh-count)))))
      (vice--dispatch-message '((id . 1) (result . ((ok . t)))))
      (vice--dispatch-message '((id . 2) (result . ((ok . t)))))
      (should (= refresh-count 1))
      (should vice--compilers-refreshed)
      (vice-stop)
      (should-not vice--compilers-refreshed))))

(ert-deftest vice-test-mode-and-command-map-no-cc-default ()
  "`vice-command-map' exposes real commands and `vice-mode' binds no `C-c'."
  (dolist (key '("o" "c" "f" "d" "R" "q" "s"))
    (let ((cmd (lookup-key vice-command-map (kbd key))))
      (should (symbolp cmd))
      (should (fboundp cmd))))
  (dolist (ch (number-sequence ?a ?z))
    (let ((binding (lookup-key vice-mode-map (kbd (format "C-c %c" ch)))))
      (should (or (null binding) (integerp binding)))))
  (with-temp-buffer
    (vice-mode 1)
    (should vice-mode)
    (should (memq #'vice--schedule-compile after-change-functions))
    (should (memq #'vice--cursor-sync-post-command post-command-hook))
    (should (memq #'vice--on-kill-buffer kill-buffer-hook))
    (vice-mode -1)
    (should-not vice-mode)
    (should-not (memq #'vice--schedule-compile after-change-functions))
    (should-not (memq #'vice--cursor-sync-post-command post-command-hook))
    (should-not (memq #'vice--on-kill-buffer kill-buffer-hook))))

(ert-deftest vice-test-asm-mode-font-lock-imenu-outline ()
  "`vice-asm-mode' configures font-lock, imenu, and outline without local noise."
  (with-temp-buffer
    (insert
     (concat
      "  # leading comment\n"
      "  .text\n"
      "  .globl add\n"
      "add:\n"
      "  mov eax, 0x10 ; inline comment\n"
      "  mov x0, #4\n"
      "  .asciz \"hello; world\"\n"
      ".LBB0_1:\n"
      "LBB0_2:\n"
      "BB12:\n"
      "$Ltmp0:\n"
      "main:\n"
      "bar:\n"
      "len:\n"
      "loop:\n"
      "bool_fn:\n"
      "load:\n"
      "  ret\n"
      "BB0_1:\n"
      "BB1.exit:\n"
      "BB2$tmp:\n"
      "0000000000001120 <foo>:\n"
      "  1120: add eax, edi\n"
      "define i32 @bar_ir(i32 %0) {\n"
      "func.func @baz(%arg0: i32) {\n"
      "Disassembly of compute:\n"))
    (vice-asm-mode)
    (font-lock-ensure)
    ;; Leading comment and inline comment use comment face.
    (goto-char (point-min))
    (search-forward "# leading")
    (should (eq (get-text-property (match-beginning 0) 'face)
                'font-lock-comment-face))
    ;; ARM64 immediate `#4' is NOT fontified as a comment.
    (goto-char (point-min))
    (search-forward "mov x0, ")
    (should (eq (get-text-property (point) 'face) 'font-lock-constant-face))
    ;; Register `x0' and SSA `%0' get variable-name face.
    (goto-char (point-min))
    (search-forward "x0")
    (should (eq (get-text-property (match-beginning 0) 'face)
                'font-lock-variable-name-face))
    (goto-char (point-min))
    (search-forward "%0")
    (should (eq (get-text-property (match-beginning 0) 'face)
                'font-lock-variable-name-face))
    ;; String containing `;' stays string face.
    (goto-char (point-min))
    (search-forward "\"hello; world\"")
    (should (eq (get-text-property (1+ (match-beginning 0)) 'face)
                'font-lock-string-face))
    ;; imenu and outline include top-level labels and skip local labels
    ;; under both `case-fold-search' = t and nil.
    (dolist (fold '(t nil))
      (let ((case-fold-search fold))
        (let* ((idx (funcall imenu-create-index-function))
               (flat (cl-labels ((collect (items)
                                   (cl-loop for item in items
                                            if (imenu--subalist-p item)
                                            append (collect (cdr item))
                                            else collect (car item))))
                       (collect idx))))
          (dolist (expected '("add" "main" "bar" "len" "loop" "bool_fn" "load"
                              "foo" "bar_ir" "baz" "compute"))
            (should (member expected flat)))
          (dolist (local '(".LBB0_1" "LBB0_2" "BB12" "BB0_1" "BB1.exit" "BB2$tmp" "$Ltmp0"))
            (should-not (member local flat))))
        (dolist (hdr '("add:" "main:" "bar:" "len:" "loop:" "bool_fn:" "load:"
                       "0000000000001120 <foo>:"
                       "define i32 @bar_ir(i32 %0) {"
                       "func.func @baz(%arg0: i32) {"
                       "Disassembly of compute:"))
          (should (string-match-p (concat "\\`" outline-regexp) hdr)))
        (dolist (local '(".L1:" ".LBB0_1:" "LBB0_2:" "BB12:" "BB0_1:"
                         "BB1.exit:" "BB2$tmp:" "$L3:" "$Ltmp0:"))
          (should-not (string-match-p (concat "\\`" outline-regexp) local)))))))

(ert-deftest vice-test-eldoc-source-summary ()
  "Source-buffer `eldoc' summarizes mapped cost, elided lines, and skips noise."
  (let ((src-buf (generate-new-buffer " *vice-test-eldoc-src*"))
        (asm-buf (generate-new-buffer " *vice-test-eldoc-asm*")))
    (unwind-protect
        (with-current-buffer src-buf
          (insert "int f(int x) {\n")     ; 1
          (insert "  int y = x * 2;\n")   ; 2 mapped
          (insert "  int dead = 7;\n")    ; 3 elided candidate
          (insert "  // comment line\n")  ; 4 boilerplate
          (insert "  return y;\n")        ; 5 mapped
          (insert "}\n")                  ; 6
          (setq vice--asm-buffer asm-buf)
          (setq vice--last-result
                '((lines . (((asm_line . 1) (kind . "label") (text . "f:"))
                            ((asm_line . 2) (kind . "instruction") (text . "lea eax, [rdi+rdi]"))
                            ((asm_line . 3) (kind . "instruction") (text . "ret"))))))
          (vice--update-line-maps
           src-buf asm-buf
           '((source_to_asm . ((2 . (1 2)) (5 . (3))))))
          (goto-char (point-min))
          (forward-line 1)
          (should (string= (vice--eldoc-function nil) "vice: 1 insn"))
          (forward-line 1)
          (should (string= (vice--eldoc-function nil)
                           "vice: no directly attributed code (possibly folded or elided)"))
          (forward-line 1)
          (should-not (vice--eldoc-function nil))
          ;; Cached source_cost enriches summary with bytes and cycles.
          (vice--store-source-cost
           src-buf
           '((ok . t)
             (lines . (((file_id . 0) (line . 2)
                        (instruction_count . 4)
                        (byte_count . 12)
                        (mca_latency . 6))))
             (elided_lines . (3))))
          (goto-char (point-min))
          (forward-line 1)
          (should (string= (vice--eldoc-function nil) "vice: 4 insns [12B · 6c]")))
      (when (buffer-live-p src-buf) (kill-buffer src-buf))
      (when (buffer-live-p asm-buf) (kill-buffer asm-buf)))))

(ert-deftest vice-test-eldoc-asm-cache-and-nonblocking ()
  "Asm `eldoc' serves cache hits without RPC, deduplicates misses, and bounds."
  (let ((vice--opcode-cache (make-hash-table :test 'equal))
        (vice--opcode-cache-keys nil)
        (vice--opcode-inflight (make-hash-table :test 'equal))
        (vice--process 'live-proc)
        (rpc-calls 0)
        (saved-cb nil)
        (delivered nil))
    (with-temp-buffer
      (insert "  mov eax, ebx\n")
      (vice-asm-mode)
      (goto-char (point-min))
      (search-forward "mo")
      ;; Miss with no live process triggers zero RPC calls.
      (let ((vice--process nil))
        (should-not (vice--eldoc-function (lambda (s) (setq delivered s))))
        (should (= rpc-calls 0)))
      ;; Miss with live process sends exactly one async RPC even on repeated calls.
      (cl-letf (((symbol-function 'process-live-p) (lambda (_p) t))
                ((symbol-function 'vice--rpc-request)
                 (lambda (method _params cb)
                   (should (string= method "explain_opcode"))
                   (setq rpc-calls (1+ rpc-calls)
                         saved-cb cb)
                   1)))
        (should (eq (vice--eldoc-function (lambda (s) (setq delivered s))) t))
        ;; Duplicate inflight lookup does not spawn another RPC.
        (should-not (vice--eldoc-function (lambda (s) (setq delivered s))))
        (should (= rpc-calls 1))
        (funcall saved-cb
                 '((found . t) (arch . "x86-64") (summary . "Move data"))
                 nil)
        (should (string= delivered "mov [x86-64]: Move data"))
        ;; Subsequent lookup is a synchronous cache hit with zero RPC calls.
        (should (string= (vice--eldoc-function nil) "mov [x86-64]: Move data"))
        (should (= rpc-calls 1)))
      ;; Returning nil from vice--rpc-request must not return t to eldoc.
      (let ((vice--opcode-cache (make-hash-table :test 'equal))
            (vice--opcode-inflight (make-hash-table :test 'equal)))
        (cl-letf (((symbol-function 'process-live-p) (lambda (_p) t))
                  ((symbol-function 'vice--rpc-request) (lambda (_m _p _cb) nil)))
          (should-not (vice--eldoc-function (lambda (s) (setq delivered s))))))
      ;; Resolved compiler.id and target partition cache keys and params.
      (let ((src-buf (generate-new-buffer " *vice-test-eldoc-target*"))
            (seen-params nil))
        (unwind-protect
            (progn
              (with-current-buffer src-buf
                (setq vice--compiler-id "auto"
                      vice--last-result '((compiler . ((id . "clang")
                                                       (target . "aarch64-linux-gnu"))))))
              (setq vice--source-buffer src-buf)
              (let ((vice--opcode-cache (make-hash-table :test 'equal))
                    (vice--opcode-inflight (make-hash-table :test 'equal)))
                (cl-letf (((symbol-function 'process-live-p) (lambda (_p) t))
                          ((symbol-function 'vice--rpc-request)
                           (lambda (_m params _cb)
                             (setq seen-params params)
                             1)))
                  (should (eq (vice--eldoc-function (lambda (_s) nil)) t))
                  (should (string= (alist-get 'compiler_id seen-params) "clang"))
                  (should (string= (alist-get 'target seen-params) "aarch64-linux-gnu")))))
          (when (buffer-live-p src-buf) (kill-buffer src-buf))))
      ;; Oversized mnemonics and comment/string faces are ignored.
      (let ((inhibit-read-only t))
        (erase-buffer)
        (insert (make-string 70 ?a) "\n"))
      (goto-char (point-min))
      (should-not (vice--asm-mnemonic-at-point))
      (let ((inhibit-read-only t))
        (erase-buffer)
        (insert "  ; mov comment\n"))
      (font-lock-ensure)
      (goto-char (point-min))
      (search-forward "mo")
      (should-not (vice--asm-mnemonic-at-point)))
    ;; Cache stays bounded at vice--opcode-cache-max.
    (dotimes (i (+ vice--opcode-cache-max 40))
      (vice--cache-opcode-summary (list "auto" "" (format "op%d" i)) "summary"))
    (should (<= (hash-table-count vice--opcode-cache) vice--opcode-cache-max))))

(ert-deftest vice-test-cursor-sync-and-cleanup ()
  "Cursor sync updates dedicated overlays without touching sync bands."
  (let ((src-buf (generate-new-buffer " *vice-test-csync-src*"))
        (asm-buf (generate-new-buffer " *vice-test-csync-asm*")))
    (unwind-protect
        (progn
          (with-current-buffer src-buf
            (insert "line1\nline2\nline3\n")
            (setq vice--asm-buffer asm-buf)
            (vice-mode 1))
          (with-current-buffer asm-buf
            (vice-asm-mode)
            (setq vice--source-buffer src-buf))
          (vice--render-result
           src-buf asm-buf
           '((lines . (((text . "a1")) ((text . "a2")) ((text . "a3"))))
             (mappings . ((source_to_asm . ((2 . (1 3))))))))
          (with-current-buffer src-buf
            (goto-char (point-min))
            (forward-line 1)
            (vice--cursor-sync-update t)
            (should (= (length vice--cursor-sync-overlays) 1))
            (should (= (length vice--sync-overlays) 1)))
          (with-current-buffer asm-buf
            (should (= (length vice--cursor-sync-overlays) 2))
            (should (= (length vice--sync-overlays) 2))
            ;; Move to unmapped line 2 clears cursor-sync overlays but keeps bands.
            (goto-char (point-min))
            (forward-line 1)
            (vice--cursor-sync-update)
            (should (null vice--cursor-sync-overlays))
            (should (= (length vice--sync-overlays) 2))
            ;; Move to mapped line 3 highlights src line 2.
            (forward-line 1)
            (vice--cursor-sync-update)
            (should (= (length vice--cursor-sync-overlays) 1)))
          (with-current-buffer src-buf
            (should (= (length vice--cursor-sync-overlays) 1))
            ;; Re-entrancy guard skips nested updates.
            (let ((vice--in-cursor-sync t))
              (goto-char (point-min))
              (vice--cursor-sync-update t)
              (should (= (length vice--cursor-sync-overlays) 1)))
            (vice-close)
            (should (null vice--cursor-sync-overlays))
            (should-not (memq #'vice--cursor-sync-post-command post-command-hook))))
      (when (buffer-live-p src-buf) (kill-buffer src-buf))
      (when (buffer-live-p asm-buf) (kill-buffer asm-buf)))))

(ert-deftest vice-test-stale-output-dimming-and-recovery ()
  "Transient errors dim previous output as stale and recovery clears it."
  (let ((src-buf (generate-new-buffer " *vice-test-stale-src*"))
        (asm-buf (generate-new-buffer " *vice-test-stale-asm*"))
        (saved-cb nil))
    (unwind-protect
        (cl-letf (((symbol-function 'vice--rpc-request)
                   (lambda (method _params cb)
                     (when (string= method "compile")
                       (setq saved-cb cb))
                     1)))
          (with-current-buffer asm-buf (vice-asm-mode))
          (with-current-buffer src-buf
            (setq vice--asm-buffer asm-buf)
            (vice-compile)
            (funcall saved-cb '((ok . t) (lines . (((text . "ret"))))) nil))
          (with-current-buffer asm-buf
            (should-not vice--is-stale)
            (should (null vice--stale-overlay))
            (should (string= mode-name "Vice-Asm")))
          ;; Explicit compile failure retains output and applies stale dimming.
          (vice--render-result
           src-buf asm-buf
           '((ok . :false) (diagnostics . (((message . "missing semicolon"))))))
          (with-current-buffer asm-buf
            (should vice--is-stale)
            (should (overlayp vice--stale-overlay))
            (should (eq (overlay-get vice--stale-overlay 'face) 'vice-stale-face))
            (should (string-match-p "(stale)" mode-name))
            (should (string-match-p "missing semicolon" header-line-format))
            (should (string-match-p "ret" (buffer-string))))
          ;; Next successful compile clears stale overlay and restores mode-name.
          (vice--render-result
           src-buf asm-buf
           '((ok . t) (lines . (((text . "nop"))))))
          (with-current-buffer asm-buf
            (should-not vice--is-stale)
            (should (null vice--stale-overlay))
            (should (string= mode-name "Vice-Asm"))
            (should (null header-line-format))
            (should (string-match-p "nop" (buffer-string))))
          ;; RPC error callback also dims retained output and escapes % / newlines.
          (with-current-buffer src-buf
            (vice-compile)
            (funcall saved-cb nil '((code . -32000) (message . "bad %d and %b\nline2"))))
          (with-current-buffer asm-buf
            (should vice--is-stale)
            (should (string-match-p "bad %%d and %%b line2" header-line-format))
            (should-not (string-match-p "\n" header-line-format))
            (should (string-match-p "nop" (buffer-string)))))
      (when (buffer-live-p src-buf) (kill-buffer src-buf))
      (when (buffer-live-p asm-buf) (kill-buffer asm-buf)))))

(ert-deftest vice-test-reopen-clears-orphaned-overlays ()
  "Re-opening `vice-open' clears stale and sync overlays before mode reset."
  (let* ((src-buf (generate-new-buffer " *vice-test-reopen-src*"))
         (asm-name (format "*vice: %s*" (buffer-name src-buf)))
         (asm-buf (get-buffer-create asm-name)))
    (unwind-protect
        (cl-letf (((symbol-function 'display-buffer-in-side-window)
                   (lambda (_buf _alist) nil))
                  ((symbol-function 'vice-compile) (lambda () nil)))
          (with-current-buffer asm-buf
            (vice-asm-mode)
            (let ((inhibit-read-only t))
              (insert "  ret\n"))
            (vice--make-line-overlay 1 'vice-sync-face-1)
            (vice--make-cursor-sync-overlay 1)
            (vice--set-stale asm-buf t "transient error")
            (should (overlays-in (point-min) (point-max))))
          (with-current-buffer src-buf
            (vice-open "clang"))
          (with-current-buffer asm-buf
            (should (null (overlays-in (point-min) (point-max))))
            (should-not vice--is-stale)
            (should (null vice--stale-overlay))
            (should (string= mode-name "Vice-Asm"))
            (should (null header-line-format))))
      (when (buffer-live-p src-buf) (kill-buffer src-buf))
      (when (buffer-live-p asm-buf) (kill-buffer asm-buf)))))

(ert-deftest vice-test-open-plain-vs-prefix-and-annotations ()
  "Plain `vice-open' uses default compiler; prefix arg prompts with annotations."
  (let ((prompted nil)
        (captured-table nil)
        (vice-default-compiler "clang")
        (vice--cached-compiler-entries (make-hash-table :test 'equal)))
    (puthash "clang" '((id . "clang") (available . t) (target . "x86_64-pc-linux-gnu"))
             vice--cached-compiler-entries)
    (puthash "zig" '((id . "zig") (available . :false))
             vice--cached-compiler-entries)
    (cl-letf (((symbol-function 'completing-read)
               (lambda (_prompt table &rest _args)
                 (setq prompted t
                       captured-table table)
                 "zig")))
      (let ((current-prefix-arg nil))
        (should (equal (eval (cadr (interactive-form 'vice-open))) '("clang")))
        (should-not prompted))
      (let ((current-prefix-arg '(4)))
        (should (equal (eval (cadr (interactive-form 'vice-open))) '("zig")))
        (should prompted)
        (let* ((meta (funcall captured-table "" nil 'metadata))
               (annot (cdr (assq 'annotation-function (cdr meta)))))
          (should (functionp annot))
          (should (string= (funcall annot "clang")
                           "  [available · x86_64-pc-linux-gnu]"))
          (should (string= (funcall annot "zig") "  [not installed]")))))))

(ert-deftest vice-test-set-flags-prefill-history-and-windows-paths ()
  "`vice-set-flags' pre-fills flags, uses history, and keeps backslashes."
  (should (null (vice--split-flags "")))
  (should (equal (vice--split-flags "-O2 -IC:\\dev\\inc")
                 '("-O2" "-IC:\\dev\\inc")))
  (should (equal (vice--split-flags "-I\"C:\\Program Files\\Inc\" -DFOO='a b'")
                 '("-IC:\\Program Files\\Inc" "-DFOO=a b")))
  (let ((sample '("-O2"
                  "-IC:\\Program Files\\Inc"
                  "-DEND=C:\\dir\\\\"
                  "-DMSG=\"hi\""
                  "-DMIX=a\\\"b"
                  "")))
    (should (equal (vice--split-flags (vice--join-flags sample)) sample)))
  (let ((seen-init nil)
        (seen-hist nil)
        (vice-flags-history (cons (make-string 5000 ?x)
                                  (cl-loop for i from 1 to 60 collect (format "-DF%d" i)))))
    (with-temp-buffer
      (setq vice--extra-args '("-O2" "-Wall"))
      (cl-letf (((symbol-function 'read-string)
                 (lambda (_prompt &optional init hist &rest _args)
                   (setq seen-init init
                         seen-hist hist)
                   "-O3")))
        (let ((args (eval (cadr (interactive-form 'vice-set-flags)))))
          (should (equal args '("-O3")))
          (should (string= seen-init "-O2 -Wall"))
          (should (eq seen-hist 'vice-flags-history))
          (vice-set-flags (car args))
          (should (<= (length vice-flags-history) vice--flags-history-max))
          (should (cl-every (lambda (s) (<= (length s) vice--flags-history-entry-max))
                            vice-flags-history)))))))

(ert-deftest vice-test-python-fallback-and-windowsapps-stub ()
  "Python fallback skips WindowsApps stubs and keeps `vice-command' risky."
  (should (get 'vice-command 'risky-local-variable))
  (should (vice--windows-store-stub-p
           "C:\\Users\\example\\AppData\\Local\\Microsoft\\WindowsApps\\python.exe"))
  (should (vice--windows-store-stub-p "/x/Microsoft/WindowsApps/python3"))
  (cl-letf (((symbol-function 'file-truename)
             (lambda (p)
               (if (string= p "/usr/local/bin/python3-alias")
                   "C:\\Users\\example\\AppData\\Local\\Microsoft\\WindowsApps\\python.exe"
                 p))))
    (should (vice--windows-store-stub-p "/usr/local/bin/python3-alias"))
    (should-not (vice--windows-store-stub-p "/usr/bin/python3")))
  (should-not (vice--windows-store-stub-p "/usr/bin/python3"))
  ;; Customized vice-command is returned verbatim.
  (let ((vice-command '("/opt/custom-vice" "serve")))
    (should (equal (vice--resolve-command)
                   '(:cmd ("/opt/custom-vice" "serve") :python-fallback nil))))
  ;; Missing `vice' falls back to Python 3.11+ with -P -m vice_core serve.
  (let ((vice-command '("vice" "serve")))
    (cl-letf (((symbol-function 'executable-find)
               (lambda (name)
                 (cond ((string= name "vice") nil)
                       ((string= name "python3") "/usr/bin/python3")
                       (t nil))))
              ((symbol-function 'vice--probe-python-candidate)
               (lambda (_cand)
                 '(:cmd ("/usr/bin/python3" "-P" "-m" "vice_core" "serve")
                   :version "3.12"
                   :has-vice-core t))))
      (should (equal (vice--resolve-command)
                     '(:cmd ("/usr/bin/python3" "-P" "-m" "vice_core" "serve")
                       :python-fallback t)))))
  ;; Python 3.11+ without vice_core raises an actionable error.
  (let ((vice-command '("vice" "serve")))
    (cl-letf (((symbol-function 'executable-find) (lambda (_name) nil))
              ((symbol-function 'vice--probe-python-candidate)
               (lambda (_cand)
                 '(:cmd ("/usr/bin/python3" "-P" "-m" "vice_core" "serve")
                   :version "3.12"
                   :has-vice-core nil))))
      (let ((err (should-error (vice--resolve-command) :type 'error)))
        (should (string-match-p "pip install vice-core" (error-message-string err)))))))

(ert-deftest vice-test-xref-scoped-labels-def-and-refs ()
  "Xref resolves scoped per-function labels, refs, and completions."
  (with-temp-buffer
    (vice-asm-mode)
    (let ((inhibit-read-only t))
      (insert "foo:\n  je .LBB0_1\n  nop\n.LBB0_1:\n  ret\nbar:\n  jmp .LBB0_1\n.LBB0_1:\n  ret\n"))
    (setq vice--pane-symbols
          '((ok . t)
            (functions . (((name . "foo")
                           (asm_start . 1)
                           (asm_end . 5)
                           (labels . ((".LBB0_1" . ((def_line . 4) (ref_lines . (2)))))))
                          ((name . "bar")
                           (asm_start . 6)
                           (asm_end . 9)
                           (labels . ((".LBB0_1" . ((def_line . 8) (ref_lines . (7)))))))))
            (labels . ((".Ltop" . ((def_line . 1) (ref_lines . ())))))))
    (should (memq #'vice--xref-backend xref-backend-functions))
    (should (eq (vice--xref-backend) 'vice))
    ;; Inside foo (line 2), .LBB0_1 resolves to line 4.
    (goto-char (point-min))
    (forward-line 1)
    (let ((defs (xref-backend-definitions 'vice ".LBB0_1"))
          (refs (xref-backend-references 'vice ".LBB0_1")))
      (should (= (length defs) 1))
      (should (= (line-number-at-pos
                  (xref-location-marker (xref-item-location (car defs))))
                 4))
      (should (= (length refs) 2)))
    ;; Inside bar (line 7), .LBB0_1 resolves to line 8.
    (goto-char (point-min))
    (forward-line 6)
    (let ((defs (xref-backend-definitions 'vice ".LBB0_1")))
      (should (= (length defs) 1))
      (should (= (line-number-at-pos
                  (xref-location-marker (xref-item-location (car defs))))
                 8)))
    (should (member ".LBB0_1" (xref-backend-identifier-completion-table 'vice)))
    (should (member ".Ltop" (xref-backend-identifier-completion-table 'vice)))))

(ert-deftest vice-test-build-db-annotation-trust-and-auto-reset ()
  "Build DB picker formats annotations, defers UI, resets Auto, and gates trust."
  (should (string= (vice--format-build-db-annotation
                    '((trusted . t)
                      (build_type_hint . "Release")
                      (has_entry_for_file . t)
                      (error . "")))
                   "  [trusted] · Release · has entry"))
  (should (string= (vice--format-build-db-annotation
                    '((trusted . :false)
                      (build_type_hint . "Debug")
                      (has_entry_for_file . nil)
                      (error . "invalid_json")))
                   "  [untrusted] · Debug · error: invalid_json"))
  (let ((calls nil)
        (deferred nil)
        (fake-list '((ok . t)
                     (databases . (((path . "/repo/build-u/compile_commands.json")
                                    (rel_path . "build-u/compile_commands.json")
                                    (trusted . :false)
                                    (has_entry_for_file . nil)
                                    (build_type_hint . "Debug")
                                    (error . ""))))))
        (choice "build-u/compile_commands.json")
        (answer-yes nil))
    (with-temp-buffer
      (setq buffer-file-name "/repo/src/main.c")
      (cl-letf (((symbol-function 'vice--rpc-request)
                 (lambda (method params cb)
                   (push (cons method params) calls)
                   (cond
                    ((string= method "list_compile_dbs") (funcall cb fake-list nil))
                    ((string= method "trust") (funcall cb '((trusted . t)) nil)))))
                ((symbol-function 'run-at-time)
                 (lambda (_time _repeat fn &rest args)
                   (push (lambda () (apply fn args)) deferred)
                   nil))
                ((symbol-function 'completing-read)
                 (lambda (&rest _args) choice))
                ((symbol-function 'yes-or-no-p)
                 (lambda (_prompt) answer-yes)))
        ;; Answering no must NOT invoke trust or set vice--compile-db-path.
        (vice-select-build-db)
        (should deferred)
        (funcall (pop deferred))
        (should-not (assoc "trust" calls))
        (should (null vice--compile-db-path))
        ;; Answering yes trusts exact entry.path and stores it.
        (setq answer-yes t)
        (vice-select-build-db)
        (funcall (pop deferred))
        (let ((trust-call (assoc "trust" calls)))
          (should trust-call)
          (should (string= (alist-get 'path (cdr trust-call))
                           "/repo/build-u/compile_commands.json")))
        (should (string= vice--compile-db-path "/repo/build-u/compile_commands.json"))
        (should (string= (alist-get 'compile_db_path (vice--build-compile-params (current-buffer)))
                         "/repo/build-u/compile_commands.json"))
        ;; Choosing Auto resets override to nil.
        (setq choice "Auto (default)")
        (vice-select-build-db)
        (funcall (pop deferred))
        (should (null vice--compile-db-path))))))

(ert-deftest vice-test-build-db-empty-broken-and-stale ()
  "Build DB picker skips empty list, refuses broken untrusted DB, drops stale."
  (let ((calls nil)
        (deferred nil)
        (prompted nil)
        (msgs nil)
        (fake-list '((ok . t) (databases . ()))))
    (with-temp-buffer
      (setq buffer-file-name "/repo/src/main.c")
      (cl-letf (((symbol-function 'vice--rpc-request)
                 (lambda (method params cb)
                   (push (cons method params) calls)
                   (when (string= method "list_compile_dbs")
                     (funcall cb fake-list nil))))
                ((symbol-function 'run-at-time)
                 (lambda (_time _repeat fn &rest args)
                   (push (lambda () (apply fn args)) deferred)
                   nil))
                ((symbol-function 'completing-read)
                 (lambda (&rest _args)
                   (setq prompted t)
                   "build-bad/compile_commands.json"))
                ((symbol-function 'yes-or-no-p)
                 (lambda (_prompt)
                   (error "yes-or-no-p must not be called for broken DB")))
                ((symbol-function 'message)
                 (lambda (fmt &rest args) (push (apply #'format fmt args) msgs))))
        ;; Empty databases list shows message instead of lone Auto prompt.
        (vice-select-build-db)
        (should-not deferred)
        (should-not prompted)
        (should (cl-some (lambda (m) (string-match-p "No compile_commands.json" m)) msgs))
        ;; Broken untrusted DB refuses trust prompt and reports error.
        (setq fake-list
              '((ok . t)
                (databases . (((path . "/repo/build-bad/compile_commands.json")
                               (rel_path . "build-bad/compile_commands.json")
                               (trusted . :false)
                               (has_entry_for_file . nil)
                               (build_type_hint . "")
                               (error . "unreadable"))))))
        (vice-select-build-db)
        (funcall (pop deferred))
        (should-not (assoc "trust" calls))
        (should (cl-some (lambda (m) (string-match-p "unreadable" m)) msgs))
        ;; Stale vice--build-db-seq callback is dropped before prompting.
        (setq prompted nil)
        (vice-select-build-db)
        (setq vice--build-db-seq (1+ vice--build-db-seq))
        (funcall (pop deferred))
        (should-not prompted)))))

(ert-deftest vice-test-dead-lines-opt-in-overlays-and-cleanup ()
  "Elided-line dimming is default off, shows truthful help-echo, and cleans up."
  (should-not (default-value 'vice-dim-dead-lines))
  (let ((src-buf (generate-new-buffer " *vice-test-dead-src*"))
        (asm-buf (generate-new-buffer " *vice-test-dead-asm*")))
    (unwind-protect
        (progn
          (with-current-buffer asm-buf
            (vice-asm-mode)
            (setq vice--source-buffer src-buf))
          (with-current-buffer src-buf
            (insert "int f(int x) {\n  if (0)\n    return 1;\n  return x;\n}\n")
            (setq vice--asm-buffer asm-buf)
            (vice--store-source-cost src-buf '((ok . t) (lines . ()) (elided_lines . (2 3))))
            (vice--apply-dead-line-overlays src-buf)
            (should (null vice--dead-line-overlays))
            ;; Toggle ON renders 2 overlays with truthful help-echo.
            (vice-toggle-dead-lines)
            (should (= (length vice--dead-line-overlays) 2))
            (dolist (ov vice--dead-line-overlays)
              (should (eq (overlay-get ov 'face) 'vice-dead-line-face))
              (should (string= (overlay-get ov 'help-echo)
                               "No directly attributed code — possibly folded or elided")))
            ;; Toggle OFF clears overlays immediately.
            (vice-toggle-dead-lines)
            (should (null vice--dead-line-overlays))
            ;; Re-enable then verify vice-close cleans up.
            (vice-toggle-dead-lines)
            (should (= (length vice--dead-line-overlays) 2))
            (vice-close)
            (should (null vice--dead-line-overlays))))
      (when (buffer-live-p src-buf) (kill-buffer src-buf))
      (when (buffer-live-p asm-buf) (kill-buffer asm-buf)))))

(provide 'vice-test)

;;; vice-test.el ends here
