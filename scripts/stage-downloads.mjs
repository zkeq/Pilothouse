// Only small manifests live on the website. Versioned binaries live in COS.
// Keep historical paths (including signed update URLs) working across releases.
import { createHash } from 'node:crypto'
import { readFileSync, mkdirSync, copyFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const output = resolve(root, 'web/dist')
const input = resolve(root, 'distribution')
const origin = 'https://pps-cos.onmicrosoft.cn/pilothouse'
const version = readFileSync(resolve(input, 'releases/VERSION'), 'utf8').trim()
if (!/^\d+\.\d+\.\d+-\d{12}$/.test(version)) throw Error('Invalid server version')
// A server-only release keeps the signed clients on their own version.
const appVersion = JSON.parse(readFileSync(resolve(input,'clients/update-android.json'),'utf8')).version
if (!/^\d+\.\d+\.\d+$/.test(appVersion)) throw Error('Invalid client version')
const aliases = new Map([
  ['pilothouse-android.apk', `pilothouse-${appVersion}.apk`],
  ['pilothouse-windows-x64.exe', `pilothouse-setup-${appVersion}-amd64.exe`],
  ['pilothouse-macos-universal.zip', `pilothouse-${appVersion}-darwin-universal.zip`],
  ['pilothouse-macos-universal.dmg', `pilothouse-${appVersion}-darwin-universal.dmg`],
])
const redirects = []
for (const dir of ['clients', 'releases']) {
  const src = resolve(input, dir)
  const dst = resolve(output, dir)
  mkdirSync(dst, {recursive:true})
  const copy = name => copyFileSync(resolve(src, name), resolve(dst, name))
  const entries = new Map()
  for (const line of readFileSync(resolve(src,'SHA256SUMS'),'utf8').trimEnd().split(/\r?\n/)) {
    const found = /^([0-9a-f]{64})  ([a-z0-9.-]+)$/.exec(line)
    if (!found || entries.has(found[2])) throw Error('Invalid download index')
    entries.set(found[2],found[1])
  }
  const required = dir === 'clients'
    ? [...aliases.keys(), 'index.html','update-android.json','update-darwin-universal.json','update-windows-amd64.json']
    : '386 amd64 arm armv6 armv7 arm64 loong64 mips mipsle mips64 mips64le ppc64 ppc64le riscv64 s390x'.split(' ').map(a=>'pilothouse-linux-'+a)
  for (const name of required) if (!entries.has(name)) throw Error('Missing '+name)
  for (const [name, sha] of entries) {
    let target
    if (dir === 'releases') {
      if (!required.includes(name)) throw Error('Unexpected server binary '+name)
      target = 'releases/'+version+'/'+name
    } else if (name.startsWith('pilothouse-')) {
      let file = aliases.get(name) || name
      // The optional DMG is packaged separately on macOS. Keep its legacy
      // URL bound to the last verified DMG while the new ZIP is available.
      if (name === 'pilothouse-macos-universal.dmg' && !entries.has(file)) {
        file = [...entries.keys()].find(n => /^pilothouse-\d+\.\d+\.\d+-darwin-universal\.dmg$/.test(n) && entries.get(n) === sha)
      }
      if (!/^pilothouse-(?:setup-)?\d+\.\d+\.\d+[-.][a-z0-9.-]+$/.test(file) || entries.get(file)!==sha) throw Error('Invalid client alias '+name)
      target = 'clients/'+file
    } else {
      if (!required.includes(name)) throw Error('Unexpected metadata '+name)
      const bytes = readFileSync(resolve(src,name))
      if (createHash('sha256').update(bytes).digest('hex') !== sha) throw Error('Digest mismatch '+name)
      if (name.endsWith('.json') && JSON.parse(bytes).version !== appVersion) throw Error('Inconsistent versions')
      copy(name)
      continue
    }
    redirects.push({source:'/'+dir+'/'+name, destination:origin+'/'+target, statusCode:302})
  }
  copy('SHA256SUMS')
  if (dir==='releases') copy('VERSION')
}
if (process.argv.includes('--netlify')) {
  writeFileSync(resolve(output,'_redirects'), redirects.map(r=>r.source+' '+r.destination+' 302').join('\n')+'\n')
} else {
  // EdgeOne accepts at most 100 redirects. Group versioned clients by major
  // version, leaving aliases, update metadata and Linux routes unambiguous.
  const rules = new Map()
  for (const route of redirects) {
    const prefix = route.source.match(/^\/clients\/pilothouse-(?:setup-)?\d+\./)?.[0]
    if (prefix && route.destination === origin + route.source) {
      const source = prefix + '*'
      rules.set(source, {source, destination: origin + prefix + ':splat', statusCode: 302})
    } else {
      rules.set(route.source, route)
    }
  }
  if (rules.size > 100) throw Error('EdgeOne redirect limit exceeded')
  writeFileSync(resolve(output,'edgeone.json'), JSON.stringify({redirects: [...rules.values()]}))
}
console.log('Prepared', redirects.length, 'COS download routes for', version)
