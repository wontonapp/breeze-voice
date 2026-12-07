import { expect, test, type APIRequestContext, type Page } from '@playwright/test'

const KEY = 'e2e-key-1234567890'

function wavFixture(seconds = 3): Buffer {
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
  for (let i = 0; i < frames; i++) buffer.writeInt16LE(Math.round(Math.sin(i / 20) * 3000), 44 + i * 2)
  return buffer
}

async function seedVoice(request: APIRequestContext, name: string): Promise<void> {
  const res = await request.post('/v1/voices', {
    headers: { authorization: `Bearer ${KEY}` },
    multipart: {
      audio: { name: 'ref.wav', mimeType: 'audio/wav', buffer: wavFixture() },
      name,
      ref_text: '这是一段用来做测试的录音。',
      description: '测试声音',
    },
  })
  expect(res.status()).toBe(201)
}

async function signIn(page: Page): Promise<void> {
  await page.goto('/')
  await page.getByPlaceholder('API key').fill(KEY)
  await page.getByRole('button', { name: '进入' }).click()
  await expect(page.getByRole('heading', { name: /选一个声音/ })).toBeVisible()
}

test.beforeAll(async ({ request }) => {
  await seedVoice(request, 'e2e-voice')
})

test('says something and keeps it in history', async ({ page }) => {
  await signIn(page)
  await page.getByRole('button', { name: /测试声音/ }).first().click()
  await page.getByPlaceholder(/写一句话/).fill('晚上好，这是一段测试。')
  await page.getByRole('button', { name: /生成并播放/ }).click()
  await expect(page.getByRole('button', { name: '收起播放器' })).toBeVisible({ timeout: 20_000 })

  await page.getByRole('link', { name: '在历史里' }).click()
  await expect(page.getByText('晚上好，这是一段测试。')).toBeVisible()
  await page.getByRole('button', { name: '播放' }).first().click()
  await page.getByRole('button', { name: '删除' }).first().click()
  await expect(page.getByText('晚上好，这是一段测试。')).toHaveCount(0)
})

test('records a new voice with the fake microphone', async ({ page }, info) => {
  await signIn(page)
  await page.getByRole('link', { name: '声音', exact: true }).click()
  await page.getByRole('button', { name: /新建/ }).click()
  await page.getByRole('button', { name: /开始录音/ }).click()
  await page.getByRole('button', { name: /读完，停止/ }).waitFor()
  await page.waitForTimeout(2500)
  await page.getByRole('button', { name: /读完，停止/ }).click()
  await expect(page.getByLabel('名字')).toBeVisible()
  await page.getByLabel('名字').fill(`recorded-${info.project.name}`)
  await page.getByRole('button', { name: '保存声音' }).click()
  await expect(page.getByText(`recorded-${info.project.name}`)).toBeVisible({ timeout: 20_000 })
})

test('searches, filters and star history', async ({ page }) => {
  await signIn(page)
  await page.getByPlaceholder(/写一句话/).fill('历史筛选测试')
  await page.getByRole('button', { name: /生成并播放/ }).click()
  await expect(page.getByRole('button', { name: '收起播放器' })).toBeVisible({ timeout: 20_000 })

  await page.getByRole('link', { name: '历史', exact: true }).click()
  await page.getByPlaceholder('搜文案或声音').fill('筛选')
  await expect(page.getByText('历史筛选测试').first()).toBeVisible()
  await page.getByRole('button', { name: '标记' }).first().click()
  await page.getByPlaceholder('搜文案或声音').fill('')
  await page.getByRole('combobox').selectOption('clone')
  await expect(page.locator('article').first()).toBeVisible()
  const kinds = await page.locator('article').evaluateAll((articles) =>
    articles.map((article) => article.querySelector('span')?.textContent ?? ''),
  )
  expect(kinds.every((kind) => kind === '克隆' || kind === '朗读')).toBe(true)
})

test('switches the theme and signs out', async ({ page }) => {
  await signIn(page)
  await page.getByRole('button', { name: '外观' }).click()
  await page.getByRole('button', { name: '深色' }).click()
  await expect(page.locator('html')).toHaveClass(/dark/)
  await page.getByRole('link', { name: '设置' }).click()
  await page.getByText('高级', { exact: true }).click()
  await page.getByRole('button', { name: /退出/ }).click()
  await expect(page.getByPlaceholder('API key')).toBeVisible()
})

test('streams over the websocket page', async ({ page }) => {
  await signIn(page)
  await page.getByRole('link', { name: '实时', exact: true }).click()
  await page.getByRole('button', { name: '连接' }).click()
  await expect(page.getByRole('button', { name: '结束' })).toBeVisible()
  await page.getByPlaceholder(/写一句/).fill('实时测试一句。')
  await page.getByRole('button', { name: '送入' }).click()
  await expect(page.getByText(/正在说：实时测试一句/)).toBeVisible({ timeout: 15_000 })
  await page.getByRole('button', { name: '打断' }).click()
  await expect(page.getByText('已打断')).toBeVisible()
})

test('closes an idle live session', async ({ page }) => {
  await signIn(page)
  await page.getByRole('link', { name: '实时', exact: true }).click()
  await page.getByRole('button', { name: '连接' }).click()
  await expect(page.getByRole('button', { name: '结束' })).toBeVisible()
  await page.getByRole('button', { name: '结束' }).click()
  await expect(page.getByRole('button', { name: '连接' })).toBeVisible({ timeout: 10_000 })
})

test('converts a recording', async ({ page }) => {
  await signIn(page)
  await page.getByRole('link', { name: '转换声音' }).click()
  await page.locator('input[type=file]').setInputFiles({
    name: 'source.wav',
    mimeType: 'audio/wav',
    buffer: wavFixture(2),
  })
  await expect(page.getByText('source.wav')).toBeVisible()
  await page.getByRole('button', { name: '开始转换' }).click()
  await expect(page.getByRole('slider', { name: '播放进度' })).toBeVisible({ timeout: 20_000 })
})

test('empty text keeps the button off', async ({ page }) => {
  await signIn(page)
  await expect(page.getByRole('button', { name: /生成并播放/ })).toBeDisabled()
})
