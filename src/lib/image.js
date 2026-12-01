const MAX_EDGE = 1024
const JPEG_QUALITY = 0.8
export function isValidImageData(v) {
  return typeof v === 'string' && v.startsWith('data:image/')
}
export function compressImageFile(file) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type || !file.type.startsWith('image/')) { reject(new Error('请选择一张图片')); return }
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('读取图片失败'))
    reader.onload = () => {
      const img = new Image()
      img.onerror = () => reject(new Error('这张图片打不开，换一张试试'))
      img.onload = () => {
        const scale = Math.min(1, MAX_EDGE / Math.max(img.width, img.height))
        const w = Math.max(1, Math.round(img.width * scale))
        const h = Math.max(1, Math.round(img.height * scale))
        const canvas = document.createElement('canvas')
        canvas.width = w; canvas.height = h
        const ctx = canvas.getContext('2d')
        if (!ctx) { reject(new Error('浏览器不支持图片压缩')); return }
        ctx.drawImage(img, 0, 0, w, h)
        resolve(canvas.toDataURL('image/jpeg', JPEG_QUALITY))
      }
      img.src = String(reader.result)
    }
    reader.readAsDataURL(file)
  })
}
function escAttr(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
}
export function dishImageHTML(dish, cls = 'dish-img') {
  if (dish && isValidImageData(dish.imageData)) {
    return `<img class="${cls}" src="${escAttr(dish.imageData)}" alt="${escAttr(dish.name || '')}" />`
  }
  const ch = (dish && dish.name ? String(dish.name).trim()[0] : '菜') || '菜'
  return `<div class="dish-thumb ${cls}" aria-hidden="true">${escAttr(ch)}</div>`
}