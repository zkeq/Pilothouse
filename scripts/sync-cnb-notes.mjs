// [verify-release] only reads the current release. [release-notes] refreshes historical notes.
import { writeFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { notes, render, requiredAssets } from './release-notes.mjs'
import { currentTag, verifyPublished } from './verify-published.mjs'

const { CNB_TOKEN, CNB_REPO_SLUG } = process.env
if (!CNB_TOKEN || CNB_REPO_SLUG?.toLowerCase() !== 'onmicrosoft/pilothouse') throw Error('Expected Pilothouse build token')
const base = 'https://api.cnb.cool/' + CNB_REPO_SLUG + '/-/releases'
const verifyOnly = process.argv.includes('--verify')
async function request(path, patch) {
  if (patch && verifyOnly) throw Error('Read-only check')
  const response = await fetch(base + path, {
    headers: { Authorization: 'Bearer ' + CNB_TOKEN, Accept: 'application/vnd.cnb.api+json', 'Content-Type': 'application/json' },
    method: patch ? 'PATCH' : 'GET', body: patch && JSON.stringify(patch),
    redirect: 'error', signal: AbortSignal.timeout(30000),
  })
  if (verifyOnly && response.status === 404 && path.startsWith('/tags/')) return null
  if (!response.ok) throw Error('CNB release ' + path + ' HTTP ' + response.status)
  if (!patch) return response.json()
}

async function download(file) {
  const response = await fetch(base + '/download/' + currentTag + '/' + file, {
    headers: { Authorization: 'Bearer ' + CNB_TOKEN }, redirect: 'manual', signal: AbortSignal.timeout(15000),
  })
  let result = response
  if (response.status === 302) {
    const url = new URL(response.headers.get('location'), base)
    if (url.protocol !== 'https:') throw Error('Expected HTTPS')
    // Signed object storage links never receive the build token.
    result = await fetch(url, {signal: AbortSignal.timeout(15000)})
  }
  if (!result.ok) throw Error('Download failed: ' + file + ' HTTP ' + result.status)
  return Buffer.from(await result.arrayBuffer())
}

const releases = new Map()
for (const item of await request('?page=1&page_size=50')) {
  if (!Object.hasOwn(notes, item.tag_name) || item.draft || item.prerelease) continue
  const row = await request('/' + encodeURIComponent(item.id))
  if (item.tag_name !== row.tag_name || row.draft || row.prerelease) continue
  releases.set(row.tag_name, row)
}
const names = row => row?.assets?.map(a => a.name) ?? []
const matches = (row, fields) => row.name === fields.name && row.body?.replaceAll('\r\n', '\n').trim() === fields.body
const index = ['# Pilothouse 更新日志']
if (verifyOnly) {
  // The tag build publishes the release before its parallel asset uploads finish.
  // Never report a successful check when only earlier releases are available.
  let current = releases.get(currentTag)
  const required = requiredAssets(currentTag)
  for (let attempt = 0; attempt < 12 && !required.every(file => names(current).includes(file)); attempt++) {
    await delay(20000)
    const row = await request('/tags/' + currentTag)
    if (row && !row.draft && !row.prerelease && row.tag_name === currentTag) current = row
  }
  if (current) releases.set(currentTag, current)
  if (!current) throw Error('Release not found: ' + currentTag)
  const version = await verifyPublished('cnb', current, download)
  index.push('CNB · ' + version + ' · ' + names(current).length + ' 个附件 · 更新清单和桌面签名已核验')
}
for (const [tag, entry] of Object.entries(notes)) {
  const row = releases.get(tag)
  if (!row) continue
  const fields = render('cnb', tag, names(row), names(releases.get(entry.clientTag || tag)))
  if (verifyOnly) {
    if (matches(row, fields)) index.push('## ' + fields.name, fields.body.replace(/^##/gm, '###'))
    continue
  }
  const path = '/' + encodeURIComponent(row.id)
  if (!matches(row, fields)) await request(path, fields)
  const actual = await request(path)
  if (!matches(actual, fields) || actual.tag_name !== tag ||
      JSON.stringify(names(actual).sort()) !== JSON.stringify(names(row).sort())) throw Error('Could not verify ' + tag)
  console.log('Verified release', tag, names(actual).length)
  index.push('## ' + fields.name, fields.body.replace(/^##/gm, '###'))
}
if (releases.size === 0) throw Error('No published releases found')
writeFileSync('web/dist/releases/CHANGELOG.md', index.join('\n\n') + '\n')
