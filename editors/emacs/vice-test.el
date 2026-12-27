;;; vice-test.el --- ERT unit tests for vice.el -*- lexical-binding: t; -*-

;;; Commentary:
;; Offline ERT tests covering NDJSON framing, JSON-RPC dispatch, 16-color
;; bidirectional sync overlays, parameter building, diagnostics, stale
;; sequence/sentinel rejection, explain_opcode :false handling, and cleanup.

;;; Code:

(require 'cl-lib)
(require 'ert)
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

(provide 'vice-test)

;;; vice-test.el ends here
