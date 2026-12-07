import { useState } from 'react'

import { ApiError, speak } from '@/lib/api'
import { useToast } from '@/components/toast'
import type { Voice } from '@breeze/shared'

/** Plays a fixed sample in one voice; one preview at a time. */
export function useVoicePreview() {
  const toast = useToast()
  const [playing, setPlaying] = useState<string | null>(null)
  const preview = async (voice: Voice) => {
    if (playing) return
    setPlaying(voice.id)
    try {
      const { blob } = await speak({ input: '你好，这是我的声音。', voice: voice.id, responseFormat: 'wav', preview: true })
      const url = URL.createObjectURL(blob)
      const audio = new Audio(url)
      audio.onended = () => {
        URL.revokeObjectURL(url)
        setPlaying(null)
      }
      audio.onerror = () => setPlaying(null)
      await audio.play()
    } catch (error) {
      setPlaying(null)
      toast.show(error instanceof ApiError ? error.message : '试听失败', 'error')
    }
  }
  return { playing, preview }
}
