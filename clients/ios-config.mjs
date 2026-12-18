import { readFile, writeFile } from 'node:fs/promises'

// Capacitor copies the shared (Android) appId into each native project.
// Keep the iOS runtime config aligned with the existing Xcode target.
if (process.env.CAPACITOR_PLATFORM_NAME === 'ios') {
  const project = await readFile('ios/App/App.xcodeproj/project.pbxproj', 'utf8')
  const ids = new Set(Array.from(project.matchAll(/PRODUCT_BUNDLE_IDENTIFIER = "?([\w.-]+)"?;/g), m => m[1]))
  if (ids.size !== 1) throw new Error('Expected one consistent iOS bundle identifier')
  const file = 'ios/App/App/capacitor.config.json'
  const config = JSON.parse(await readFile(file, 'utf8'))
  config.appId = [...ids][0]
  await writeFile(file, JSON.stringify(config, null, 2) + '\n')
}
