import { reactive } from 'vue'

interface AudioAuditionState {
  path: string
  playing: boolean
  currentTime: number
  duration: number
  error: boolean
}

const state = reactive<AudioAuditionState>({
  path: '',
  playing: false,
  currentTime: 0,
  duration: 0,
  error: false
})

let audioEl: HTMLAudioElement | null = null

function ensureAudio(): HTMLAudioElement | null {
  if (typeof Audio === 'undefined') return null
  if (audioEl) return audioEl
  const el = new Audio()
  el.preload = 'metadata'
  el.addEventListener('timeupdate', () => {
    state.currentTime = Number.isFinite(el.currentTime) ? el.currentTime : 0
  })
  el.addEventListener('loadedmetadata', () => {
    state.duration = Number.isFinite(el.duration) ? el.duration : 0
  })
  el.addEventListener('play', () => {
    state.playing = true
    state.error = false
  })
  el.addEventListener('pause', () => {
    state.playing = false
  })
  el.addEventListener('ended', () => {
    state.playing = false
    state.currentTime = 0
  })
  el.addEventListener('error', () => {
    state.playing = false
    state.error = true
  })
  audioEl = el
  return el
}

export const audioAudition = {
  state,
  toggle(path: string, url: string) {
    const el = ensureAudio()
    if (!el) return
    if (state.path === path && state.playing) {
      el.pause()
      return
    }
    if (state.path !== path) {
      el.pause()
      state.path = path
      state.currentTime = 0
      state.duration = 0
      state.error = false
      el.src = url
    }
    void el.play().catch(() => {
      state.playing = false
      state.error = true
    })
  },
  stop() {
    if (audioEl) {
      audioEl.pause()
      audioEl.currentTime = 0
    }
    state.playing = false
    state.path = ''
    state.currentTime = 0
    state.duration = 0
    state.error = false
  }
}
