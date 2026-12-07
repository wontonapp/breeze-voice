import { constants } from 'node:fs'
import { copyFile, mkdir, readdir } from 'node:fs/promises'
import path from 'node:path'

/** Copies shipped `.breeze` presets into the voices folder unless one is already there. */
export async function seedPresets(voicesDir: string, presetsDir: string): Promise<string[]> {
  await mkdir(voicesDir, { recursive: true })
  const names = (await readdir(presetsDir).catch(() => [] as string[])).filter((name) => name.endsWith('.breeze'))
  const copied: string[] = []
  for (const name of names) {
    if (!/^[A-Za-z0-9_-]+\.breeze$/.test(name)) continue
    const target = path.join(voicesDir, name)
    try {
      await copyFile(path.join(presetsDir, name), target, constants.COPYFILE_EXCL)
      copied.push(name.slice(0, -7))
    } catch {
      /* 已有同名文件就保留用户的 */
    }
  }
  return copied
}
