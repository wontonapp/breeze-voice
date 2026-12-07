import { mkdir } from 'node:fs/promises'
import path from 'node:path'

import { expect, test, type APIRequestContext, type Page } from '@playwright/test'

const KEY = 'e2e-key-1234567890'

function wav(seconds = 3): Buffer {
  const rate = 24_000
  const frames = rate * seconds
  const buffer = Buffer.alloc(44 + frames * 2)
  buffer.write('RIFF', 0)
  buffer.writeUInt32LE(36 + frames * 2, 4)
  buffer.write('WAVEfmt ', 8)
  buffer.writeUInt32LE(16, 16)
  buffer.writeUInt16LE(1, 20)
  buffer.writeUInt16LE(1, 22)
  buffer.writeUInt32LE(rate, 24)
  buffer.writeUInt32LE(rate * 2, 28)
  buffer.writeUInt16LE(2, 32)
  buffer.writeUInt16LE(16, 34)
  buffer.write('data', 36)
  buffer.writeUInt32LE(frames * 2, 40)
  return buffer
}
const dir = path.resolve(process.env.SHOTS_DIR ?? '../../docs/screenshots')

async function signIn(page: Page): Promise<void> {
  await page.goto('/')
  await page.getByPlaceholder('API key').fill(KEY)
  await page.getByRole('button', { name: '进入' }).click()
  await expect(page.getByRole('heading', { name: /选一个声音/ })).toBeVisible()
}

async function shot(page: Page, name: string): Promise<void> {
  await mkdir(dir, { recursive: true })
  await page.mouse.move(1, 1)
  await page.waitForTimeout(80)
  await page.screenshot({ path: path.join(dir, `${name}.png`), fullPage: true })
}

test.beforeAll(async ({ request }: { request: APIRequestContext }) => {
  await mkdir(dir, { recursive: true })
  await request.post('/v1/voices', {
    headers: { authorization: `Bearer ${KEY}` },
    multipart: {
      audio: { name: 'ref.wav', mimeType: 'audio/wav', buffer: wav() },
      name: 'quiet-daily',
      ref_text: '这是一段日常说话的录音。',
      description: '日常说话，放松一点',
    },
  })
})

test('capture', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile-light', '文件名固定，只存一份')

  await signIn(page)
  await page.getByRole('button', { name: /新闻播报/ }).first().click()
  await page.getByPlaceholder(/写一句话/).fill('晚上好呀。今天过得怎么样？要不要一起出去走走，顺便买点热的东西喝。')
  await shot(page, 'home-light')
  await page.getByRole('button', { name: '外观' }).click()
  await page.getByRole('button', { name: '深色' }).click()
  await page.waitForTimeout(400)
  await shot(page, 'home-dark')

  await page.getByRole('link', { name: '声音', exact: true }).click()
  await shot(page, 'voices-dark')
  await page.getByRole('button', { name: /新建/ }).click()
  await shot(page, 'record-dark')

  await page.getByRole('link', { name: '创作' }).click()
  await page.getByRole('button', { name: /生成并播放/ }).click()
  await expect(page.getByRole('button', { name: '收起播放器' })).toBeVisible({ timeout: 30_000 })
  await page.getByRole('link', { name: '历史', exact: true }).click()
  await expect(page.getByText(/晚上好呀/).first()).toBeVisible()
  await shot(page, 'history-dark')
  await page.getByRole('button', { name: '收起播放器' }).click()

  await page.getByRole('link', { name: '设置' }).click()
  await page.waitForTimeout(300)
  await shot(page, 'settings-dark')
  await page.getByText('高级', { exact: true }).click()
  await shot(page, 'settings-advanced-dark')
  await page.getByText('高级', { exact: true }).click()
  await page.getByRole('link', { name: /关于与许可/ }).click()
  await shot(page, 'about-dark')
  await page.getByRole('link', { name: '返回' }).click()

  await page.setViewportSize({ width: 1280, height: 900 })
  await page.getByRole('link', { name: '创作' }).click()
  await page.waitForTimeout(400)
  await shot(page, 'home-desktop-dark')
  await page.getByRole('button', { name: '外观' }).click()
  await page.getByRole('button', { name: '浅色' }).click()
  await page.waitForTimeout(400)
  await shot(page, 'home-desktop-light')
})
