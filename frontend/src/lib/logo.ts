// Business logo: shrunk in the browser to a small PNG data URL so it is cheap to store (on the
// server for the online app, on the computer for the offline edition) and prints on a thermal
// receipt, an A4 invoice and the on-screen preview.

export const LOGO_MAX_CHARS = 60_000 // same limit as the server

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => { URL.revokeObjectURL(url); resolve(img) }
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That file is not an image we can read.')) }
    img.src = url
  })
}

/** Draw the image on white, at most `maxW` x `maxH`, as a greyscale PNG data URL. */
function render(img: HTMLImageElement, maxW: number, maxH: number): string {
  const scale = Math.min(1, maxW / img.width, maxH / img.height)
  const w = Math.max(1, Math.round(img.width * scale))
  const h = Math.max(1, Math.round(img.height * scale))
  const c = document.createElement('canvas')
  c.width = w; c.height = h
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, w, h)
  ctx.drawImage(img, 0, 0, w, h)
  // Greyscale: a thermal printer only prints black and white, and it makes the file smaller.
  const d = ctx.getImageData(0, 0, w, h)
  for (let i = 0; i < d.data.length; i += 4) {
    const g = Math.round(d.data[i] * 0.299 + d.data[i + 1] * 0.587 + d.data[i + 2] * 0.114)
    d.data[i] = d.data[i + 1] = d.data[i + 2] = g
  }
  ctx.putImageData(d, 0, 0)
  return c.toDataURL('image/png')
}

export async function fileToLogo(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error('Choose a PNG or JPG picture.')
  const img = await loadImage(file)
  for (const [w, h] of [[384, 160], [288, 120], [192, 80]]) {
    const url = render(img, w, h)
    if (url.length <= LOGO_MAX_CHARS) return url
  }
  throw new Error('That picture is too detailed. Try a simpler logo.')
}
