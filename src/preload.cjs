// The only bridge between the pages and the main process. Keys travel page -> main, never back.
const { contextBridge, ipcRenderer } = require('electron')

const SEND = ['ready', 'mic', 'ptt', 'say', 'typing', 'played', 'spoken', 'mode', 'open-settings', 'drag-start', 'drag', 'pass']
const INVOKE = ['mic-access', 'settings:get', 'settings:save', 'voices:list', 'language:set']
const ON = ['status', 'audio:frame', 'audio:flush', 'audio:clear', 'audio:pause', 'audio:resume', 'agent:text', 'agent:flush', 'agent:state', 'agent:error', 'user:state', 'user:text', 'ptt:toggle']

contextBridge.exposeInMainWorld('api', {
  send: (channel, ...args) => SEND.includes(channel) && ipcRenderer.send(channel, ...args),
  invoke: (channel, ...args) => (INVOKE.includes(channel) ? ipcRenderer.invoke(channel, ...args) : Promise.reject(new Error(channel))),
  on: (channel, fn) => ON.includes(channel) && ipcRenderer.on(channel, (_event, payload) => fn(payload)),
})
