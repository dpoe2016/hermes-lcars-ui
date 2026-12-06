#!/usr/bin/env node
// Syntax-checks every JS module in the project without a bundler.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const files = []
for (const dir of ['public/js', 'server']) {
  const abs = path.join(root, dir)
  for (const f of fs.readdirSync(abs)) {
    if (f.endsWith('.js') || f.endsWith('.mjs')) files.push(path.join(abs, f))
  }
}

let failed = 0
for (const f of files) {
  try {
    execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' })
    console.log('  ok  ' + path.relative(root, f))
  } catch (/** @type {any} */ err) {
    failed++
    console.error(' FAIL ' + path.relative(root, f) + '\n' + err.stderr?.toString())
  }
}
console.log(failed ? `\n${failed} file(s) failed` : `\n${files.length} files checked, all good`)
process.exit(failed ? 1 : 0)
