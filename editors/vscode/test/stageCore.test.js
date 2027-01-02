"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { stageCore } = require("../scripts/stage-core");

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeFile(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, "utf8");
}

function listRelativeFiles(rootDir) {
  const out = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(dir).sort()) {
      const full = path.join(dir, entry);
      const stat = fs.lstatSync(full);
      if (stat.isDirectory()) {
        walk(full);
      } else {
        out.push(path.relative(rootDir, full).split(path.sep).join("/"));
      }
    }
  }
  walk(rootDir);
  return out;
}

test("stageCore copies regular vice_core files and package data while excluding caches and symlinks", () => {
  const tmp = makeTempDir("vice-stage-test-");
  try {
    const src = path.join(tmp, "src", "vice_core");
    const dest = path.join(tmp, "out", "vice_core");

    writeFile(path.join(src, "__init__.py"), '__version__ = "0.0.0"\n');
    writeFile(path.join(src, "__main__.py"), "print('ok')\n");
    writeFile(path.join(src, "data", "opcodes.json"), "{}\n");
    writeFile(path.join(src, "adapters", "c_cpp.py"), "# adapter\n");

    // Excluded directories & files
    writeFile(path.join(src, "__pycache__", "__init__.cpython-312.pyc"), "bin");
    writeFile(path.join(src, ".mypy_cache", "state.json"), "{}");
    writeFile(path.join(src, ".pytest_cache", "README.md"), "cache");
    writeFile(path.join(src, "stray.pyc"), "bin");
    writeFile(path.join(src, "stray.pyo"), "bin");
    writeFile(path.join(src, ".DS_Store"), "mac");

    // Stale file in destination should be wiped cleanly.
    writeFile(path.join(dest, "stale.py"), "# old\n");

    let createdSymlink = false;
    const outsideTarget = path.join(tmp, "outside.txt");
    writeFile(outsideTarget, "secret");
    try {
      fs.symlinkSync(outsideTarget, path.join(src, "linked.py"));
      createdSymlink = true;
    } catch {
      // Symlink creation may require elevated privileges on some Windows hosts.
    }

    const res = stageCore({ srcDir: src, destDir: dest });
    assert.equal(res.copiedFiles, 4);
    assert.equal(res.skippedSymlinks, createdSymlink ? 1 : 0);

    assert.deepEqual(listRelativeFiles(dest), [
      "__init__.py",
      "__main__.py",
      "adapters/c_cpp.py",
      "data/opcodes.json",
    ]);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("stageCore rejects missing source, symlink source, nested dest, and missing required files", () => {
  const tmp = makeTempDir("vice-stage-err-");
  try {
    const missing = path.join(tmp, "does-not-exist");
    const dest = path.join(tmp, "dest");
    assert.throws(() => stageCore({ srcDir: missing, destDir: dest }), /not found/);

    const validSrc = path.join(tmp, "src");
    writeFile(path.join(validSrc, "__main__.py"), "");
    writeFile(path.join(validSrc, "data", "opcodes.json"), "{}");

    // Destination inside source must fail.
    assert.throws(
      () => stageCore({ srcDir: validSrc, destDir: path.join(validSrc, "bundled") }),
      /must not be inside source/,
    );

    // Missing required data/opcodes.json must fail.
    const incomplete = path.join(tmp, "incomplete");
    writeFile(path.join(incomplete, "__main__.py"), "");
    assert.throws(
      () => stageCore({ srcDir: incomplete, destDir: dest }),
      /Required file missing/,
    );

    // Symlink source root must fail.
    const symSrc = path.join(tmp, "sym-src");
    let hasSymlink = false;
    try {
      fs.symlinkSync(validSrc, symSrc, "dir");
      hasSymlink = true;
    } catch {
      // Ignore on restricted Windows environments.
    }
    if (hasSymlink) {
      assert.throws(() => stageCore({ srcDir: symSrc, destDir: dest }), /symlink source/);

      // Non-existent dest traversing a symlink into source must fail.
      const symLinkToSrc = path.join(tmp, "link-to-src");
      fs.symlinkSync(validSrc, symLinkToSrc, "dir");
      assert.throws(
        () => stageCore({ srcDir: validSrc, destDir: path.join(symLinkToSrc, "nested", "out") }),
        /must not be inside source/,
      );

      // Required file behind a symlinked intermediate directory must fail.
      const realDataDir = path.join(tmp, "real-data");
      writeFile(path.join(realDataDir, "opcodes.json"), "{}");
      const symDataSrc = path.join(tmp, "sym-data-src");
      writeFile(path.join(symDataSrc, "__main__.py"), "");
      fs.symlinkSync(realDataDir, path.join(symDataSrc, "data"), "dir");
      assert.throws(
        () => stageCore({ srcDir: symDataSrc, destDir: dest }),
        /must not be a symlink/,
      );
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
