#!/usr/bin/env node
"use strict";

/**
 * Zero-dependency staging helper that copies `src/vice_core/` into
 * `editors/vscode/bundled/vice_core/` for packaging inside the `.vsix`.
 *
 * Excludes bytecode/cache directories, compiled artifacts, and symlinks so the
 * packaged archive contains only regular source and package-data files.
 */

const fs = require("node:fs");
const path = require("node:path");

const EXCLUDED_DIRS = new Set(["__pycache__", ".mypy_cache", ".pytest_cache", ".ruff_cache"]);
const EXCLUDED_EXTS = new Set([".pyc", ".pyo", ".pyd"]);
const EXCLUDED_FILES = new Set([".DS_Store"]);

const DEFAULT_SRC_DIR = path.resolve(__dirname, "..", "..", "..", "src", "vice_core");
const DEFAULT_DEST_DIR = path.resolve(__dirname, "..", "bundled", "vice_core");
const DEFAULT_REQUIRED_FILES = ["__main__.py", path.join("data", "opcodes.json")];

function isPathInside(parent, child) {
  const rel = path.relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function resolveRealOrParent(targetPath) {
  let cur = path.resolve(targetPath);
  const tail = [];
  while (true) {
    try {
      const real = fs.realpathSync(cur);
      return path.join(real, ...tail.reverse());
    } catch {
      const parent = path.dirname(cur);
      if (parent === cur) {
        return path.resolve(targetPath);
      }
      tail.push(path.basename(cur));
      cur = parent;
    }
  }
}

function assertRegularFileInsideNoSymlinks(rootDir, realRootDir, relFile, label) {
  const parts = relFile.split(/[\\/]+/).filter((p) => p.length > 0);
  if (parts.length === 0 || parts.some((p) => p === "." || p === "..") || path.isAbsolute(relFile)) {
    throw new Error(`Invalid required file path (${label}): ${relFile}`);
  }
  let cur = rootDir;
  for (let i = 0; i < parts.length; i += 1) {
    cur = path.join(cur, parts[i]);
    let stat;
    try {
      stat = fs.lstatSync(cur);
    } catch {
      throw new Error(`Required file missing from ${label}: ${relFile}`);
    }
    if (stat.isSymbolicLink()) {
      throw new Error(`Required path component must not be a symlink (${label}): ${relFile}`);
    }
    const isLast = i === parts.length - 1;
    if (isLast && !stat.isFile()) {
      throw new Error(`Required file must be a regular file (${label}): ${relFile}`);
    }
    if (!isLast && !stat.isDirectory()) {
      throw new Error(`Required path parent must be a directory (${label}): ${relFile}`);
    }
  }
  const realCandidate = fs.realpathSync(cur);
  if (!isPathInside(realRootDir, realCandidate)) {
    throw new Error(`Required file escapes ${label}: ${relFile}`);
  }
}

function stageCore(options = {}) {
  const srcDir = path.resolve(options.srcDir || DEFAULT_SRC_DIR);
  const destDir = path.resolve(options.destDir || DEFAULT_DEST_DIR);
  const requiredFiles = options.requiredFiles || DEFAULT_REQUIRED_FILES;

  let srcStat;
  try {
    srcStat = fs.lstatSync(srcDir);
  } catch {
    throw new Error(`Source directory not found: ${srcDir}`);
  }
  if (srcStat.isSymbolicLink()) {
    throw new Error(`Refusing symlink source directory: ${srcDir}`);
  }
  if (!srcStat.isDirectory()) {
    throw new Error(`Source path is not a directory: ${srcDir}`);
  }

  const realSrcDir = fs.realpathSync(srcDir);
  const realDestDir = resolveRealOrParent(destDir);
  if (isPathInside(srcDir, destDir) || isPathInside(realSrcDir, realDestDir)) {
    throw new Error(`Destination directory must not be inside source directory: ${destDir}`);
  }

  // Verify required entry/data files exist as regular files inside srcDir with no symlink hops.
  for (const relFile of requiredFiles) {
    assertRegularFileInsideNoSymlinks(srcDir, realSrcDir, relFile, "source directory");
  }

  fs.rmSync(destDir, { recursive: true, force: true });
  fs.mkdirSync(destDir, { recursive: true });

  let copiedFiles = 0;
  let skippedSymlinks = 0;

  function copyRecursive(curSrc, curDst) {
    const entries = fs.readdirSync(curSrc).sort();
    for (const name of entries) {
      const srcPath = path.join(curSrc, name);
      const dstPath = path.join(curDst, name);
      const stat = fs.lstatSync(srcPath);

      if (stat.isSymbolicLink()) {
        skippedSymlinks += 1;
        continue;
      }
      if (stat.isDirectory()) {
        if (EXCLUDED_DIRS.has(name)) {
          continue;
        }
        fs.mkdirSync(dstPath, { recursive: true });
        copyRecursive(srcPath, dstPath);
        continue;
      }
      if (!stat.isFile()) {
        continue;
      }
      if (EXCLUDED_FILES.has(name)) {
        continue;
      }
      const ext = path.extname(name).toLowerCase();
      if (EXCLUDED_EXTS.has(ext)) {
        continue;
      }
      fs.copyFileSync(srcPath, dstPath);
      copiedFiles += 1;
    }
  }

  copyRecursive(srcDir, destDir);

  const realPostDestDir = fs.realpathSync(destDir);
  for (const relFile of requiredFiles) {
    assertRegularFileInsideNoSymlinks(destDir, realPostDestDir, relFile, "destination directory");
  }

  return { srcDir, destDir, copiedFiles, skippedSymlinks };
}

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--src" && i + 1 < argv.length) {
      opts.srcDir = argv[++i];
    } else if (arg === "--dest" && i + 1 < argv.length) {
      opts.destDir = argv[++i];
    } else {
      throw new Error(`Unknown or incomplete argument: ${arg}`);
    }
  }
  return opts;
}

if (require.main === module) {
  try {
    const result = stageCore(parseArgs(process.argv.slice(2)));
    const note =
      result.skippedSymlinks > 0 ? ` (skipped ${result.skippedSymlinks} symlink(s))` : "";
    console.log(`Staged ${result.copiedFiles} file(s) into ${result.destDir}${note}`);
  } catch (err) {
    console.error(`stage-core failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}

module.exports = {
  DEFAULT_SRC_DIR,
  DEFAULT_DEST_DIR,
  EXCLUDED_DIRS,
  EXCLUDED_EXTS,
  stageCore,
};
