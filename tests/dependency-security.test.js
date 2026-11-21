// Regression guards for the 2026-11-21 dependency security review.
import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'))

/** Every resolved copy of a package, including nested node_modules. */
function installedVersions(name) {
  return Object.entries(lock.packages)
    .filter(([key]) => key === `node_modules/${name}` || key.endsWith(`/node_modules/${name}`))
    .map(([, entry]) => entry.version)
}

function atLeast(version, minimum) {
  const a = version.split('.').map(Number)
  const b = minimum.split('.').map(Number)
  for (let index = 0; index < 3; index += 1) {
    if (a[index] !== b[index]) return a[index] > b[index]
  }
  return true
}

function sourceFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(directory, entry.name)
    if (entry.isDirectory()) return sourceFiles(full)
    return /\.(jsx?|mjs)$/.test(entry.name) ? [full] : []
  })
}

function withoutComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
}

const appSources = [...sourceFiles(path.join(root, 'src')), ...sourceFiles(path.join(root, 'api'))].map((file) => ({
  file: path.relative(root, file),
  code: withoutComments(fs.readFileSync(file, 'utf8')),
}))

test('patched versions are resolved in the lockfile', () => {
  const minimums = {
    pdfmake: '0.3.14', // CVE-2026-119743 (shared resource cache)
    vite: '8.3.3', // GHSA-rq7h-c2jc-7f22, GHSA-vfpm-58rq-9qcg, GHSA-9jrq-w75r-8gcw + bundled launch-editor fixes
    're2js': '2.8.7', // GHSA-gg6h-894w-4m9c
    'source-map-js': '1.2.2', // GHSA-68fv-2mgg-jv7q
    zod: '4.6.6', // GHSA-mrhx-c7xc-m3w5
  }
  for (const [name, minimum] of Object.entries(minimums)) {
    const versions = installedVersions(name)
    assert.ok(versions.length, `${name} missing from lockfile`)
    for (const version of versions) {
      assert.ok(atLeast(version, minimum), `${name}@${version} is below the patched ${minimum}`)
    }
  }
  // launch-editor ships bundled inside vite today; if it ever appears as a
  // real package it must carry the fixes too.
  for (const version of installedVersions('launch-editor')) {
    assert.ok(atLeast(version, '2.14.2'), `launch-editor@${version} < 2.14.2`)
  }
})

test('marked is only used as a tokenizer, never to produce HTML', () => {
  const users = appSources.filter(({ code }) => /from ['"]marked['"]/.test(code))
  assert.deepEqual(users.map(({ file }) => file), ['src/utils/markdownPdf.js'])
  const [{ code }] = users
  assert.match(code, /import \{ Lexer \} from 'marked'/)
  assert.doesNotMatch(code, /\bmarked\s*\(|\.parse\(|\bparseInline\(|Renderer/)
})

test('no raw HTML injection sinks exist in the app', () => {
  for (const { file, code } of appSources) {
    assert.doesNotMatch(code, /dangerouslySetInnerHTML|\.innerHTML\s*=|\.outerHTML\s*=|insertAdjacentHTML|document\.write\(/, file)
  }
})

test('pdfmake can never fetch remote resources', () => {
  const pdf = appSources.find(({ file }) => file === 'src/utils/markdownPdf.js').code
  assert.match(pdf, /setUrlAccessPolicy\(\(\) => false\)/)
  const pdfUsers = appSources.filter(({ code }) => /pdfmake/.test(code)).map(({ file }) => file)
  assert.deepEqual(pdfUsers, ['src/utils/markdownPdf.js'], 'pdfmake must stay behind the guarded converter')
})

test('MD5 is confined to the Gravatar URL helper', () => {
  const users = appSources.filter(({ code }) => /blueimp-md5/.test(code)).map(({ file }) => file)
  assert.deepEqual(users, ['src/utils/avatar.js'])
  const avatar = appSources.find(({ file }) => file === 'src/utils/avatar.js').code
  assert.match(avatar, /gravatar\.com\/avatar\/\$\{md5\(/)
})
