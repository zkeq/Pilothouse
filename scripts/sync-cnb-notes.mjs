// Run only on an explicit [release-notes] main push. Never create a tag or replace assets.
import { writeFileSync } from 'node:fs'
import { notes, render } from './release-notes.mjs'

const { CNB_TOKEN, CNB_REPO_SLUG } = process.env
if (!CNB_TOKEN || CNB_REPO_SLUG?.toLowerCase() !== 'onmicrosoft/pilothouse') throw Error('Expected Pilothouse build token')
const base = 'https://api.cnb.cool/' + CNB_REPO_SLUG + '/-/releases'
async function request(path, patch) {
  const response = await fetch(base + path, {
    headers: { Authorization: 'Bearer ' + CNB_TOKEN, Accept: 'application/vnd.cnb.api+json', 'Content-Type': 'application/json' },
    method: patch ? 'PATCH' : 'GET', body: patch && JSON.stringify(patch),
    redirect: 'error', signal: AbortSignal.timeout(30000),
  })
  if (!response.ok) throw Error('CNB release ' + path + ' HTTP ' + response.status)
  if (!patch) return response.json()
}

const releases = new Map()
for (const item of await request('?page=1&page_size=50')) {
  if (!Object.hasOwn(notes, item.tag_name) || item.draft || item.prerelease) continue
  const row = await request('/' + encodeURIComponent(item.id))
  if (item.tag_name !== row.tag_name || row.draft || row.prerelease || !row.assets?.length) continue
  releases.set(row.tag_name, row)
}
const names = row => row?.assets?.map(a => a.name) ?? []
const matches = (row, fields) => row.name === fields.name && row.body?.replaceAll('\r\n', '\n').trim() === fields.body
const index = ['# Pilothouse 更新日志']
for (const [tag, entry] of Object.entries(notes)) {
  const row = releases.get(tag)
  if (!row) continue
  const fields = render('cnb', tag, names(row), names(releases.get(entry.clientTag || tag)))
  const path = '/' + encodeURIComponent(row.id)
  if (!matches(row, fields)) await request(path, fields)
  const actual = await request(path)
  if (!matches(actual, fields) || actual.tag_name !== tag ||
      JSON.stringify(names(actual).sort()) !== JSON.stringify(names(row).sort())) throw Error('Could not verify ' + tag)
  console.log('Verified release', tag, actual.assets.length)
  index.push('## ' + fields.name, '**服务端**', ...entry.server, '**客户端**', ...entry.client)
}
if (releases.size === 0) throw Error('No published releases found')
writeFileSync('web/dist/releases/CHANGELOG.md', index.join('\n\n') + '\n')
