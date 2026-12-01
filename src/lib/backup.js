import { Capacitor } from '@capacitor/core'
import { Filesystem, Directory } from '@capacitor/filesystem'
import { Share } from '@capacitor/share'

export async function exportBackup(payload) {
  const json = JSON.stringify(payload, null, 2)
  const fileName = `wuxiang-backup-${new Date().toISOString().slice(0, 10)}.json`
  if (Capacitor.isNativePlatform()) {
    const written = await Filesystem.writeFile({ path: fileName, data: json, directory: Directory.Cache })
    await Share.share({ title: '无相备份', text: '无相 App 数据备份', url: written.uri, dialogTitle: '分享备份文件' })
    return { mode: 'native', fileName }
  }
  const blob = new Blob([json], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url; a.download = fileName
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
  return { mode: 'web', fileName }
}

export function readImportFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      try { resolve(JSON.parse(String(reader.result))) }
      catch (e) { reject(new Error('这个文件不是有效的 JSON 备份')) }
    }
    reader.onerror = () => reject(new Error('读取文件失败'))
    reader.readAsText(file)
  })
}