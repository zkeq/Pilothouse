import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

export const notes = JSON.parse(readFileSync(new URL('release-notes.json', import.meta.url), 'utf8'))
const repos = {
  github: 'https://github.com/zkeq/Pilothouse/releases',
  cnb: 'https://cnb.cool/onmicrosoft/Pilothouse/-/releases',
}
const architectures = 'amd64 arm64 386 arm armv6 armv7 loong64 mips mipsle mips64 mips64le ppc64 ppc64le riscv64 s390x'.split(' ')
const bulletList = rows => rows.map(s => '- ' + s).join('\n')

// Keep tag builds automatic when hand-written notes have not been added yet.
function fromGit() {
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore','pipe','ignore'] }).trim()
  let range = ['-1']
  try {
    const previous = git('describe', '--tags', '--abbrev=0', '--match=v[0-9]*.[0-9]*.[0-9]*', 'HEAD^')
    range = [previous + '..HEAD']
  } catch { /* First release or shallow checkout. */ }
  const changes = (path, fallback) => {
    const text = git('log', ...range, '--no-merges', '--format=%s', '--', path, 'web')
    return text ? [...new Set(text.split('\n'))].slice(0, 6) : [fallback]
  }
  return {
    title: git('log', '-1', '--format=%s').slice(0, 64),
    server: changes('server', '同步发布 Linux 服务端与内置 Web 看板。'),
    client: changes('clients', '同步发布 Windows、macOS 和 Android 客户端。'),
  }
}

export function render(platform, tag, files, clientFiles = files) {
  if (!Object.hasOwn(repos, platform) || !/^v\d+\.\d+\.\d+$/.test(tag)) throw Error('Invalid release target')
  const entry = notes[tag] ?? fromGit()
  const client = entry.clientTag || tag
  const version = client.slice(1)
  const link = (label, file, ref = tag) => '[' + label + '](' + repos[platform] + '/download/' + ref + '/' + file + ')'
  const arch = architectures.filter(a => files.includes('pilothouse-linux-' + a))
  const serverLink = a => link(a, 'pilothouse-linux-' + a)
  const groups = [
    ['Intel / AMD', ['amd64', '386']],
    ['ARM', ['arm64', 'armv7', 'armv6', 'arm']],
    ['龙芯 / RISC-V', ['loong64', 'riscv64']],
    ['MIPS', ['mips', 'mipsle', 'mips64', 'mips64le']],
    ['IBM', ['ppc64', 'ppc64le', 's390x']],
  ].map(([name, list]) => [name, list.filter(a => arch.includes(a)).map(serverLink).join(' · ')])
  const table = (header, rows) => ['| ' + header + ' | 下载 |', '| --- | --- |',
    ...rows.filter(([, links]) => links).map(([name, links]) => '| ' + name + ' | ' + links + ' |')].join('\n')
  const clientLink = (label, file) => clientFiles.includes(file) ? link(label, file, client) : null
  const mac = 'pilothouse-' + version + '-darwin-universal'
  const apk = 'pilothouse-' + version
  const downloads = [
    ['Windows · x64', clientLink('EXE 安装程序', 'pilothouse-setup-' + version + '-amd64.exe')],
    ['macOS · Apple 芯片 / Intel', [clientLink('DMG', mac + '.dmg'), clientLink('ZIP', mac + '.zip')].filter(Boolean).join(' · ')],
    ['Android', clientLink('APK 安装包', apk + '.apk') ||
      (clientFiles.includes(apk + '-unsigned.apk') && '仅有未签名构建，请使用[最新客户端](https://server.dev-tool.cool/clients/)')],
  ].filter(([, value]) => value)
  const title = 'Pilothouse ' + tag + ' · ' + entry.title + (client === tag ? '（服务端 + 客户端）' : '（服务端）')
  const body = [
    '**服务端 ' + tag + '**　/　**客户端 ' + client + '**' + (client !== tag ? '　·　本次仅更新服务端' : ''),
    '## 🖥️ 服务端 ' + tag,
    bulletList(entry.server),
    '### Linux 下载 · 内置 Web 看板',
    arch.length ? table('处理器架构', groups) : '此版本暂未提供 Linux 安装包。',
    '安装最新稳定版（Linux / systemd）\n\n```bash\ncurl -fsSL https://server.dev-tool.cool/install.sh | sudo bash\n```',
    '## 📱 客户端 ' + client,
    bulletList(entry.client),
    '### 客户端下载',
    downloads.length ? table('平台', downloads)
      : '[查看客户端安装包](https://server.dev-tool.cool/clients/)',
    'iPhone / iPad　[加入 TestFlight](https://testflight.apple.com/join/T81B5MzK) · 测试版独立更新',
    '---',
    [files.includes('SHA256SUMS') && link(client === tag ? '校验文件' : '服务端校验文件', 'SHA256SUMS'),
      client !== tag && clientFiles.includes('SHA256SUMS') && link('客户端校验文件', 'SHA256SUMS', client),
      '[使用指南](https://github.com/zkeq/Pilothouse/blob/main/docs/guide.md)'].filter(Boolean).join('　·　'),
  ].filter(Boolean).join('\n\n')
  return { name: title, body }
}

const targets = ['android', 'darwin-universal', 'windows-amd64']
export function requiredAssets(tag) {
  const version = tag.slice(1)
  return [
    'LICENSE', 'VERSION', 'SHA256SUMS', 'install.sh', 'upgrade.sh', 'install-agent.sh',
    ...architectures.map(a => 'pilothouse-linux-' + a),
    ...targets.map(t => 'update-' + t + '.json'),
    ...targets.slice(1).map(t => 'pilothouse-' + version + '-' + t + '.tar.gz'),
    'pilothouse-setup-' + version + '-amd64.exe', 'pilothouse-' + version + '-darwin-universal.zip',
    'pilothouse-' + version + '.apk',
  ]
}

// A stable release must carry one matching set of server and signed client assets.
export function validateBuild(tag, files, read) {
  const version = tag.slice(1)
  if (notes[tag]?.clientTag) throw Error('Historical server-only tag: ' + tag)
  for (const file of requiredAssets(tag)) if (!files.includes(file)) throw Error('Missing ' + file)
  if (!read('VERSION').trim().startsWith(version + '-')) throw Error('Wrong server version')
  for (const target of targets) {
    if (JSON.parse(read('update-' + target + '.json')).version !== version) throw Error('Wrong version for ' + target)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , platform, tag] = process.argv
  if (platform === 'prepare') {
    const entry = notes[tag] ?? fromGit()
    if (!entry || entry.clientTag || !entry.title || !entry.server?.length || !entry.client?.length)
      throw Error('Add a title, server and client notes to scripts/release-notes.json for ' + tag)
    writeFileSync('client-notes.txt', entry.client.join('\n'))
  } else {
    const files = readdirSync('release')
    validateBuild(tag, files, file => readFileSync('release/' + file, 'utf8'))
    const result = render(platform, tag, files)
    writeFileSync('release-title.txt', result.name)
    writeFileSync('release-notes.md', result.body)
  }
}
