"use strict";

const fs = require("node:fs");
const path = require("node:path");
const readline = require("node:readline");

// Schema v1.x CompilationResult golden fixture shared with the Python/Vim tests.
const COMPILE_FIXTURE = path.join(
  __dirname, "..", "..", "..", "tests", "fixtures", "remarks", "compile_result_loops.json",
);
const MODE_KINDS = {
  off: [],
  missed: ["missed"],
  passed: ["passed"],
  analysis: ["analysis"],
  all: ["missed", "passed", "analysis"],
};

function fakeCompile(req) {
  const result = JSON.parse(fs.readFileSync(COMPILE_FIXTURE, "utf8"));
  const kinds = MODE_KINDS[(req.params && req.params.remarks) || "off"] || [];
  result.request_id = req.id;
  result.buffer_tick = req.params ? req.params.buffer_tick : null;
  result.remarks = (result.remarks || []).filter((r) => kinds.includes(r.kind));
  return result;
}

const recordedNotifications = [];

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  if (!line.trim()) {
    return;
  }
  const req = JSON.parse(line);
  if (req.id === undefined) {
    recordedNotifications.push(req);
    return;
  }
  if (req.method === "ping") {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: { pong: true } }) + "\n");
  } else if (req.method === "echo") {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: req.params }) + "\n");
  } else if (req.method === "get_notifications") {
    process.stdout.write(
      JSON.stringify({ jsonrpc: "2.0", id: req.id, result: { notifications: recordedNotifications } }) + "\n",
    );
  } else if (req.method === "spam_stderr") {
    const targetBytes = (req.params && req.params.bytes) || 1024 * 1024;
    const chunk = "E".repeat(1023) + "\n";
    let written = 0;
    const writeMore = () => {
      while (written < targetBytes) {
        const ok = process.stderr.write(chunk);
        written += chunk.length;
        if (!ok) {
          process.stderr.once("drain", writeMore);
          return;
        }
      }
      process.stdout.write(
        JSON.stringify({ jsonrpc: "2.0", id: req.id, result: { ok: true, bytes: written } }) + "\n",
      );
    };
    writeMore();
  } else if (req.method === "oversize_response") {
    const targetBytes = (req.params && req.params.bytes) || 17 * 1024 * 1024;
    const chunkText = (req.params && req.params.char) || "A";
    const chunk = chunkText.repeat(64 * 1024);
    let sent = 0;
    process.stdout.write('{"jsonrpc":"2.0","id":' + req.id + ',"result":"');
    const writeMore = () => {
      while (sent < targetBytes) {
        const ok = process.stdout.write(chunk);
        sent += Buffer.byteLength(chunk, "utf8");
        if (!ok) {
          process.stdout.once("drain", writeMore);
          return;
        }
      }
      process.stdout.write('"}\n');
    };
    writeMore();
  } else if (req.method === "slow") {
    const delayMs = (req.params && req.params.delayMs) || 300;
    setTimeout(() => {
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: { slow: true } }) + "\n");
    }, delayMs);
  } else if (req.method === "crash_now") {
    const msg = (req.params && req.params.message) || "fatal test crash";
    process.stderr.write(msg + "\n", () => {
      process.exit(2);
    });
  } else if (req.method === "compile") {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: fakeCompile(req) }) + "\n");
  } else if (req.method === "source_cost") {
    process.stdout.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: req.id,
        result: {
          ok: true,
          total_instructions: 7,
          total_bytes: 20,
          total_mca_latency: 10,
          has_bytes: true,
          has_mca: true,
          files: ["loops.c", "helper.h"],
          lines: [
            { file_id: 0, line: 3, instruction_count: 1, byte_count: 4, mca_latency: 1, heat: "cool", badge: "[1 insn · 4B · 1c]" },
            { file_id: 0, line: 5, instruction_count: 6, byte_count: 16, mca_latency: 9, inlined_instruction_count: 2, heat: "hot", badge: "[6 insns · 16B · 9c · +2 inl]" },
            { file_id: 1, line: 12, instruction_count: 2, byte_count: 4, mca_latency: 3, heat: "warm", badge: "[2 insns · 4B · 3c]" },
          ],
        },
      }) + "\n",
    );
  } else if (req.method === "shutdown") {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: { ok: true } }) + "\n");
    process.exit(0);
  } else {
    process.stdout.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: req.id,
        error: { code: -32601, message: "Unknown method" },
      }) + "\n",
    );
  }
});
