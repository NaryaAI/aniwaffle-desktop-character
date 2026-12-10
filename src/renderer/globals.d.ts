// window.api comes from src/preload.cts.
import type { Api } from '../shared/ipc.ts'

declare global {
  interface Window { api: Api }
}
