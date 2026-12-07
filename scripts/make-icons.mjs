// Renders public/icon.svg into the PNG sizes the manifest and iOS want.
import { readFile } from 'node:fs/promises'
import path from 'node:path'

import { chromium } from '@playwright/test'

const root = path.resolve(import.meta.dirname, '..')
const svg = await readFile(path.join(root, 'apps/web/public/icon.svg'), 'utf8')
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 512, height: 512 } })
await page.setContent(
  `<style>html,body{margin:0;background:transparent}svg{display:block;width:100vw;height:100vh}</style>${svg}`,
)
for (const [file, size] of [
  ['icon-512.png', 512],
  ['icon-192.png', 192],
  ['apple-touch-icon.png', 180],
]) {
  await page.setViewportSize({ width: size, height: size })
  await page.screenshot({ path: path.join(root, 'apps/web/public', file), omitBackground: true })
}
await browser.close()
console.log('icons written')
