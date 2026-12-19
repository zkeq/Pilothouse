import { test } from 'node:test'
import assert from 'node:assert/strict'
import { notes, render, validateBuild } from './release-notes.mjs'
import { currentTag, verifyPublished } from './verify-published.mjs'

const tag = 'v0.1.10'
const linux = '386 amd64 arm armv6 armv7 arm64 loong64 mips mipsle mips64 mips64le ppc64 ppc64le riscv64 s390x'
  .split(' ').map(arch => 'pilothouse-linux-' + arch)
const server = ['LICENSE', 'VERSION', 'SHA256SUMS', 'install.sh', 'install-agent.sh', 'upgrade.sh', ...linux]
const client = ['pilothouse-setup-0.1.10-amd64.exe', 'pilothouse-0.1.10-darwin-universal.zip',
  'pilothouse-0.1.10.apk', 'update-android.json', 'update-darwin-universal.json', 'update-windows-amd64.json',
  'pilothouse-0.1.10-windows-amd64.tar.gz', 'pilothouse-0.1.10-darwin-universal.tar.gz']
const files = [...server, ...client]
const read = f => f === 'VERSION' ? '0.1.10-202612180000' : '{"version":"0.1.10"}'

test('publish only complete matching builds', () => {
  validateBuild(tag, files, read)
  for (const f of files) assert.throws(() => validateBuild(tag, files.filter(x => x !== f), read), /Missing/)
  assert.throws(() => validateBuild(tag, files, f => f === 'update-android.json' ? '{"version":"0.1.9"}' : read(f)), /Wrong/)
})

test('release pages separate platforms and link only to available installers', () => {
  for (const host of ['github', 'cnb']) {
    const { body } = render(host, tag, files)
    assert.match(body, /## 🖥️ 服务端 v0.1.10[\s\S]*## 📱 客户端 v0.1.10/)
    assert.equal((body.match(/pilothouse-linux-/g) || []).length, 15)
    assert.ok(body.includes(host === 'github' ? 'github.com/zkeq/Pilothouse/releases/download/' : 'cnb.cool/onmicrosoft/Pilothouse/-/releases/download/'))
    assert.doesNotMatch(body, /\.dmg|\.tar\.gz|update-android.json/)
  }
  const early = render('github', 'v0.1.8', [...server, 'pilothouse-0.1.8-unsigned.apk'])
  assert.match(early.body, /未签名/)
  assert.doesNotMatch(early.body, /\.apk\)/)
})

test('historical server patches retain the real client version', () => {
  for (const [version, entry] of Object.entries(notes)) {
    assert.ok(entry.server.length && entry.client.length && entry.title)
    if (!entry.clientTag) continue
    const { body } = render('cnb', version, server, files)
    assert.ok(body.includes('/download/' + version + '/pilothouse-linux-amd64'))
    assert.ok(body.includes('/download/v0.1.10/pilothouse-0.1.10.apk'))
    assert.ok(!body.includes('/download/' + version + '/pilothouse-setup'))
  }
})

test('post-publish checks reject incomplete uploads and stale update manifests', async () => {
  const version = currentTag.slice(1)
  const current = files.map(name => name.replace('0.1.10', version))
  const row = {
    tag_name: currentTag,
    ...render('cnb', currentTag, current),
    assets: current.map(name => ({ name, size: 1 })),
  }
  const download = file => Buffer.from(file === 'VERSION' ? version + '-202612190000' :
    JSON.stringify({version: file === 'update-android.json' ? '0.0.0' : version}))
  await assert.rejects(verifyPublished('cnb', row, download), /Wrong version for android/)
  const partial = current.filter(name => !name.endsWith('.apk'))
  const incomplete = { ...row, ...render('cnb', currentTag, partial),
    assets: row.assets.filter(a => partial.includes(a.name)) }
  await assert.rejects(verifyPublished('cnb', incomplete, download), /Missing .*\.apk/)
  await assert.rejects(verifyPublished('cnb', { ...row, draft: true }, download), /metadata mismatch/)
})
