// The only bridge between the pages and the main process. Keys travel page -> main, never back.
// Sandboxed preloads must be CommonJS, hence .cts and require().
import type { Api, FromPage, Invoke, ToPage } from './shared/ipc.ts'

const { contextBridge, ipcRenderer } = require('electron') as typeof import('electron')

// The channels let through. Each list must name every channel of its kind in ipc.ts (the Record type checks it), and
// the pages can only use those (window.api is typed), so no channel is dropped here by mistake.
const SEND: Record<keyof FromPage, true> = { ready: true, mic: true, ptt: true, say: true, typing: true, played: true, spoken: true, mode: true, 'open-settings': true, 'drag-start': true, drag: true, pass: true, quit: true }
const INVOKE: Record<keyof Invoke, true> = { 'mic-access': true, 'settings:get': true, 'settings:save': true, 'voices:list': true, 'language:set': true }
const ON: Record<keyof ToPage, true> = { status: true, 'audio:frame': true, 'audio:flush': true, 'audio:clear': true, 'audio:pause': true, 'audio:resume': true, 'agent:text': true, 'agent:flush': true, 'agent:state': true, 'agent:error': true, 'user:state': true, 'user:text': true, 'ptt:toggle': true }

const allowed = (list: object, channel: unknown) => typeof channel === 'string' && Object.hasOwn(list, channel)

const api: Api = {
  send: (channel, ...args) => { if (allowed(SEND, channel)) ipcRenderer.send(channel, ...args) },
  invoke: (channel, ...args) => (allowed(INVOKE, channel) ? ipcRenderer.invoke(channel, ...args) : Promise.reject(new Error(channel))),
  on: (channel, fn) => { if (allowed(ON, channel)) ipcRenderer.on(channel, (_event, payload) => fn(payload)) },
}

contextBridge.exposeInMainWorld('api', api)
