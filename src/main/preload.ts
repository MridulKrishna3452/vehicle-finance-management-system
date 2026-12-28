import { contextBridge, ipcRenderer } from 'electron'

// Only a single generic call is exposed; the main process whitelists channels.
contextBridge.exposeInMainWorld('api', {
  call: (channel: string, payload?: unknown) => ipcRenderer.invoke('api', channel, payload),
})
