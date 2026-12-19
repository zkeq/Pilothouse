import { createHash, createPublicKey, verify } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { notes, render, validateBuild } from './release-notes.mjs'

const config = JSON.parse(readFileSync(new URL('../clients/desktop/mygo.json', import.meta.url)))
export const currentTag = 'v' + config.version

// Check the published inventory and small metadata files, without downloading all architectures.
export async function verifyPublished(platform, row, download) {
  const tag = currentTag
  const assets = new Map(row.assets.map(a => [a.name, a]))
  const files = [...assets.keys()]
  const expected = render(platform, tag, files)
  if (row.tag_name !== tag || row.draft || row.prerelease || row.name.trim() !== expected.name ||
      row.body.replaceAll('\r\n', '\n').trim() !== expected.body) throw Error('Release metadata mismatch')
  const metadata = new Map()
  for (const file of ['VERSION', 'SHA256SUMS', 'update-windows-amd64.json', 'update-darwin-universal.json', 'update-android.json']) {
    metadata.set(file, await download(file))
  }
  const read = name => metadata.get(name).toString('utf8')
  validateBuild(tag, files, read)
  if (!/^\d+\.\d+\.\d+-\d{12}$/.test(read('VERSION').trim())) throw Error('Invalid build timestamp')
  const sums = new Map(read('SHA256SUMS').trim().split(/\r?\n/).map(line => {
    const [, digest, file] = /^([a-f0-9]{64})  ([\w.-]+)$/.exec(line)
    return [file, digest]
  }))
  if (sums.size !== files.length - 1) throw Error('Checksum inventory mismatch')
  for (const [file, asset] of assets) {
    if (!(asset.size > 0)) throw Error('Empty asset: ' + file)
    if (file === 'SHA256SUMS') continue
    const sha = sums.get(file)
    const digest = asset.digest || (asset.hash_algo?.toLowerCase() === 'sha256' && 'sha256:' + asset.hash_value)
    if (!sha || (digest && digest !== 'sha256:' + sha) ||
        (metadata.has(file) && createHash('sha256').update(metadata.get(file)).digest('hex') !== sha))
      throw Error('Checksum mismatch: ' + file)
  }
  const key = createPublicKey({format: 'jwk', key: {kty: 'OKP', crv: 'Ed25519',
    x: Buffer.from(config.updates.publicKey, 'base64').toString('base64url')}})
  for (const target of ['windows-amd64', 'darwin-universal', 'android']) {
    const android = target === 'android'
    const file = 'pilothouse-' + config.version + (android ? '.apk' : '-' + target + '.tar.gz')
    const manifest = JSON.parse(read('update-' + target + '.json'))
    const sha = sums.get(file)
    if ((notes[tag] && manifest.notes !== notes[tag].client.join('\n')) || manifest.size !== Number(assets.get(file).size) ||
        (android ? manifest.sha256 !== sha : !verify(null, Buffer.from(sha, 'hex'), key, Buffer.from(manifest.signature, 'base64'))))
      throw Error('Invalid update manifest: ' + target)
  }
  return read('VERSION').trim()
}
