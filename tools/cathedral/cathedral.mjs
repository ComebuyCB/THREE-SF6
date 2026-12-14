// 程式產生「中世紀大教堂」場景（暗色風化哥德風）→ GLB（含程式產生的貼圖、點光源）
// 輸出的模型：src/model/background/medieval_cathedral.glb（main.js 的「中世紀大教堂」場景）
// 座標：公尺、+y 往上；原點 = 教堂正面前的石板廣場，鏡頭在 +z 那側往 -z 看教堂正面
//
// 第一次用：在這個資料夾執行 npm install（three、three-mesh-bvh）
// 產生模型：node cathedral.mjs ../../src/model/background/medieval_cathedral.glb
// 檢查工具（不輸出模型）：
//   WALKTEST=1 node cathedral.mjs   → 模擬遊戲的碰撞，檢查大門口走不走得過去
//   FLOOR="12,10;6,-50" node cathedral.mjs   → 量這些點（x,z）的地板高度（放營火等物件用）
import fs from 'node:fs'
import zlib from 'node:zlib'
import * as THREE from 'three'
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js'

// ================= Node 環境補丁（GLTFExporter 輸出貼圖、組 GLB 用） =================
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
const crc32 = buf => {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(td))
  return Buffer.concat([len, td, crc])
}
/** RGBA → PNG（沒有透明就存 RGB；每行用 Sub 濾波，壓縮比較好） */
function encodePNG(w, h, rgba) {
  let hasAlpha = false
  for (let i = 3; i < rgba.length; i += 4) if (rgba[i] < 255) { hasAlpha = true; break }
  const bpp = hasAlpha ? 4 : 3
  const stride = w * bpp + 1
  const raw = Buffer.alloc(stride * h)
  for (let y = 0; y < h; y++) {
    raw[y * stride] = 1
    for (let x = 0; x < w; x++) {
      for (let c = 0; c < bpp; c++) {
        const v = rgba[(y * w + x) * 4 + c]
        const left = x ? rgba[(y * w + x - 1) * 4 + c] : 0
        raw[y * stride + 1 + x * bpp + c] = (v - left) & 0xff
      }
    }
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8
  ihdr[9] = hasAlpha ? 6 : 2
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}
globalThis.FileReader = class {
  readAsArrayBuffer(blob) {
    blob.arrayBuffer().then(buf => {
      this.result = buf
      this.onloadend?.()
      this.onload?.({ target: this })
    })
  }
}
globalThis.ImageData = class {
  constructor(data, width, height) {
    Object.assign(this, { data, width, height })
  }
}
globalThis.OffscreenCanvas = class {
  constructor(w, h) {
    this.width = w
    this.height = h
  }
  getContext() {
    const canvas = this
    return (this.ctx ??= { translate() {}, scale() {}, drawImage() {}, putImageData(img) { canvas.img = img } })
  }
  convertToBlob() {
    const { data, width, height } = this.img
    return Promise.resolve(new Blob([encodePNG(width, height, data)], { type: 'image/png' }))
  }
}

// ================= 亂數、雜訊 =================
let seed = 20261214
const rnd = () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const range = (a, b) => a + (b - a) * rnd()
const pick = arr => arr[Math.floor(rnd() * arr.length)]
const clamp01 = v => Math.min(1, Math.max(0, v))
const smooth = (a, b, v) => {
  const t = clamp01((v - a) / (b - a))
  return t * t * (3 - 2 * t)
}
const lerp = (a, b, t) => a + (b - a) * t
const ihash = (x, y, z, s) => {
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1) ^ Math.imul(z | 0, 0x1b873593) ^ Math.imul(s | 0, 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d)
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39)
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296
}
const fade = t => t * t * (3 - 2 * t)
/** 可循環的 2D 數值雜訊：x 週期 px、y 週期 py（格數） */
function vnoise2(x, y, px, py, s) {
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  const fx = fade(x - xi)
  const fy = fade(y - yi)
  const wx = v => ((v % px) + px) % px
  const wy = v => ((v % py) + py) % py
  const a = ihash(wx(xi), wy(yi), 0, s)
  const b = ihash(wx(xi + 1), wy(yi), 0, s)
  const c = ihash(wx(xi), wy(yi + 1), 0, s)
  const d = ihash(wx(xi + 1), wy(yi + 1), 0, s)
  return lerp(lerp(a, b, fx), lerp(c, d, fx), fy)
}
/** 可循環的 fbm：u、v 0 ~ 1，基本格數 fx × fy */
function fbm(u, v, fx, fy, oct = 4, s = 0) {
  let sum = 0
  let amp = 0.5
  let norm = 0
  for (let o = 0; o < oct; o++) {
    sum += amp * vnoise2(u * fx, v * fy, fx, fy, s + o * 31)
    norm += amp
    fx *= 2
    fy *= 2
    amp *= 0.5
  }
  return sum / norm
}
function vnoise3(x, y, z, s) {
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  const zi = Math.floor(z)
  const fx = fade(x - xi)
  const fy = fade(y - yi)
  const fz = fade(z - zi)
  const h = (i, j, k) => ihash(xi + i, yi + j, zi + k, s)
  const x00 = lerp(h(0, 0, 0), h(1, 0, 0), fx)
  const x10 = lerp(h(0, 1, 0), h(1, 1, 0), fx)
  const x01 = lerp(h(0, 0, 1), h(1, 0, 1), fx)
  const x11 = lerp(h(0, 1, 1), h(1, 1, 1), fx)
  return lerp(lerp(x00, x10, fy), lerp(x01, x11, fy), fz)
}

// ================= 程式產生的貼圖 =================
/**
 * fn(u, v, px, py) → [r, g, b, a, height]（0 ~ 1）
 * normal = 法線貼圖強度（由 height 算）；沒給 = 不產生
 */
function genTex(w, h, fn, { normal = 0, isColor = true, clampV = false } = {}) {
  const data = new Uint8Array(w * h * 4)
  const height = new Float32Array(w * h)
  for (let py = 0; py < h; py++) {
    for (let px = 0; px < w; px++) {
      const [r, g, b, a = 1, ht = 0] = fn(px / w, py / h, px, py)
      const i = (py * w + px) * 4
      data[i] = clamp01(r) * 255
      data[i + 1] = clamp01(g) * 255
      data[i + 2] = clamp01(b) * 255
      data[i + 3] = clamp01(a) * 255
      height[py * w + px] = ht
    }
  }
  const make = (arr, srgb) => {
    const t = new THREE.DataTexture(arr, w, h, THREE.RGBAFormat)
    t.wrapS = THREE.RepeatWrapping
    t.wrapT = clampV ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace
    t.needsUpdate = true
    return t
  }
  const out = { color: make(data, isColor) }
  if (normal) {
    const nd = new Uint8Array(w * h * 4)
    const H = (x, y) => height[((y + h) % h) * w + ((x + w) % w)]
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const dx = (H(x + 1, y) - H(x - 1, y)) * normal
        const dy = (H(x, y + 1) - H(x, y - 1)) * normal
        const len = Math.hypot(dx, dy, 1)
        const i = (y * w + x) * 4
        nd[i] = (-dx / len * 0.5 + 0.5) * 255
        nd[i + 1] = (-dy / len * 0.5 + 0.5) * 255
        nd[i + 2] = (1 / len * 0.5 + 0.5) * 255
        nd[i + 3] = 255
      }
    }
    out.normal = make(nd, false)
  }
  return out
}

/** 一排一排的磚塊配置（可水平循環）：回傳 (x 0~1, row) → { idx, d（到邊的像素距離）} */
function brickRows(rows, W, minLen, maxLen, s) {
  return Array.from({ length: rows }, (_, r) => {
    const lens = []
    let sum = 0
    while (sum < W) {
      const l = lerp(minLen, maxLen, ihash(r, lens.length, 3, s))
      lens.push(l)
      sum += l
    }
    const k = W / sum
    const starts = []
    let acc = 0
    lens.forEach(l => {
      starts.push(acc)
      acc += l * k
    })
    return { starts, ends: starts.map((st, i) => (i + 1 < starts.length ? starts[i + 1] : W)), offset: ihash(r, 99, 1, s) * W }
  })
}
function brickAt(layout, W, px, row) {
  const { starts, ends, offset } = layout[row]
  const x = (px + offset) % W
  let i = starts.length - 1
  while (i > 0 && starts[i] > x) i--
  return { idx: i, dx: Math.min(x - starts[i], ends[i] - x) }
}

console.time('貼圖')
const TEX = {}
// 石磚牆：1024 px = 4 公尺見方，8 層、每層 0.5 公尺
{
  const W = 1024
  const rows = 8
  const rh = W / rows
  const layout = brickRows(rows, W, 150, 380, 7)
  TEX.stone = genTex(W, W, (u, v, px, py) => {
    const row = Math.floor(py / rh)
    const ly = py - row * rh
    const { idx, dx } = brickAt(layout, W, px, row)
    const d = Math.min(dx, ly, rh - ly)
    const tone = ihash(row, idx, 1, 7)
    const warm = (ihash(row, idx, 2, 7) - 0.5) * 0.1
    const n1 = fbm(u, v, 16, 16, 4, 3)
    const n2 = fbm(u, v, 64, 64, 2, 5)
    const stain = fbm(u, v, 4, 4, 3, 9)
    if (d < 3.5) {
      const m = 0.36 + n2 * 0.1
      return [m, m, m * 0.95, 1, 0.05 + n2 * 0.05]
    }
    const chip = d < 12 && n1 < 0.36
    let ht = 0.55 + 0.35 * smooth(0, 10, d) + (n1 - 0.5) * 0.3 + (n2 - 0.5) * 0.12 - (chip ? 0.25 : 0)
    let c = (0.66 + 0.26 * tone) * (0.82 + 0.36 * (n1 - 0.5) + 0.12 * (n2 - 0.5)) * (0.78 + 0.4 * stain)
    if (d < 5) c *= 0.86
    if (chip) c *= 0.8
    return [c * (1 + warm), c, c * (1 - warm), 1, ht]
  }, { normal: 6 })
}
// 石面（雕刻、石板）：512 px = 1 公尺
TEX.rough = genTex(512, 512, (u, v) => {
  const n1 = fbm(u, v, 8, 8, 5, 21)
  const n2 = fbm(u, v, 48, 48, 2, 22)
  const crack = Math.abs(fbm(u, v, 3, 3, 4, 23) - 0.5) < 0.008
  const pit = n2 > 0.78
  let c = 0.7 + (n1 - 0.5) * 0.45 + (n2 - 0.5) * 0.15
  let ht = n1 * 0.7 + n2 * 0.3
  if (pit) { c *= 0.72; ht -= 0.25 }
  if (crack) { c *= 0.45; ht -= 0.4 }
  return [c, c * 0.98, c * 0.94, 1, ht]
}, { normal: 3 })
// 地面（草地）：512 px = 4 公尺；細碎的草葉紋，大範圍的顏色變化交給頂點色（不會一格一格重複）
TEX.ground = genTex(512, 512, (u, v) => {
  const speck = fbm(u, v, 128, 128, 2, 32)
  const mid = fbm(u, v, 16, 16, 3, 31)
  const k = 0.7 + 0.35 * speck + 0.15 * (mid - 0.5)
  return [0.82 * k, 0.9 * k, 0.7 * k, 1, speck * 0.8 + mid * 0.2]
}, { normal: 2 })
// 石板瓦：512 px = 2 公尺，16 排
{
  const W = 512
  const rows = 16
  const rh = W / rows
  const layout = brickRows(rows, W, 34, 60, 41)
  TEX.slate = genTex(W, W, (u, v, px, py) => {
    const row = Math.floor(py / rh)
    const ly = py - row * rh
    const { idx, dx } = brickAt(layout, W, px, row)
    const tone = ihash(row, idx, 1, 41)
    const n = fbm(u, v, 32, 32, 3, 42)
    if (dx < 1.5 || ly < 1.2) return [0.08, 0.09, 0.1, 1, 0]
    const c = (0.42 + 0.3 * tone) * (0.85 + 0.3 * (n - 0.5))
    const lichen = smooth(0.62, 0.75, fbm(u, v, 6, 6, 3, 43)) * 0.5
    return [lerp(c * 0.86, 0.5, lichen), lerp(c * 0.92, 0.52, lichen), lerp(c, 0.32, lichen), 1, 0.3 + 0.7 * (1 - ly / rh) + n * 0.1]
  }, { normal: 4 })
}
// 木頭：512 px = 1.5 公尺，木板沿 u 方向
TEX.wood = genTex(512, 512, (u, v, px, py) => {
  const plank = Math.floor(py / 64)
  const ly = py % 64
  const joint = (px / 512 + ihash(plank, 0, 0, 51)) % 1
  const grain = fbm(u, v, 2, 64, 4, 52 + plank)
  const tone = ihash(plank, 1, 0, 51)
  if (ly < 2 || joint < 0.004) return [0.08, 0.05, 0.03, 1, 0]
  const c = (0.55 + 0.25 * tone) * (0.65 + 0.6 * grain)
  return [c * 0.62, c * 0.44, c * 0.3, 1, 0.5 + grain * 0.5]
}, { normal: 2 })
// 雕像的石頭（帶淡淡的紋路、坑洞）：512 px = 1 公尺
TEX.statue = genTex(512, 512, (u, v) => {
  const t = fbm(u, v, 4, 4, 4, 61)
  const vein = Math.pow(Math.abs(Math.sin((u * 3 + v * 2 + t * 3) * Math.PI)), 0.25)
  const n = fbm(u, v, 64, 64, 2, 62)
  const pit = n > 0.8
  let c = (0.72 + 0.18 * vein) * (0.9 + 0.2 * (n - 0.5))
  if (pit) c *= 0.75
  return [c, c * 0.99, c * 0.95, 1, vein * 0.3 + n * 0.5 - (pit ? 0.3 : 0)]
}, { normal: 2 })
// 彩繪玻璃（尖拱窗）：256 × 512，菱形窗格，暖色為主，中間一個圓形紋章
{
  const PAL = [[1, 0.62, 0.2], [1, 0.62, 0.2], [1, 0.62, 0.2], [0.95, 0.38, 0.1], [0.95, 0.38, 0.1], [0.72, 0.1, 0.07], [0.18, 0.28, 0.7], [1, 0.84, 0.5]]
  TEX.glass = genTex(256, 512, (u, v, px, py) => {
    const streak = fbm(u, v, 4, 8, 3, 71)
    const cx = (u - 0.5) * 256
    const cy = (v - 0.62) * 512
    const r = Math.hypot(cx, cy)
    let col
    if (r < 70) {
      if (Math.abs(r - 70) < 3 || Math.abs(r - 30) < 2.5) return [0.04, 0.03, 0.03]
      const seg = Math.floor(((Math.atan2(cy, cx) + Math.PI) / (Math.PI * 2)) * (r < 30 ? 1 : 8))
      const segA = ((Math.atan2(cy, cx) + Math.PI) / (Math.PI * 2)) * 8
      if (r >= 30 && Math.abs(segA - Math.round(segA)) * (Math.PI * 2 / 8) * r < 1.6) return [0.04, 0.03, 0.03]
      col = r < 30 ? [1, 0.85, 0.45] : seg % 2 ? [0.75, 0.12, 0.08] : [0.2, 0.3, 0.72]
    } else {
      // 菱形格：座標轉 45 度
      const a = (px + py * 0.5) / 36
      const b = (px - py * 0.5) / 36
      const fa = a - Math.floor(a)
      const fb = b - Math.floor(b)
      if (fa < 0.06 || fb < 0.06) return [0.04, 0.03, 0.03]
      col = PAL[Math.floor(ihash(Math.floor(a), Math.floor(b), 0, 72) * PAL.length)]
    }
    const k = 0.75 + 0.45 * streak
    return [col[0] * k, col[1] * k, col[2] * k]
  })
  // 玫瑰窗：512 × 512，同心圓 + 放射花瓣
  TEX.rose = genTex(512, 512, (u, v) => {
    const cx = (u - 0.5) * 2
    const cy = (v - 0.5) * 2
    const r = Math.hypot(cx, cy)
    const a = (Math.atan2(cy, cx) + Math.PI) / (Math.PI * 2)
    const streak = fbm(u, v, 8, 8, 3, 73)
    const k = 0.75 + 0.45 * streak
    const lead = [0.04, 0.03, 0.03]
    if (r > 0.98) return lead
    const rings = [0.2, 0.45, 0.72]
    if (rings.some(rr => Math.abs(r - rr) < 0.012)) return lead
    const ringIdx = rings.filter(rr => r > rr).length
    const segs = [1, 8, 16, 32][ringIdx]
    const sa = a * segs
    if (ringIdx && Math.abs(sa - Math.round(sa)) * (Math.PI * 2 / segs) * r < 0.012) return lead
    // 花瓣：每一格裡面一個小圓
    const cell = Math.floor(sa)
    let col = ringIdx === 0 ? [1, 0.82, 0.4] : PAL[Math.floor(ihash(ringIdx, cell % (segs / 2), 0, 74) * PAL.length)]
    if (ringIdx >= 2) {
      const mid = (cell + 0.5) / segs
      const rr = (rings[ringIdx - 1] + (rings[ringIdx] ?? 0.98)) / 2
      const pa = mid * Math.PI * 2 - Math.PI
      const d = Math.hypot(cx - Math.cos(pa) * rr, cy - Math.sin(pa) * rr)
      const pr = (rr * Math.PI) / segs * 0.7
      if (Math.abs(d - pr) < 0.01) return lead
      if (d < pr) col = ringIdx % 2 ? [0.72, 0.1, 0.07] : [1, 0.62, 0.2]
    }
    return [col[0] * k, col[1] * k, col[2] * k]
  })
}
// 旗幟：256 × 512，深紅底、金邊、金色紋章
TEX.banner = genTex(256, 512, (u, v, px, py) => {
  const n = fbm(u, v, 32, 64, 2, 81)
  const weave = 0.92 + 0.08 * ((px + py) % 3 === 0 ? 1 : 0)
  const red = [0.42 * weave * (0.85 + 0.3 * n), 0.05, 0.06]
  const gold = [0.78 * (0.85 + 0.3 * n), 0.58 * (0.85 + 0.3 * n), 0.22]
  const border = px < 12 || px > 243 || py > 496
  const inner = (px > 18 && px < 22) || (px > 233 && px < 237) || (py > 486 && py < 490)
  if (border || inner) return gold
  const cx = px - 128
  const cy = py - 330
  const r = Math.hypot(cx, cy)
  if (Math.abs(r - 62) < 5) return gold
  // 紋章：十字 + 四個點
  if (r < 54 && (Math.abs(cx) < 7 || Math.abs(cy) < 7)) return gold
  if ([[-30, -30], [30, -30], [-30, 30], [30, 30]].some(([x, y]) => Math.hypot(cx - x, cy - y) < 8)) return gold
  // 下方的橫條紋
  if (py > 120 && py < 132) return gold
  return red
})
// 牆角潮濕污漬（帶透明）：256 × 128，u 沿牆、v 往上
TEX.grime = genTex(256, 128, (u, v) => {
  const edge = 0.45 + 0.4 * fbm(u, 0, 8, 1, 4, 91)
  const n = fbm(u, v, 32, 8, 3, 92)
  const a = Math.pow(clamp01(1 - v / edge), 1.3) * (0.65 + 0.35 * n) * 0.9
  return [0.1, 0.12, 0.07, a]
}, { clampV: true })
// 窗下的雨水垂痕（帶透明）：256 × 256，v = 1 在上方（窗台）
TEX.streak = genTex(256, 256, (u, v) => {
  const col = Math.floor(u * 48)
  const len = 0.25 + 0.75 * ihash(col, 0, 0, 95)
  const width = smooth(0.35, 0.8, vnoise2(u * 48, 0.5, 48, 1, 96))
  const a = width * smooth(1 - len, 1, v) * Math.pow(Math.sin(Math.PI * u), 0.6) * 0.75
  return [0.08, 0.08, 0.07, a]
})
// 樹葉（帶透明）：256 × 256，一叢約 26 片尖橢圓形葉子，灰白色（顏色由頂點色決定），有中脈、葉脈、邊緣稍暗
const LEAF_SHAPES = Array.from({ length: 26 }, (_, i) => {
  const h = k => ihash(i, k, 0, 301)
  return { x: 0.14 + h(0) * 0.72, y: 0.14 + h(1) * 0.72, a: h(2) * Math.PI * 2, len: 0.17 + h(3) * 0.1, w: 0.05 + h(4) * 0.025, tone: 0.72 + h(5) * 0.32 }
})
TEX.leaf = genTex(256, 256, (u, v) => {
  for (let i = LEAF_SHAPES.length - 1; i >= 0; i--) {
    const L = LEAF_SHAPES[i]
    const dx = u - L.x
    const dy = v - L.y
    const ca = Math.cos(L.a)
    const sa = Math.sin(L.a)
    const t = (dx * ca + dy * sa) / L.len // 0 = 葉柄、1 = 葉尖
    const q = -dx * sa + dy * ca
    if (t < -0.15 || t > 1) continue
    if (t < 0) {
      if (Math.abs(q) < 0.004) return [0.45, 0.4, 0.3, 1] // 葉柄
      continue
    }
    const half = L.w * Math.pow(Math.sin(Math.PI * Math.pow(t, 0.75)), 0.85)
    if (Math.abs(q) > half) continue
    const side = Math.abs(q) / half
    const rib = Math.abs(q) < 0.005 ? 0.7 : 1
    const vein = 0.9 + 0.1 * Math.cos((t * 7 - side * 1.5) * Math.PI * 2)
    const k = L.tone * rib * vein * (1 - 0.3 * smooth(0.55, 1, side))
    return [k, k, k * 0.95, 1]
  }
  return [0.4, 0.4, 0.4, 0]
}, { clampV: true })
// 松針枝（帶透明）：256 × 128，u = 枝的根部 → 尖端，v = 0.5 是枝條；針葉從枝條斜往前長，越往尖端越短
TEX.needle = genTex(256, 128, (u, v) => {
  const q = Math.abs(v - 0.5)
  if (q < 0.014 && u < 0.97) return [0.42, 0.32, 0.22, 1]
  const halfW = 0.47 * (1 - Math.pow(u, 1.6)) * smooth(0, 0.1, u) + 0.03
  if (q > halfW) return [0.3, 0.3, 0.3, 0]
  if (q < halfW * 0.35) return [0.5, 0.5, 0.46, 1] // 靠枝條的地方針葉很密：直接填滿（稍暗）
  const u0 = u - q * 0.6 // 針葉的根（往前斜）
  const sp = 0.008
  const cell = Math.floor(u0 / sp)
  const f = u0 / sp - cell
  if (Math.min(f, 1 - f) > 0.4) return [0.3, 0.3, 0.3, 0]
  const k = 0.7 + 0.3 * ihash(cell, v > 0.5 ? 1 : 0, 0, 311)
  return [k, k, k * 0.9, 1]
}, { clampV: true })
console.timeEnd('貼圖')

// ================= 材質 =================
const std = p => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, ...p })
const MATS = {
  stone: std({ name: 'stone_wall', map: TEX.stone.color, normalMap: TEX.stone.normal }),
  trim: std({ name: 'stone_carved', map: TEX.rough.color, normalMap: TEX.rough.normal }),
  paving: std({ name: 'paving', map: TEX.rough.color, normalMap: TEX.rough.normal }),
  ground: std({ name: 'ground', map: TEX.ground.color, normalMap: TEX.ground.normal, roughness: 1 }),
  roof: std({ name: 'roof_slate', map: TEX.slate.color, normalMap: TEX.slate.normal, roughness: 0.75 }),
  wood: std({ name: 'wood', map: TEX.wood.color, normalMap: TEX.wood.normal, roughness: 0.85 }),
  statue: std({ name: 'statue_stone', map: TEX.statue.color, normalMap: TEX.statue.normal, roughness: 0.85 }),
  glass: std({ name: 'stained_glass', map: TEX.glass.color, emissiveMap: TEX.glass.color, emissive: 0xffffff, emissiveIntensity: 1, roughness: 0.3, side: THREE.DoubleSide }),
  glassRose: std({ name: 'stained_glass_rose', map: TEX.rose.color, emissiveMap: TEX.rose.color, emissive: 0xffffff, emissiveIntensity: 1, roughness: 0.3, side: THREE.DoubleSide }),
  banner: std({ name: 'banner_cloth', map: TEX.banner.color, roughness: 1, side: THREE.DoubleSide }),
  grime: std({ name: 'decal_grime', map: TEX.grime.color, transparent: true, depthWrite: false, roughness: 1 }),
  streak: std({ name: 'decal_streak', map: TEX.streak.color, transparent: true, depthWrite: false, roughness: 1 }),
  cloth: std({ name: 'cloth', roughness: 1 }),
  iron: std({ name: 'iron', roughness: 0.55, metalness: 0.6 }),
  gold: std({ name: 'gold', roughness: 0.45, metalness: 0.4 }),
  dark: std({ name: 'dark_opening', roughness: 1 }),
  water: std({ name: 'water_puddle', roughness: 0.06, metalness: 0 }),
  // 發光的東西：底色黑，只看自發光（不然受光後會偏白）
  fire: std({ name: 'fire_glow', color: 0x000000, emissive: 0xff5a0a, emissiveIntensity: 1, roughness: 1 }),
  fireCore: std({ name: 'fire_core', color: 0x000000, emissive: 0xffc04a, emissiveIntensity: 1, roughness: 1 }),
  ember: std({ name: 'ember', color: 0x000000, emissive: 0x9a2006, emissiveIntensity: 1, roughness: 1 }),
  lantern: std({ name: 'lantern_glow', color: 0x000000, emissive: 0xffa040, emissiveIntensity: 1, roughness: 1 }),
  foliage: std({ name: 'foliage', roughness: 1 }),
  leaves: std({ name: 'leaves', roughness: 1 }),
  bark: std({ name: 'bark', map: TEX.wood.color, roughness: 1 }),
  leafCard: std({ name: 'leaf_cards', map: TEX.leaf.color, alphaTest: 0.45, roughness: 0.9 }),
  needleCard: std({ name: 'needle_cards', map: TEX.needle.color, alphaTest: 0.4, roughness: 0.95 }),
}
// 每個材質的 uv 方式：world = 依世界座標投影（scale 公尺重複一次）；weather = 頂點色加風化（越靠地面越暗、青苔）
const MAT_DEF = {
  stone: { scale: 4, weather: 1 },
  trim: { scale: 1.2, weather: 1 },
  paving: { scale: 1, weather: 0.6 },
  ground: { scale: 4 },
  roof: { scale: 2 },
  wood: { scale: 1.5, weather: 0.4 },
  statue: { scale: 1, weather: 1.3 },
  bark: { scale: 1 },
  leafCard: { own: true },
  needleCard: { own: true },
  glass: { own: true },
  glassRose: { own: true },
  banner: { own: true },
  grime: { own: true },
  streak: { own: true },
}
const buckets = Object.fromEntries(Object.keys(MATS).map(k => [k, []]))

// ================= 幾何工具 =================
const _c = new THREE.Color()
const V3 = (x, y, z) => new THREE.Vector3(x, y, z)
const M4 = () => new THREE.Matrix4()
const T = (x, y, z) => M4().makeTranslation(x, y, z)
const RY = a => M4().makeRotationY(a)
const RX = a => M4().makeRotationX(a)
const RZ = a => M4().makeRotationZ(a)
const S = (x, y = x, z = x) => M4().makeScale(x, y, z)
const chain = (...ms) => ms.reduce((acc, m) => acc.multiply(m), M4())

/** 風化：越靠近地面越暗，大範圍的深淺斑塊，低處長青苔 */
function weather(c, x, y, z, k) {
  const n = vnoise3(x * 0.3, y * 0.3, z * 0.3, 11)
  const low = smooth(0, 2.6, y)
  let f = (0.8 + 0.3 * n) * (1 - k * 0.3 * (1 - low))
  let r = c.r * f
  let g = c.g * f
  let b = c.b * f
  const moss = (1 - low * 0.75) * smooth(0.5, 0.78, vnoise3(x * 0.9, y * 0.9, z * 0.9, 23)) * 0.55 * Math.min(1, k)
  r = lerp(r, 0.12, moss)
  g = lerp(g, 0.17, moss)
  b = lerp(b, 0.07, moss)
  return [r, g, b]
}

/**
 * 加一塊幾何：matrix（或 pos / rot / scale）擺好位置；color 整塊的顏色（jitter 隨機深淺）
 * uvFn(x, y, z) → [u, v]：用局部座標算 uv（旗幟、玻璃、屋頂）；沒給就依材質設定
 */
function add(mat, geom, { pos, rot, scale, matrix, color = 0xffffff, jitter = 0.08, uvFn, colorFn } = {}) {
  const g = geom.index ? geom.toNonIndexed() : geom.clone()
  const def = MAT_DEF[mat]
  const isTextured = !!MATS[mat].map
  const n = g.attributes.position.count
  if (uvFn) {
    const p = g.attributes.position
    const uv = new Float32Array(n * 2)
    for (let i = 0; i < n; i++) uv.set(uvFn(p.getX(i), p.getY(i), p.getZ(i)), i * 2)
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
  }
  const m = matrix ?? M4().compose(V3(...(pos ?? [0, 0, 0])), new THREE.Quaternion().setFromEuler(new THREE.Euler(...(rot ?? [0, 0, 0]))), V3(...(scale ?? [1, 1, 1])))
  g.applyMatrix4(m)
  if (m.determinant() < 0) {
    // 鏡像：三角形頂點順序反過來，不然正反面顛倒
    const arrs = ['position', 'normal', 'uv'].map(k => g.attributes[k]).filter(Boolean)
    for (let t = 0; t < n; t += 3) {
      arrs.forEach(a => {
        for (let c = 0; c < a.itemSize; c++) {
          const tmp = a.array[(t + 1) * a.itemSize + c]
          a.array[(t + 1) * a.itemSize + c] = a.array[(t + 2) * a.itemSize + c]
          a.array[(t + 2) * a.itemSize + c] = tmp
        }
      })
    }
  }
  if (!isTextured) g.deleteAttribute('uv')
  else if (!uvFn && !def?.own) {
    // 依世界座標投影：每個三角形取法線最大的軸
    const p = g.attributes.position.array
    const uv = new Float32Array(n * 2)
    const s = def?.scale ?? 1
    const ou = rnd()
    const ov = rnd()
    const a = V3()
    const b = V3()
    const c = V3()
    for (let t = 0; t < n; t += 3) {
      a.fromArray(p, t * 3)
      b.fromArray(p, t * 3 + 3)
      c.fromArray(p, t * 3 + 6)
      const nn = b.clone().sub(a).cross(c.clone().sub(a))
      const ax = Math.abs(nn.x)
      const ay = Math.abs(nn.y)
      const az = Math.abs(nn.z)
      for (let k = 0; k < 3; k++) {
        const x = p[(t + k) * 3]
        const y = p[(t + k) * 3 + 1]
        const z = p[(t + k) * 3 + 2]
        let u
        let v
        if (ay >= ax && ay >= az) { u = x; v = z } else if (ax >= az) { u = z; v = y } else { u = x; v = y }
        uv[(t + k) * 2] = u / s + ou
        uv[(t + k) * 2 + 1] = v / s + ov
      }
    }
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
  }
  _c.set(color).multiplyScalar(1 + (rnd() - 0.5) * jitter * 2)
  const colors = new Float32Array(n * 3)
  const p = g.attributes.position
  for (let i = 0; i < n; i++) {
    const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)]
    colors.set(colorFn ? colorFn(x, y, z) : def?.weather ? weather(_c, x, y, z, def.weather) : [_c.r, _c.g, _c.b], i * 3)
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  Object.keys(g.attributes).forEach(k => { if (!['position', 'normal', 'uv', 'color'].includes(k)) g.deleteAttribute(k) })
  g.clearGroups()
  buckets[mat].push(g)
}
/** 直接給三角形（草、葉子）：positions、normals、colors 都是每個頂點 3 個數 */
function addRaw(mat, positions, normals, colors) {
  // 每個三角形正反各一份（法線一樣）：雙面材質的背面會把法線翻過來變黑，所以用單面 + 兩份
  const n = positions.length / 9
  for (let t = 0; t < n; t++) {
    const o = t * 9
    const swap = arr => [...arr.slice(o, o + 3), ...arr.slice(o + 6, o + 9), ...arr.slice(o + 3, o + 6)]
    positions.push(...swap(positions))
    normals.push(...swap(normals))
    colors.push(...swap(colors))
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  buckets[mat].push(g)
}

const box = (mat, w, h, d, x, y, z, o = {}) => add(mat, new THREE.BoxGeometry(w, h, d), { pos: [x, y, z], ...o })
const boxB = (mat, w, h, d, x, y, z, o = {}) => box(mat, w, h, d, x, y + h / 2, z, o)
const boxM = (mat, w, h, d, matrix, o = {}) => add(mat, new THREE.BoxGeometry(w, h, d), { matrix, ...o })
/** 圓柱：a 點到 b 點 */
function cylBetween(mat, a, b, r1, r2 = r1, seg = 8, o = {}) {
  const va = V3(...a)
  const vb = V3(...b)
  const dir = vb.clone().sub(va)
  const len = dir.length()
  const q = new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), dir.normalize())
  add(mat, new THREE.CylinderGeometry(r2, r1, len, seg), { matrix: M4().compose(va.add(vb).multiplyScalar(0.5), q, V3(1, 1, 1)), ...o })
}
/** 兩點之間的方塊條（在 xy 平面），厚 th、深 d，中心 z */
function beam(mat, [x1, y1], [x2, y2], th, d, z, o = {}) {
  const len = Math.hypot(x2 - x1, y2 - y1)
  boxM(mat, len, th, d, chain(T((x1 + x2) / 2, (y1 + y2) / 2, z), RZ(Math.atan2(y2 - y1, x2 - x1))), o)
}

/** 尖拱輪廓（左下 → 拱頂 → 右下）：寬 w、起拱高 hs、底 y0、中心 cx；r = 圓弧半徑（w = 等邊拱，小一點 = 比較扁） */
function archPts(cx, y0, w, hs, r = w, seg = 10) {
  const top = y0 + hs
  const cl = cx - w / 2 + r
  const cr = cx + w / 2 - r
  const aTop = Math.acos(Math.max(-1, Math.min(1, (w / 2 - r) / r))) // 拱頂的角度（等邊拱 = 120 度）
  const pts = [[cx - w / 2, y0]]
  if (hs > 0) pts.push([cx - w / 2, top])
  for (let i = 1; i <= seg; i++) {
    const a = Math.PI - (Math.PI - aTop) * (i / seg)
    pts.push([cl + r * Math.cos(a), top + r * Math.sin(a)])
  }
  for (let i = 1; i <= seg; i++) {
    const a = (Math.PI - aTop) - (Math.PI - aTop) * (i / seg)
    pts.push([cr + r * Math.cos(a), top + r * Math.sin(a)])
  }
  if (hs > 0) pts.push([cx + w / 2, top])
  pts.push([cx + w / 2, y0])
  return pts
}
const archApex = (w, hs, r = w) => hs + Math.sqrt(r * r - (r - w / 2) ** 2)
const shapeOf = (pts, holes = []) => {
  const s = new THREE.Shape()
  pts.forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)))
  holes.forEach(h => {
    const p = new THREE.Path()
    h.forEach(([x, y], i) => (i ? p.lineTo(x, y) : p.moveTo(x, y)))
    s.holes.push(p)
  })
  return s
}
const extrude = (pts, depth, holes = []) => new THREE.ExtrudeGeometry(shapeOf(pts, holes), { depth, bevelEnabled: false, curveSegments: 1 })
const circlePts = (cx, cy, r, seg = 32) => Array.from({ length: seg }, (_, i) => [cx + r * Math.cos((i / seg) * Math.PI * 2), cy + r * Math.sin((i / seg) * Math.PI * 2)])
/** 拱形的框（∩ 形）：外寬 wo、內寬 wi */
const archRingPts = (cx, y0, wo, wi, hs, ratio = 1) => [...archPts(cx, y0, wo, hs, wo * ratio, 12), ...archPts(cx, y0, wi, hs, wi * ratio, 12).reverse()]

// 牆面方向：局部 xy 平面、+z 朝外；'+z' / '-z' / '+x' / '-x' = 牆面朝向
const FACE_ROT = { '+z': 0, '-z': Math.PI, '+x': Math.PI / 2, '-x': -Math.PI / 2 }
const FACE_N = { '+z': [0, 0, 1], '-z': [0, 0, -1], '+x': [1, 0, 0], '-x': [-1, 0, 0] }
/** 牆面上的位置：(x, y, z) 是牆面上的點，往外推 off */
const onFace = (face, x, y, z, off = 0) => {
  const [nx, , nz] = FACE_N[face]
  return chain(T(x + nx * off, y, z + nz * off), RY(FACE_ROT[face]))
}

/** 小尖塔：底 (x, y, z)，方形底座 w、柱身高 h、尖頂高 sh，四邊有卷葉飾 */
function pinnacle(x, y, z, w, h, sh, mat = 'trim') {
  boxB(mat, w, h, w, x, y, z, { color: 0x8a8478 })
  boxB(mat, w * 1.2, 0.15, w * 1.2, x, y + h, z, { color: 0x7a746a })
  add(mat, new THREE.ConeGeometry(w * 0.62, sh, 4), { pos: [x, y + h + 0.15 + sh / 2, z], rot: [0, Math.PI / 4, 0], color: 0x8a8478 })
  // 卷葉飾（crocket）：沿四條稜線往上的小突起
  for (let k = 1; k <= 3; k++) {
    const t = k / 4
    const r = w * 0.62 * (1 - t) * 0.72
    ;[[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dz]) => {
      add(mat, new THREE.ConeGeometry(0.06 + w * 0.05, 0.22 + w * 0.15, 4), { pos: [x + dx * r, y + h + 0.15 + sh * t, z + dz * r], rot: [dz * 0.7, 0, -dx * 0.7], color: 0x8a8478 })
    })
  }
  add(mat, new THREE.SphereGeometry(w * 0.16, 6, 4), { pos: [x, y + h + 0.15 + sh + w * 0.1, z], color: 0x8a8478 })
}

/** 尖拱彩繪玻璃窗 + 窗花：matrix 決定位置與方向（局部 xy、底部中心在原點） */
function lancetWindow(w, hs, matrix, { tracery = true, glass = true } = {}) {
  const pts = archPts(0, 0, w, hs, w, 10)
  const H = archApex(w, hs)
  if (glass) add('glass', new THREE.ShapeGeometry(shapeOf(pts)), { matrix, uvFn: (x, y) => [x / w + 0.5, y / H], jitter: 0 })
  else add('dark', new THREE.ShapeGeometry(shapeOf(pts)), { matrix, jitter: 0, color: 0x0e0e12 })
  if (!tracery) return
  const at = (x, y, z = 0) => matrix.clone().multiply(T(x, y, z))
  boxM('trim', 0.1, hs + 0.2, 0.22, at(0, (hs + 0.2) / 2), { color: 0x8a8478 })
  boxM('trim', w, 0.09, 0.2, at(0, hs * 0.5), { color: 0x8a8478 })
  // 上方的小圓窗花 + 兩個小尖拱
  const rr = w * 0.2
  add('trim', new THREE.TorusGeometry(rr, 0.05, 6, 20), { matrix: at(0, hs + (H - hs) * 0.52), color: 0x8a8478 })
  ;[-1, 1].forEach(s => {
    const sub = archRingPts(s * w * 0.25, hs - 0.6, w * 0.5, w * 0.5 - 0.12, 0.6)
    add('trim', extrude(sub, 0.16), { matrix: at(0, 0, -0.08), color: 0x8a8478 })
  })
}
/** 窗框外的拱形眉線（hood mold） */
function hoodMold(w, hs, matrix, depth = 0.25) {
  add('trim', extrude(archRingPts(0, hs, w + 0.5, w + 0.1, 0), depth), { matrix, color: 0x7e786d })
}
/** 牆面貼花（潮濕污漬 / 垂痕）：在牆面朝 face 的平面上，中心 (x, z)，寬 len、從 y0 往上 h */
function decal(mat, face, x, y0, z, len, h, off = 0.03) {
  const uvFn = mat === 'grime' ? (lx, ly) => [(lx + len / 2) / 4, (ly + h / 2) / h] : (lx, ly) => [(lx + len / 2) / len, (ly + h / 2) / h]
  add(mat, new THREE.PlaneGeometry(len, h, 1, 1), { matrix: onFace(face, x, y0 + h / 2, z, off), uvFn, jitter: 0 })
}

// ================= 草、藤蔓、葉子（直接給三角形） =================
const tuftData = { p: [], n: [], c: [] }
const GRASS_COLS = [[0.22, 0.3, 0.12], [0.26, 0.33, 0.13], [0.3, 0.34, 0.15], [0.38, 0.36, 0.18], [0.2, 0.27, 0.1]]
function grassTuft(x, z, size = 1, y = 0) {
  const blades = 3 + Math.floor(rnd() * 4)
  const base = pick(GRASS_COLS)
  for (let i = 0; i < blades; i++) {
    const a = rnd() * Math.PI * 2
    const r = rnd() * 0.12 * size
    const bx = x + Math.cos(a) * r
    const bz = z + Math.sin(a) * r
    const h = range(0.2, 0.55) * size
    const lean = range(0.05, 0.25) * size
    const la = rnd() * Math.PI * 2
    const wa = la + Math.PI / 2
    const hw = 0.025 * size
    const tx = bx + Math.cos(la) * lean
    const tz = bz + Math.sin(la) * lean
    tuftData.p.push(bx - Math.cos(wa) * hw, y, bz - Math.sin(wa) * hw, bx + Math.cos(wa) * hw, y, bz + Math.sin(wa) * hw, tx, y + h, tz)
    tuftData.n.push(0, 1, 0, 0, 1, 0, 0, 1, 0)
    const k = range(0.8, 1.15)
    tuftData.c.push(base[0] * 0.75 * k, base[1] * 0.75 * k, base[2] * 0.75 * k, base[0] * 0.75 * k, base[1] * 0.75 * k, base[2] * 0.75 * k, base[0] * 1.35 * k, base[1] * 1.3 * k, base[2] * 1.2 * k)
  }
}
const ivyData = { p: [], n: [], c: [] }
const IVY_COLS = [[0.12, 0.22, 0.08], [0.16, 0.28, 0.1], [0.1, 0.18, 0.07], [0.14, 0.24, 0.08], [0.35, 0.18, 0.06], [0.22, 0.26, 0.08]]
/** 藤蔓：在 face 朝向的牆面上，從 (x, z) 的牆腳往上爬，寬 w、最高 h */
function ivy(face, x, z, w, h, stems = 6) {
  const [nx, , nz] = FACE_N[face]
  const tx = -nz
  const tz = nx // 沿牆的方向
  for (let s = 0; s < stems; s++) {
    let u = range(-w / 2, w / 2)
    let y = 0
    const top = range(h * 0.4, h)
    while (y < top) {
      u += range(-0.15, 0.15)
      y += range(0.06, 0.14)
      const spread = 0.25 * (1 - y / top) + 0.08
      for (let k = 0; k < 2; k++) {
        const cx = x + tx * (u + range(-spread, spread)) + nx * range(0.03, 0.12)
        const cz = z + tz * (u + range(-spread, spread)) + nz * range(0.03, 0.12)
        const cy = y + range(-0.05, 0.05)
        const sz = range(0.07, 0.13)
        const a = rnd() * Math.PI * 2
        const ca = Math.cos(a) * sz
        const sa = Math.sin(a) * sz
        // 菱形葉片：平行牆面（沿牆 t、往上 y），稍微翹起
        const tilt = range(0.1, 0.5) * sz
        const P = (du, dy, dn) => [cx + tx * du + nx * dn, cy + dy, cz + tz * du + nz * dn]
        const v0 = P(-ca, -sa, 0)
        const v1 = P(-sa * 0.5, ca * 0.5, tilt)
        const v2 = P(ca, sa, tilt * 0.5)
        const v3 = P(sa * 0.5, -ca * 0.5, tilt)
        ivyData.p.push(...v0, ...v1, ...v2, ...v0, ...v2, ...v3)
        for (let q = 0; q < 6; q++) ivyData.n.push(nx, 0.3, nz)
        const col = pick(IVY_COLS)
        const kk = range(0.8, 1.2)
        for (let q = 0; q < 6; q++) ivyData.c.push(col[0] * kk, col[1] * kk, col[2] * kk)
      }
    }
  }
}

// ================= 尺寸 =================
/** 遊戲裡的光源（點光源）：火盆、燈籠；輸出成 GLB 的 KHR_lights_punctual */
const LAMPS = []
const NAVE = { hw: 8, front: -12, back: -52, wallH: 15, ridge: 22, t: 1.2 }
const DOOR = { w: 5, hs: 5 }
const C_STONE = 0x8e877b
const C_TRIM = 0x8a8478
const C_DARKTRIM = 0x6e695f

// ================= 地面 =================
const GROUND = 147 // 草地邊長（公尺，中心在 z = -20）
/** 地面的顏色：大範圍深綠 ↔ 橄欖綠，零星枯黃；石板、石道周圍偏泥土 */
function groundColor(x, y, z) {
  const n1 = vnoise3(x * 0.04, 0, z * 0.04, 201)
  const n2 = vnoise3(x * 0.13, 0, z * 0.13, 202)
  let c = [lerp(0.22, 0.33, n1), lerp(0.27, 0.33, n1), lerp(0.14, 0.16, n1)]
  const dry = smooth(0.62, 0.85, n2) * 0.55
  c = c.map((v, i) => lerp(v, [0.46, 0.42, 0.26][i], dry))
  const dPlaza = Math.max(Math.abs(x) - 15, -12.5 - z, z - 5.5, 0)
  const dPath = z > 4 ? Math.max(Math.abs(x) - 3, 0) : 99
  const mud = (1 - smooth(0, 2.5, Math.min(dPlaza, dPath))) * 0.6
  return c.map((v, i) => lerp(v, [0.3, 0.26, 0.19][i], mud))
}
add('ground', new THREE.PlaneGeometry(GROUND, GROUND, 74, 74), { matrix: chain(T(0, -0.07, -20), RX(-Math.PI / 2)), colorFn: groundColor })
// 石板底（縫隙看到的泥土）
boxB('paving', 30, 0.1, 18, 0, -0.16, -4, { color: 0x3a3530, jitter: 0 })
boxB('paving', 5.4, 0.1, 40, 0, -0.16, 24, { color: 0x3a3530, jitter: 0 })

// 廣場：大石板，有的歪、有的缺了一塊（長草）
for (let x = -14; x < 14; x += 1.4) {
  for (let z = -12; z < 5; z += 1.4) {
    if (rnd() < 0.04) {
      grassTuft(x + 0.7, z + 0.7, 1.1, -0.06)
      grassTuft(x + range(0.3, 1.1), z + range(0.3, 1.1), 0.8, -0.06)
      continue
    }
    const cracked = rnd() < 0.12
    const tint = rnd() < 0.18 ? 0x6e675c : 0x857e72
    if (cracked) {
      // 裂成兩半
      const tilt = range(-0.03, 0.03)
      boxB('paving', 0.64, 0.18, 1.32, x + 0.36, -0.2 + range(-0.01, 0.01), z + 0.7, { rot: [tilt, 0, tilt], color: tint })
      boxB('paving', 0.64, 0.18, 1.32, x + 1.04, -0.2 + range(-0.01, 0.01), z + 0.7, { rot: [-tilt, 0, tilt], color: tint })
    } else {
      boxB('paving', 1.33, 0.18, 1.33, x + 0.7, -0.18 + range(-0.012, 0.004), z + 0.7, { rot: [range(-0.012, 0.012), range(-0.02, 0.02), range(-0.012, 0.012)], color: tint, jitter: 0.12 })
    }
    if (rnd() < 0.25) grassTuft(x + (rnd() < 0.5 ? 0.02 : 1.38), z + range(0, 1.4), 0.5, -0.02)
  }
}
// 中間卵石道
for (let z = 5; z < 44; z += 0.5) {
  const off = (Math.round((z - 5) / 0.5) % 2) * 0.25
  for (let x = -2.5 + off; x < 2.5 - 0.1; x += 0.5) {
    const w = Math.min(0.46, 2.5 - x - 0.04)
    boxB('paving', w, range(0.12, 0.16), 0.46, x + w / 2, -0.16 + range(-0.015, 0.005), z + 0.25, { rot: [range(-0.03, 0.03), range(-0.08, 0.08), range(-0.03, 0.03)], color: 0x7a746b, jitter: 0.16 })
  }
  if (rnd() < 0.5) grassTuft(pick([-2.55, 2.55]), z + range(0, 0.5), 0.7, -0.02)
}
// 路緣 + 路邊雜草
;[-2.75, 2.75].forEach(x => {
  for (let z = 5; z < 44; z += 1) boxB('trim', 0.4, 0.24, 0.98, x, -0.14 + range(-0.02, 0.02), z + 0.5, { rot: [0, range(-0.03, 0.03), 0], color: C_DARKTRIM })
  for (let z = 5; z < 44; z += 0.35) grassTuft(x + Math.sign(x) * range(0.3, 0.9), z + range(-0.15, 0.15), range(0.8, 1.4), -0.04)
})
// 積水：不規則的水窪（貼在石板上方一點點）
function puddle(x, z, r) {
  const pts = Array.from({ length: 24 }, (_, i) => {
    const a = (i / 24) * Math.PI * 2
    const rr = r * (0.65 + 0.45 * vnoise2(i * 0.5, x + z, 12, 100, 101))
    return [x + Math.cos(a) * rr * 1.4, -(z + Math.sin(a) * rr)]
  })
  // 形狀在 xy 平面（y = -z），RX(-π/2) 轉成平躺、法線朝上
  add('water', new THREE.ShapeGeometry(shapeOf(pts)), { matrix: chain(T(0, 0.012, 0), RX(-Math.PI / 2)), color: 0x46525c, jitter: 0.1 })
}
;[[-5.5, -6.5, 1.2], [6.5, -2.2, 0.9], [-9, 1.8, 1], [3.5, -9.5, 0.8], [0.6, 9, 0.7], [-1, 17, 0.8], [1.2, 27, 0.6], [-0.5, 36, 0.7], [10.5, -7, 0.7]].forEach(([x, z, r]) => puddle(x, z, r))

// ================= 大教堂：正面 =================
{
  const { hw, wallH, ridge, t, front } = NAVE
  const roseY = 17
  const roseR = 2.3
  const outline = [[-hw, 0], ...archPts(0, 0, DOOR.w, DOOR.hs, DOOR.w, 12), [hw, 0], [hw, wallH], [0, ridge], [-hw, wallH]]
  add('stone', extrude(outline, t, [circlePts(0, roseY, roseR)]), { pos: [0, 0, front - t], color: C_STONE, jitter: 0.03 })
  // 玫瑰窗
  const rose = (cx, cy, z, r) => {
    const disc = new THREE.ShapeGeometry(shapeOf(circlePts(0, 0, r, 48)))
    add('glassRose', disc, { matrix: T(cx, cy, z), uvFn: (x, y) => [x / (2 * r) + 0.5, y / (2 * r) + 0.5], jitter: 0 })
    add('trim', new THREE.TorusGeometry(r, 0.16, 6, 48), { pos: [cx, cy, z], color: C_TRIM })
    add('trim', new THREE.TorusGeometry(r + 0.3, 0.14, 6, 48), { pos: [cx, cy, z + 0.15], color: C_DARKTRIM })
    ;[0.2, 0.45].forEach(k => add('trim', new THREE.TorusGeometry(r * k, 0.06, 6, 32), { pos: [cx, cy, z], color: C_TRIM }))
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2
      const r0 = r * 0.45
      const len = r - r0
      box('trim', 0.07, len, 0.18, cx + Math.cos(a) * (r0 + len / 2), cy + Math.sin(a) * (r0 + len / 2), z, { rot: [0, 0, a - Math.PI / 2], color: C_TRIM })
    }
  }
  rose(0, roseY, front - t / 2, roseR)
  // 大門：4 層往內縮的拱框 + 門柱小圓柱
  for (let i = 1; i <= 4; i++) {
    const w = DOOR.w + i * 0.5
    add('trim', extrude(archRingPts(0, 0, w, w - 0.5, DOOR.hs), 0.3 * i), { pos: [0, 0, front], color: i % 2 ? C_TRIM : C_DARKTRIM, jitter: 0.03 })
    ;[-1, 1].forEach(s => {
      cylBetween('trim', [s * (w / 2 - 0.25), 0, front + 0.3 * i - 0.15], [s * (w / 2 - 0.25), DOOR.hs, front + 0.3 * i - 0.15], 0.1, 0.1, 8, { color: C_TRIM })
      boxB('trim', 0.34, 0.25, 0.34, s * (w / 2 - 0.25), DOOR.hs - 0.1, front + 0.3 * i - 0.15, { color: C_DARKTRIM })
    })
  }
  // 門上方的三角尖頂飾（wimperg）：兩條斜條 + 卷葉飾 + 頂端小尖塔
  const wz = front + 1.4
  const L = [-3.8, 7.2]
  const R = [3.8, 7.2]
  const A = [0, 13.6]
  beam('trim', L, A, 0.45, 0.5, wz, { color: C_TRIM })
  beam('trim', A, R, 0.45, 0.5, wz, { color: C_TRIM })
  for (let k = 1; k < 7; k++) {
    const t2 = k / 7
    ;[[L, A, -1], [R, A, 1]].forEach(([p0, p1, s]) => {
      const x = lerp(p0[0], p1[0], t2)
      const y = lerp(p0[1], p1[1], t2)
      add('trim', new THREE.ConeGeometry(0.14, 0.45, 4), { pos: [x - s * 0.12, y + 0.3, wz], rot: [0, 0, s * 0.6], color: C_TRIM })
    })
  }
  pinnacle(0, 13.6, wz, 0.4, 0.4, 1.4)
  // 三角形裡面的盲窗花（深色三葉形）
  add('dark', new THREE.ShapeGeometry(shapeOf(circlePts(0, 11.6, 0.7, 20))), { pos: [0, 0, wz - 0.24], color: 0x121216, jitter: 0 })
  add('trim', new THREE.TorusGeometry(0.75, 0.08, 6, 24), { pos: [0, 11.6, wz - 0.2], color: C_TRIM })
  // 門兩旁的小尖塔柱
  ;[-1, 1].forEach(s => pinnacle(s * 4.25, 0, front + 0.55, 0.65, 10.4, 2.6))
  // 正面的飾帶 + 托架
  boxB('trim', hw * 2 + 0.2, 0.4, 0.6, 0, 14.4, front + 0.25, { color: C_TRIM })
  for (let x = -hw + 0.4; x <= hw - 0.4; x += 0.8) boxB('trim', 0.22, 0.32, 0.35, x, 14.08, front + 0.15, { color: C_DARKTRIM })
  // 山牆斜邊的壓頂 + 卷葉飾 + 頂端十字
  ;[[-hw - 0.2, wallH], [hw + 0.2, wallH]].forEach(p => {
    beam('trim', p, [0, ridge + 0.25], 0.5, 1.4, front - t / 2, { color: C_TRIM })
    for (let k = 1; k < 9; k++) {
      const t2 = k / 9
      const s = Math.sign(p[0])
      add('trim', new THREE.ConeGeometry(0.16, 0.5, 4), { pos: [lerp(p[0], 0, t2) + s * 0.1, lerp(p[1], ridge, t2) + 0.5, front - t / 2], rot: [0, 0, -s * 0.6], color: C_TRIM })
    }
  })
  box('trim', 0.3, 2.2, 0.3, 0, ridge + 1.3, front - t / 2, { color: C_TRIM })
  box('trim', 1.2, 0.3, 0.3, 0, ridge + 1.7, front - t / 2, { color: C_TRIM })
  // 大門：兩扇深色木門往裡打開，鐵條 + 鉚釘
  const leafW = DOOR.w / 2
  const leafH = DOOR.hs + 0.6
  ;[-1, 1].forEach(side => {
    const leaf = chain(T(side * (DOOR.w / 2 - 0.05), 0, front - t + 0.1), RY(side * -1.75), T(-side * leafW / 2, leafH / 2, 0))
    boxM('wood', leafW, leafH, 0.16, leaf, { color: 0x6a4a34 })
    ;[0.2, 0.45, 0.7, 0.9].forEach(k => {
      boxM('iron', leafW * 0.96, 0.12, 0.22, leaf.clone().multiply(T(0, (k - 0.5) * leafH, 0)), { color: 0x26262a })
      for (let j = 0; j < 6; j++) boxM('iron', 0.06, 0.06, 0.26, leaf.clone().multiply(T((j / 5 - 0.5) * leafW * 0.85, (k - 0.5) * leafH, 0)), { color: 0x34343a })
    })
  })
  boxB('trim', 9, 0.06, 1.6, 0, -0.04, front + 0.8, { color: C_DARKTRIM })
  boxB('trim', DOOR.w, 0.12, t, 0, -0.12, front - t / 2, { color: C_DARKTRIM }) // 門口（牆的厚度那段）的地板，跟裡外一樣高
  // 旗幟（門兩旁）
  ;[-1, 1].forEach(s => hangBanner(s * 6.1, 14, front + 0.22, '+z', 1.5, 5.6))
  // 牆腳污漬、藤蔓
  ;[[-6, 4], [6, 4]].forEach(([x, len]) => decal('grime', '+z', x, 0, front, len, 2.4))
  ivy('+z', -7.2, front, 1.6, 4.5, 7)
  ivy('+z', 6.8, front, 1.2, 3, 5)
}

/** 掛旗：橫桿在 (x, top, z)，朝 face，寬 w、長 h（下緣燕尾） */
function hangBanner(x, top, z, face, w, h) {
  const g = new THREE.PlaneGeometry(w, h, 6, 14)
  const p = g.attributes.position
  for (let i = 0; i < p.count; i++) {
    const lx = p.getX(i)
    let ly = p.getY(i)
    if (ly < -h / 2 + 0.01) ly += 0.5 * (1 - Math.abs(lx) / (w / 2)) // 下緣燕尾
    const sway = 0.06 * Math.sin(ly * 2.2 + lx * 1.5) * (0.5 - ly / h)
    p.setXYZ(i, lx, ly, sway + 0.04 * Math.cos(lx * 4))
  }
  g.computeVertexNormals()
  add('banner', g, { matrix: onFace(face, x, top - h / 2, z, 0.05), jitter: 0 })
  const [nx, , nz] = FACE_N[face]
  const ax = nz !== 0 ? 1 : 0
  const az = nx !== 0 ? 1 : 0
  cylBetween('iron', [x - ax * (w / 2 + 0.15) + nx * 0.05, top, z - az * (w / 2 + 0.15) + nz * 0.05], [x + ax * (w / 2 + 0.15) + nx * 0.05, top, z + az * (w / 2 + 0.15) + nz * 0.05], 0.035, 0.035, 6, { color: 0x2a2a2e })
  ;[-1, 1].forEach(s => add('iron', new THREE.SphereGeometry(0.06, 6, 4), { pos: [x + s * ax * (w / 2 + 0.17) + nx * 0.05, top, z + s * az * (w / 2 + 0.17) + nz * 0.05], color: 0x2a2a2e }))
}

// ================= 大教堂：鐘樓 =================
;[-1, 1].forEach(side => {
  const cx = side * 11
  const cz = NAVE.front - 3
  const H = 30
  boxB('stone', 6, H, 6, cx, 0, cz, { color: C_STONE, jitter: 0.03 })
  // 四角扶壁：三段往內縮，每段上方斜坡
  ;[[-1, -1], [-1, 1], [1, -1], [1, 1]].forEach(([dx, dz]) => {
    ;[[0, 11, 1.4], [11, 20, 1.15], [20, 29.4, 0.9]].forEach(([y0, y1, w]) => {
      boxB('trim', w, y1 - y0, w, cx + dx * (3 - w / 2 + 0.35), y0, cz + dz * (3 - w / 2 + 0.35), { color: C_TRIM })
      add('trim', new THREE.ConeGeometry(w * 0.7, 0.6, 4), { pos: [cx + dx * (3 - w / 2 + 0.35), y1 + 0.3, cz + dz * (3 - w / 2 + 0.35)], rot: [0, Math.PI / 4, 0], color: C_DARKTRIM })
    })
    pinnacle(cx + dx * 2.75, 30.4, cz + dz * 2.75, 0.8, 1.6, 3.6)
  })
  ;[11, 20].forEach(y => boxB('trim', 6.5, 0.4, 6.5, cx, y, cz, { color: C_TRIM }))
  boxB('trim', 6.7, 0.6, 6.7, cx, 29.4, cz, { color: C_TRIM })
  // 城垛
  for (let k = -2; k <= 2; k++) {
    ;[[k * 1.2, 3.2], [k * 1.2, -3.2], [3.2, k * 1.2], [-3.2, k * 1.2]].forEach(([dx, dz]) => boxB('trim', 0.5, 0.7, 0.5, cx + dx, 30, cz + dz, { color: C_DARKTRIM }))
  }
  // 窗：前面、外側、後面
  const faces = [['+z', cx, cz + 3], [side > 0 ? '+x' : '-x', cx + side * 3, cz], ['-z', cx, cz - 3]]
  faces.forEach(([face, fx, fz]) => {
    lancetWindow(0.8, 1.8, onFace(face, fx, 4.2, fz, 0.02), { glass: false, tracery: false })
    hoodMold(0.8, 1.8, onFace(face, fx, 4.2, fz, 0))
    ;[-0.6, 0.6].forEach(o => {
      const m = onFace(face, fx, 13.4, fz, 0.02).multiply(T(o, 0, 0))
      lancetWindow(0.85, 2.2, m, { glass: false, tracery: false })
    })
    hoodMold(2.3, 2.2, onFace(face, fx, 13.4, fz, 0))
    // 鐘樓：兩個高開口 + 百葉
    ;[-0.75, 0.75].forEach(o => {
      const m = onFace(face, fx, 21.6, fz, 0.02).multiply(T(o, 0, 0))
      lancetWindow(1.1, 4, m, { glass: false, tracery: false })
      for (let k = 0; k < 7; k++) boxM('wood', 1.0, 0.08, 0.3, m.clone().multiply(T(0, 0.5 + k * 0.55, 0.05)).multiply(RX(-0.5)), { color: 0x4a3a2c })
    })
    hoodMold(2.8, 4, onFace(face, fx, 21.6, fz, 0))
    decal('grime', face, fx, 0, fz, 6, 2.6)
    decal('streak', face, fx, 1.5, fz, 1.4, 2.7, 0.045)
  })
  // 八角尖塔 + 卷葉飾 + 四面的小老虎窗
  const spireH = 16
  add('roof', new THREE.ConeGeometry(3.1, spireH, 8), { pos: [cx, 30.4 + spireH / 2, cz], rot: [0, Math.PI / 8, 0], color: 0x9aa0a8, uvFn: (x, y, z) => [(Math.atan2(z, x) + Math.PI) * 1.6, y / 2] })
  for (let e = 0; e < 8; e++) {
    const a = (e / 8) * Math.PI * 2
    for (let k = 1; k < 8; k++) {
      const t2 = k / 8
      const r = 3.1 * (1 - t2) + 0.12
      add('trim', new THREE.ConeGeometry(0.12, 0.42, 4), { pos: [cx + Math.cos(a) * r, 30.4 + spireH * t2, cz + Math.sin(a) * r], rot: [Math.sin(a) * 0.6, 0, -Math.cos(a) * 0.6], color: C_TRIM })
    }
  }
  ;[['+z', 0, 1], ['-z', 0, -1], ['+x', 1, 0], ['-x', -1, 0]].forEach(([face, dx, dz]) => {
    const px = cx + dx * 2.3
    const pz = cz + dz * 2.3
    boxM('trim', 1.1, 1.8, 1.2, chain(T(px, 31.3, pz), RY(FACE_ROT[face])), { color: C_TRIM })
    add('roof', new THREE.ConeGeometry(0.85, 1.4, 4), { matrix: chain(T(px, 32.9, pz), RY(FACE_ROT[face] + Math.PI / 4)), color: 0x9aa0a8, uvFn: (x, y, z) => [x + z, y] })
    lancetWindow(0.5, 0.7, onFace(face, px, 30.6, pz, 0.62), { glass: false, tracery: false })
  })
  add('gold', new THREE.SphereGeometry(0.28, 10, 6), { pos: [cx, 30.4 + spireH + 0.2, cz], color: 0xa0823a })
  cylBetween('iron', [cx, 30.4 + spireH, cz], [cx, 30.4 + spireH + 1.8, cz], 0.05, 0.05, 6, { color: 0x2a2a2e })
  box('iron', 0.8, 0.08, 0.08, cx, 30.4 + spireH + 1.3, cz, { color: 0x2a2a2e })
  // 塔腳藤蔓
  ivy(side > 0 ? '+x' : '-x', cx + side * 3, cz + 1, 3, 7, 9)
  ivy('+z', cx - side * 1.5, cz + 3, 2, 5, 6)
})

// ================= 大教堂：側牆、飛扶壁、後牆、屋頂 =================
{
  const { hw, front, back, wallH, ridge, t } = NAVE
  const len = front - back
  const bays = 8
  const bay = len / bays
  const winW = 2
  const winHs = 5.2
  const winY = 4
  ;[-1, 1].forEach(side => {
    const face = side > 0 ? '+x' : '-x'
    const holes = []
    for (let i = 0; i < bays; i++) holes.push(archPts((i + 0.5) * bay, winY, winW, winHs, winW, 10))
    // 形狀 x → 世界 -z（從正面往後），擠出 → 世界 +x
    add('stone', extrude([[0, 0], [len, 0], [len, wallH], [0, wallH]], t, holes), { matrix: chain(T(side < 0 ? -hw : hw - t, 0, front), RY(Math.PI / 2)), color: C_STONE, jitter: 0.03 })
    for (let i = 0; i < bays; i++) {
      const z = front - (i + 0.5) * bay
      lancetWindow(winW, winHs, chain(T(side * (hw - t / 2), winY, z), RY(Math.PI / 2)))
      hoodMold(winW, winHs, onFace(face, side * hw, winY, z, 0))
      boxB('trim', winW + 0.5, 0.22, 0.35, side * (hw + 0.12), winY - 0.22, z, { rot: [0, Math.PI / 2, 0], color: C_DARKTRIM })
      decal('streak', face, side * hw, 0.4, z, winW + 0.2, winY - 0.4, 0.045)
    }
    decal('grime', face, side * hw, 0, (front + back) / 2, len, 2.6)
    // 飛扶壁：外面獨立的墩柱 + 斜拱接到牆頂
    for (let i = 0; i <= bays; i++) {
      const z = front - i * bay
      const px = side * 12
      boxB('trim', 1.3, 11, 1.1, px, 0, z, { color: C_TRIM })
      boxB('trim', 1.0, 2.2, 0.9, px, 11, z, { color: C_TRIM })
      add('trim', new THREE.ConeGeometry(0.9, 0.7, 4), { pos: [px, 11.35, z], rot: [0, Math.PI / 4, 0], color: C_DARKTRIM })
      pinnacle(px, 13.2, z, 0.7, 1.2, 3.2)
      decal('grime', face, px + side * 0.65, 0, z, 1.1, 2.2)
      // 飛扶壁拱：上緣直線斜坡、下緣圓弧（形狀在 xy 平面，擠出沿 z）
      const s = side
      // 上緣：牆頂 → 墩柱；下緣：墩柱 → 牆，往上拱起
      const bottom = []
      for (let k = 1; k <= 10; k++) {
        const tt = k / 10
        bottom.push([s * lerp(11.5, 8, tt), lerp(11.3, 13.4, tt) + 0.9 * Math.sin(tt * Math.PI)])
      }
      const pts = [[s * 8, 15], [s * 11.5, 12.8], [s * 11.5, 11.3], ...bottom]
      add('trim', extrude(pts, 0.55), { pos: [0, 0, z - 0.275], color: C_TRIM })
      // 怪獸滴水嘴（gargoyle）：墩柱頂端往外伸
      const gm = chain(T(px + s * 0.8, 12.4, z), RY(s > 0 ? Math.PI / 2 : -Math.PI / 2), RX(0.25))
      boxM('trim', 0.28, 0.28, 1.0, gm, { color: C_DARKTRIM })
      boxM('trim', 0.36, 0.32, 0.36, gm.clone().multiply(T(0, 0.05, 0.6)), { color: C_DARKTRIM })
      boxM('dark', 0.2, 0.06, 0.1, gm.clone().multiply(T(0, -0.02, 0.79)), { color: 0x101014 })
      ;[-1, 1].forEach(e => add('trim', new THREE.ConeGeometry(0.05, 0.18, 4), { matrix: gm.clone().multiply(T(e * 0.12, 0.27, 0.55)), color: C_DARKTRIM }))
      ;[-1, 1].forEach(e => add('trim', new THREE.ConeGeometry(0.12, 0.6, 4), { matrix: gm.clone().multiply(T(e * 0.18, 0.1, 0.1)).multiply(RZ(e * -1.2)), color: C_DARKTRIM }))
      if (i % 3 === 1) ivy(face, px + side * 0.66, z, 1, 4, 4)
    }
    // 牆頂的簷 + 托架
    boxB('trim', 0.8, 0.45, len + 0.4, side * (hw + 0.1), wallH - 0.45, (front + back) / 2, { color: C_TRIM })
    for (let z = front - 0.5; z > back; z -= 0.9) boxB('trim', 0.4, 0.35, 0.22, side * (hw + 0.2), wallH - 0.8, z, { color: C_DARKTRIM })
  })
  // 後牆（玫瑰窗）+ 角落扶壁
  add('stone', extrude([[-hw, 0], [hw, 0], [hw, wallH], [0, ridge], [-hw, wallH]], t, [circlePts(0, 12, 3)]), { pos: [0, 0, back], color: C_STONE, jitter: 0.03 })
  const disc = new THREE.ShapeGeometry(shapeOf(circlePts(0, 0, 3, 48)))
  add('glassRose', disc, { matrix: chain(T(0, 12, back + t / 2), RY(Math.PI)), uvFn: (x, y) => [x / 6 + 0.5, y / 6 + 0.5], jitter: 0 })
  add('trim', new THREE.TorusGeometry(3, 0.18, 6, 48), { pos: [0, 12, back + t / 2], color: C_TRIM })
  add('trim', new THREE.TorusGeometry(3.35, 0.15, 6, 48), { pos: [0, 12, back - 0.1], color: C_DARKTRIM })
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2
    box('trim', 0.08, 1.65, 0.2, Math.cos(a) * 2.17, 12 + Math.sin(a) * 2.17, back + t / 2, { rot: [0, 0, a - Math.PI / 2], color: C_TRIM })
  }
  add('trim', new THREE.TorusGeometry(1.35, 0.07, 6, 32), { pos: [0, 12, back + t / 2], color: C_TRIM })
  ;[-hw, hw].forEach(x => {
    boxB('trim', 1.3, 13, 1.6, x, 0, back - 0.6, { color: C_TRIM })
    pinnacle(x, 13, back - 0.6, 0.8, 1.2, 3)
  })
  decal('grime', '-z', 0, 0, back, 16, 2.6)
  ;[[-1, 1], [1, 1]].forEach(([s]) => {
    beam('trim', [s * (hw + 0.2), wallH], [0, ridge + 0.25], 0.5, 1.4, back + t / 2, { color: C_TRIM })
  })
  // 屋頂：石板瓦（uv 沿坡面）
  const rise = ridge - wallH
  const slopeLen = Math.hypot(hw, rise)
  const ang = Math.atan2(rise, hw)
  const th = 0.45
  ;[-1, 1].forEach(side => {
    const m = chain(T(side * (hw / 2 + Math.sin(ang) * th / 2), wallH + rise / 2 + Math.cos(ang) * th / 2, (front + back) / 2), RZ(-side * ang))
    add('roof', new THREE.BoxGeometry(slopeLen + 0.8, th, len + 1.2), { matrix: m, color: 0x9aa0a8, jitter: 0.02, uvFn: (x, y, z) => [z / 2, -side * x / 2] })
    // 屋頂上的小老虎窗
    for (let i = 1; i < bays; i += 2) {
      const z = front - i * bay - bay / 2
      const dm = chain(T(side * 4.2, 18.4, z), RY(side > 0 ? Math.PI / 2 : -Math.PI / 2))
      boxM('trim', 1.2, 1.4, 1.6, dm, { color: C_TRIM })
      add('roof', new THREE.ConeGeometry(0.95, 1.1, 4), { matrix: dm.clone().multiply(T(0, 1.2, 0)).multiply(RY(Math.PI / 4)), color: 0x9aa0a8, uvFn: (x, y, z2) => [x + z2, y] })
      lancetWindow(0.45, 0.5, dm.clone().multiply(T(0, -0.55, 0.81)), { glass: false, tracery: false })
    }
  })
  // 屋脊 + 鐵製脊飾
  boxB('roof', 0.5, 0.45, len + 1.2, 0, ridge - 0.1, (front + back) / 2, { color: 0x7a8088, uvFn: (x, y, z) => [z / 2, x] })
  for (let z = front - 0.6; z > back; z -= 0.8) add('iron', new THREE.ConeGeometry(0.07, 0.5, 4), { pos: [0, ridge + 0.6, z], color: 0x2a2a2e })
  // 交叉處的小尖塔（八角）
  add('roof', new THREE.CylinderGeometry(1, 1, 3.2, 8), { pos: [0, ridge + 1.6, -34], color: 0x9aa0a8, uvFn: (x, y, z) => [(Math.atan2(z, x) + Math.PI), y / 2] })
  for (let e = 0; e < 8; e++) {
    const a = (e / 8) * Math.PI * 2 + Math.PI / 8
    add('dark', new THREE.PlaneGeometry(0.35, 1.6), { matrix: chain(T(Math.cos(a) * 0.93, ridge + 1.8, -34 + Math.sin(a) * 0.93), RY(Math.PI / 2 - a)), color: 0x0e0e12, jitter: 0 })
  }
  add('roof', new THREE.ConeGeometry(1.15, 9, 8), { pos: [0, ridge + 3.2 + 4.5, -34], color: 0x9aa0a8, uvFn: (x, y, z) => [(Math.atan2(z, x) + Math.PI), y / 2] })
  add('gold', new THREE.SphereGeometry(0.16, 8, 6), { pos: [0, ridge + 12.4, -34], color: 0xa0823a })
}

// ================= 大教堂：室內 =================
{
  const { hw, front, back, t } = NAVE
  const inX = hw - t
  const z0 = front - t
  const z1 = back + t
  // 地板：舊棋盤格
  const tile = 0.85
  for (let x = -inX; x < inX - 0.01; x += tile) {
    for (let z = z1; z < z0 - 0.01; z += tile) {
      const w = Math.min(tile, inX - x)
      const d = Math.min(tile, z0 - z)
      const isDark = (Math.round((x + inX) / tile) + Math.round((z - z1) / tile)) % 2 === 0
      boxB('paving', w - 0.015, 0.12, d - 0.015, x + w / 2, -0.12 + range(-0.006, 0), z + d / 2, { color: isDark ? 0x48433c : 0x9a9284, jitter: 0.06 })
    }
  }
  boxB('paving', inX * 2, 0.05, z0 - z1, 0, -0.16, (z0 + z1) / 2, { color: 0x1e1c1a, jitter: 0 })
  // 紅地毯（舊、暗）
  boxB('cloth', 1.8, 0.02, 30, 0, 0, -30.5, { color: 0x4a1216, jitter: 0 })
  boxB('cloth', 1.5, 0.015, 0.05, 0, 0.005, -15.48, { color: 0x6a5020, jitter: 0 })

  // 束柱（中間粗柱 + 四根細柱）+ 柱頭
  const colX = 4.6
  const colZ = []
  for (let z = -17; z >= -45; z -= 4.67) colZ.push(z)
  const archTop = 10
  ;[-1, 1].forEach(side => {
    colZ.forEach(z => {
      const x = side * colX
      add('trim', new THREE.CylinderGeometry(0.85, 0.9, 0.5, 8), { pos: [x, 0.25, z], color: C_DARKTRIM })
      add('trim', new THREE.CylinderGeometry(0.46, 0.5, archTop - 0.5, 12), { pos: [x, 0.5 + (archTop - 0.5) / 2, z], color: C_TRIM })
      ;[[0.5, 0], [-0.5, 0], [0, 0.5], [0, -0.5]].forEach(([dx, dz]) => add('trim', new THREE.CylinderGeometry(0.14, 0.15, archTop - 0.5, 8), { pos: [x + dx, 0.5 + (archTop - 0.5) / 2, z + dz], color: C_TRIM }))
      // 往上延伸到拱頂的細柱（中殿那側）
      add('trim', new THREE.CylinderGeometry(0.13, 0.13, 4.5, 8), { pos: [x - side * 0.5, archTop + 2.25, z], color: C_TRIM })
      add('trim', new THREE.CylinderGeometry(0.85, 0.6, 0.55, 8), { pos: [x, archTop - 0.2, z], color: C_DARKTRIM })
      decal('grime', side > 0 ? '-x' : '+x', x - side * 0.5, 0.5, z, 0.9, 1.4, 0.16)
    })
    // 拱廊牆：柱子之間挖尖拱（∩ 形，用多邊形）
    const zs = colZ[0] + 1.6
    const ze = colZ[colZ.length - 1] - 1.6
    const L = zs - ze
    const H = 4.5
    const pts = [[0, H], [L, H], [L, 0]]
    for (let i = colZ.length - 2; i >= 0; i--) {
      const cx = zs - (colZ[i] + colZ[i + 1]) / 2
      const w = 3.5
      archPts(cx, 0, w, 0, w, 10).reverse().forEach(p => pts.push(p))
    }
    pts.push([0, 0])
    add('stone', extrude(pts, 0.7), { matrix: chain(T(side * colX - 0.35, archTop, zs), RY(Math.PI / 2)), color: C_STONE, jitter: 0.03 })
    // 拱的線腳
    for (let i = 0; i < colZ.length - 1; i++) {
      const cz = (colZ[i] + colZ[i + 1]) / 2
      add('trim', extrude(archRingPts(0, 0, 3.7, 3.5, 0), 0.9), { matrix: chain(T(side * colX - 0.45, archTop, cz), RY(Math.PI / 2)), color: C_TRIM })
      // 拱廊上方的盲拱（深色小尖拱列，triforium）
      for (let k = -1; k <= 1; k++) {
        const fm = chain(T(side * (colX - 0.36), archTop + 3.3, cz + k * 1.1), RY(side > 0 ? -Math.PI / 2 : Math.PI / 2))
        lancetWindow(0.6, 0.5, fm, { glass: false, tracery: false })
      }
    }
    // 側廊天花板
    boxB('stone', inX - colX, 0.3, L, side * (colX + (inX - colX) / 2), archTop + 0.3, (zs + ze) / 2, { color: 0x7a746a })
  })
  // 中殿的尖拱拱頂（扁一點的尖拱：半徑 = 寬 × 0.6）+ 橫向肋拱 + 屋脊肋
  const vw = colX * 2
  const vy = archTop + 4.5
  const ratio = 0.6
  add('stone', extrude(archRingPts(0, vy, vw + 0.7, vw, 0, ratio), z0 - z1), { pos: [0, 0, z1], color: 0x8a8478, jitter: 0.03 })
  colZ.forEach(z => add('trim', extrude(archRingPts(0, vy, vw, vw - 0.5, 0, ratio), 0.4), { pos: [0, 0, z - 0.2], color: C_TRIM }))
  const apex = vy + archApex(vw, 0, vw * ratio)
  boxB('trim', 0.3, 0.25, z0 - z1, 0, apex - 0.25, (z0 + z1) / 2, { color: C_TRIM })
  colZ.forEach(z => add('trim', new THREE.CylinderGeometry(0.35, 0.3, 0.35, 8), { pos: [0, apex - 0.3, z], color: C_DARKTRIM }))
  // 牆腳污漬
  ;[-1, 1].forEach(s => decal('grime', s > 0 ? '-x' : '+x', s * inX, 0, (z0 + z1) / 2, z0 - z1, 2))
  // 門內側的牆腳污漬：避開門口（貼片橫過門口的話，遊戲的碰撞會把它當成一道透明牆）
  ;[-1, 1].forEach(s => decal('grime', '-z', s * (inX + DOOR.w / 2) / 2, 0, z0, inX - DOOR.w / 2, 2))
  decal('grime', '+z', 0, 0, z1, 2 * inX, 2)

  // 長椅：全部面向祭壇（祭壇在 -z，靠背在 +z 那側）；放在柱子內側（柱子 x ±4.6），中間留走道
  for (let z = -18.5; z >= -40; z -= 1.7) {
    ;[-1, 1].forEach(side => {
      const base = chain(T(side * 2.45, 0, z), RY(range(-0.02, 0.02)))
      boxM('wood', 2.3, 0.08, 0.45, base.clone().multiply(T(0, 0.46, 0)), { color: 0x9a7458 })
      boxM('wood', 2.3, 0.55, 0.07, base.clone().multiply(T(0, 0.78, 0.25)), { color: 0x8a6650 })
      ;[-1.1, 1.1].forEach(dx => boxM('wood', 0.08, 0.95, 0.5, base.clone().multiply(T(dx, 0.475, 0.02)), { color: 0x7e5c46 }))
    })
  }
  // 地上的碎石
  for (let i = 0; i < 26; i++) {
    const x = range(-6.2, 6.2)
    const z = range(-48, -15)
    if (Math.abs(x) < 1) continue
    const s = range(0.12, 0.4)
    boxB('trim', s, s * 0.7, s * range(0.7, 1.3), x, -0.02, z, { rot: [range(-0.4, 0.4), rnd() * 3, range(-0.4, 0.4)], color: C_DARKTRIM })
  }
  // 祭壇：台階、祭壇桌、紅布、十字架、燭台、旗幟、火盆
  boxB('trim', inX * 2, 0.2, 6.5, 0, 0, z1 + 3.25, { color: 0x7a746a })
  boxB('trim', inX * 2, 0.2, 5.2, 0, 0.2, z1 + 2.6, { color: 0x7a746a })
  boxB('trim', 3.2, 1, 1.2, 0, 0.4, z1 + 2.6, { color: 0x9a9284 })
  for (let k = -1; k <= 1; k++) lancetWindow(0.6, 0.35, T(k * 0.9, 0.5, z1 + 3.21), { glass: false, tracery: false })
  boxB('cloth', 3.3, 0.04, 1.3, 0, 1.4, z1 + 2.6, { color: 0x5a1418, jitter: 0 })
  boxB('cloth', 1.0, 0.9, 0.02, 0, 0.55, z1 + 3.26, { color: 0x5a1418, jitter: 0 })
  box('gold', 0.24, 3.6, 0.22, 0, 6.6, z1 + 0.15, { color: 0xa0823a })
  box('gold', 1.9, 0.24, 0.22, 0, 7.5, z1 + 0.15, { color: 0xa0823a })
  add('gold', new THREE.TorusGeometry(0.55, 0.05, 6, 24), { pos: [0, 7.5, z1 + 0.2], color: 0xa0823a })
  ;[-1.3, -0.65, 0.65, 1.3].forEach(dx => candle(dx, 1.44, z1 + 2.6, 0.25))
  ;[-1, 1].forEach(s => {
    candelabra(s * 2.6, 0.4, z1 + 2.2)
    hangBanner(s * 3.4, 10, z1, '+z', 1.4, 5.5)
    brazier(s * 5.2, z1 + 5, 0.8, 0.2) // 放在第一層台階上
  })
  // 吊燈
  ;[-22, -30, -38, -45].forEach(z => {
    cylBetween('iron', [0, apex - 0.4, z], [0, 9.5, z], 0.025, 0.025, 6, { color: 0x2a2a2e })
    add('iron', new THREE.TorusGeometry(1.1, 0.05, 6, 28), { pos: [0, 9.5, z], rot: [Math.PI / 2, 0, 0], color: 0x2a2a2e })
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2
      cylBetween('iron', [0, 10.6, z], [Math.cos(a) * 1.1, 9.5, z + Math.sin(a) * 1.1], 0.015, 0.015, 4, { color: 0x2a2a2e })
    }
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2
      candle(Math.cos(a) * 1.1, 9.55, z + Math.sin(a) * 1.1, 0.15)
    }
  })
  // 柱子上的壁燭台
  colZ.forEach((z, i) => {
    if (i % 2) return
    ;[-1, 1].forEach(side => {
      const x = side * (colX - 0.66)
      cylBetween('iron', [x + side * 0.1, 3.3, z], [x - side * 0.25, 3.6, z], 0.03, 0.03, 4, { color: 0x2a2a2e })
      candle(x - side * 0.28, 3.6, z, 0.2)
    })
  })
}

// ================= 蠟燭、燭台、火盆、燈柱 =================
function flame(x, y, z, h, r) {
  add('fire', new THREE.ConeGeometry(r, h, 6), { pos: [x, y + h / 2, z], rot: [range(-0.1, 0.1), rnd() * 3, range(-0.1, 0.1)], jitter: 0 })
  add('fireCore', new THREE.ConeGeometry(r * 0.5, h * 0.6, 6), { pos: [x, y + h * 0.3, z], jitter: 0 })
}
function candle(x, y, z, h) {
  cylBetween('cloth', [x, y, z], [x, y + h, z], 0.03, 0.028, 6, { color: 0xd8cfb8, jitter: 0.05 })
  flame(x, y + h + 0.01, z, 0.07, 0.018)
}
function candelabra(x, y, z) {
  boxB('iron', 0.4, 0.06, 0.4, x, y, z, { color: 0x2a2a2e })
  cylBetween('iron', [x, y, z], [x, y + 1.6, z], 0.04, 0.03, 6, { color: 0x2a2a2e })
  cylBetween('iron', [x - 0.4, y + 1.6, z], [x + 0.4, y + 1.6, z], 0.025, 0.025, 4, { color: 0x2a2a2e })
  ;[-0.4, 0, 0.4].forEach(dx => {
    add('iron', new THREE.CylinderGeometry(0.06, 0.03, 0.06, 6), { pos: [x + dx, y + 1.63, z], color: 0x2a2a2e })
    candle(x + dx, y + 1.66, z, 0.22)
  })
}
/** 火盆：石墩 + 鐵盆 + 炭火 + 燒剩的木柴（沒有火焰），上方放一個暖色光源 */
function brazier(x, z, s = 1, y = 0) {
  add('trim', new THREE.CylinderGeometry(0.36 * s, 0.48 * s, 0.9 * s, 8), { pos: [x, y + 0.45 * s, z], color: C_DARKTRIM })
  add('trim', new THREE.CylinderGeometry(0.44 * s, 0.44 * s, 0.1 * s, 8), { pos: [x, y + 0.92 * s, z], color: C_TRIM })
  const by = y + 0.97 * s
  const profile = [[0.1, 0], [0.42, 0.06], [0.6, 0.26], [0.66, 0.42], [0.6, 0.42], [0.54, 0.3], [0.38, 0.13], [0, 0.11]].map(([r, h]) => new THREE.Vector2(r * s, h * s))
  add('iron', new THREE.LatheGeometry(profile, 12), { pos: [x, by, z], color: 0x2c2a2a })
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2
    add('iron', new THREE.ConeGeometry(0.04 * s, 0.22 * s, 4), { pos: [x + Math.cos(a) * 0.63 * s, by + 0.52 * s, z + Math.sin(a) * 0.63 * s], color: 0x2c2a2a })
  }
  for (let i = 0; i < 9; i++) {
    const a = rnd() * Math.PI * 2
    const r = rnd() * 0.4 * s
    add('ember', new THREE.IcosahedronGeometry(range(0.07, 0.12) * s, 0), { pos: [x + Math.cos(a) * r, by + 0.3 * s, z + Math.sin(a) * r], jitter: 0 })
  }
  // 燒剩的木柴：交叉疊在炭火上，燒焦（深色）
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI + range(-0.2, 0.2)
    const len = range(0.55, 0.8) * s
    const h = by + (0.33 + (i % 2) * 0.07) * s
    const dx = Math.cos(a) * len / 2
    const dz = Math.sin(a) * len / 2
    const ox = range(-0.08, 0.08) * s
    const oz = range(-0.08, 0.08) * s
    cylBetween('wood', [x + ox - dx, h + range(-0.03, 0.03) * s, z + oz - dz], [x + ox + dx, h + range(-0.03, 0.06) * s, z + oz + dz], range(0.045, 0.07) * s, range(0.035, 0.06) * s, 6, { color: 0x2a2018, jitter: 0.2 })
  }
  // 炭火上的灰燼
  for (let i = 0; i < 6; i++) {
    const a = rnd() * Math.PI * 2
    const r = rnd() * 0.35 * s
    add('trim', new THREE.IcosahedronGeometry(range(0.04, 0.08) * s, 0), { pos: [x + Math.cos(a) * r, by + 0.33 * s, z + Math.sin(a) * r], color: 0x5a5650, jitter: 0.15 })
  }
  LAMPS.push({ kind: 'brazier', pos: [x, by + 1.3 * s, z], color: 0xff7a30, intensity: 12 * s, distance: 14 * s })
}
/** 哥德式燈柱：石座 + 鐵柱 + 彎臂吊燈籠 */
function lanternPost(x, z, dir) {
  add('trim', new THREE.CylinderGeometry(0.22, 0.28, 0.4, 8), { pos: [x, 0.2, z], color: C_DARKTRIM })
  cylBetween('iron', [x, 0.4, z], [x, 3.4, z], 0.06, 0.045, 8, { color: 0x26262a })
  add('iron', new THREE.ConeGeometry(0.07, 0.3, 4), { pos: [x, 3.55, z], color: 0x26262a })
  cylBetween('iron', [x, 3.2, z], [x + dir * 0.55, 3.2, z], 0.03, 0.03, 4, { color: 0x26262a })
  cylBetween('iron', [x, 2.8, z], [x + dir * 0.35, 3.2, z], 0.02, 0.02, 4, { color: 0x26262a })
  const lx = x + dir * 0.55
  const ly = 2.65
  boxB('lantern', 0.2, 0.32, 0.2, lx, ly, z, { jitter: 0 })
  ;[[-1, -1], [-1, 1], [1, -1], [1, 1]].forEach(([dx, dz]) => cylBetween('iron', [lx + dx * 0.12, ly, z + dz * 0.12], [lx + dx * 0.12, ly + 0.34, z + dz * 0.12], 0.015, 0.015, 4, { color: 0x26262a }))
  boxB('iron', 0.3, 0.04, 0.3, lx, ly - 0.04, z, { color: 0x26262a })
  add('iron', new THREE.ConeGeometry(0.22, 0.25, 4), { pos: [lx, ly + 0.46, z], rot: [0, Math.PI / 4, 0], color: 0x26262a })
  cylBetween('iron', [lx, ly + 0.58, z], [lx, 3.2, z], 0.015, 0.015, 4, { color: 0x26262a })
  LAMPS.push({ kind: 'lantern', pos: [lx, ly - 0.15, z], color: 0xffb060, intensity: 5, distance: 10 })
}

// ================= 雕像 =================
/** 局部座標的工具：base = 雕像的擺放矩陣 */
function statueKit(base) {
  const put = (mat, geom, [px, py, pz], rot = [0, 0, 0], color = 0x9a958a, scale = [1, 1, 1]) => {
    const local = M4().compose(V3(px, py, pz), new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot)), V3(...scale))
    add(mat, geom, { matrix: base.clone().multiply(local), color, jitter: 0.03 })
  }
  const cyl = (mat, a, b, r1, r2 = r1, color = 0x9a958a) => cylBetween(mat, V3(...a).applyMatrix4(base).toArray(), V3(...b).applyMatrix4(base).toArray(), r1 * scaleOf(base), r2 * scaleOf(base), 10, { color, jitter: 0.03 })
  return { put, cyl }
}
const scaleOf = m => V3().setFromMatrixColumn(m, 0).length()
function pedestal(put, faceGrime) {
  put('trim', new THREE.BoxGeometry(1.9, 0.35, 1.9), [0, 0.175, 0], [0, 0, 0], C_DARKTRIM)
  put('trim', new THREE.BoxGeometry(1.4, 1.3, 1.4), [0, 1.0, 0], [0, 0, 0], C_TRIM)
  put('trim', new THREE.BoxGeometry(1.7, 0.22, 1.7), [0, 1.76, 0], [0, 0, 0], C_DARKTRIM)
  put('trim', new THREE.BoxGeometry(1.56, 0.12, 1.56), [0, 1.93, 0], [0, 0, 0], C_TRIM)
  // 正面的尖拱浮雕框
  put('dark', new THREE.ShapeGeometry(shapeOf(archPts(0, 0, 0.6, 0.35, 0.6, 8))), [0, 0.6, 0.705], [0, 0, 0], 0x18171a)
  put('trim', extrude(archRingPts(0, 0, 0.8, 0.6, 0.35), 0.08), [0, 0.6, 0.68], [0, 0, 0], C_TRIM)
  faceGrime()
}
/** 祈禱天使：兜帽、雙手合十、收起的翅膀、尖刺光環 */
function angel(x, z, faceY, s = 1) {
  const base = chain(T(x, 0, z), RY(faceY), S(s))
  const { put, cyl } = statueKit(base)
  pedestal(put, () => {})
  const y0 = 2.0
  put('statue', new THREE.CylinderGeometry(0.34, 0.62, 1.5, 16), [0, y0 + 0.75, 0])
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2
    put('statue', new THREE.CylinderGeometry(0.05, 0.08, 1.45, 6), [Math.cos(a) * 0.5, y0 + 0.72, Math.sin(a) * 0.5], [Math.sin(a) * -0.12, 0, Math.cos(a) * 0.12])
  }
  put('statue', new THREE.CylinderGeometry(0.33, 0.36, 0.62, 14), [0, y0 + 1.8, 0])
  put('statue', new THREE.SphereGeometry(0.36, 14, 8), [0, y0 + 2.08, 0], [0, 0, 0], 0x9a958a, [1.2, 0.45, 0.85])
  // 頭（低頭）+ 兜帽
  put('statue', new THREE.SphereGeometry(0.17, 12, 8), [0, y0 + 2.33, 0.06], [0.35, 0, 0])
  put('statue', new THREE.SphereGeometry(0.26, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.6), [0, y0 + 2.34, -0.02], [0.4, 0, 0])
  put('statue', new THREE.CylinderGeometry(0.26, 0.36, 0.5, 14, 1, true), [0, y0 + 2.1, -0.04], [0.15, 0, 0])
  // 手臂往前、雙手合十
  ;[-1, 1].forEach(e => {
    cyl('statue', [e * 0.34, y0 + 2.0, 0], [e * 0.26, y0 + 1.68, 0.2], 0.1, 0.09)
    cyl('statue', [e * 0.26, y0 + 1.68, 0.2], [e * 0.05, y0 + 1.86, 0.36], 0.09, 0.07)
    put('statue', new THREE.BoxGeometry(0.07, 0.24, 0.05), [e * 0.03, y0 + 1.97, 0.37], [0.2, 0, e * -0.08])
  })
  // 袖子垂下來的布
  ;[-1, 1].forEach(e => put('statue', new THREE.ConeGeometry(0.16, 0.55, 8), [e * 0.24, y0 + 1.48, 0.22], [0.2, 0, 0]))
  // 翅膀（收起）：前緣從肩胛往上、往外、往後到「腕」，羽毛從前緣往下垂，越外側越長
  ;[-1, 1].forEach(e => {
    const root = V3(e * 0.2, y0 + 2.0, -0.3)
    const wrist = V3(e * 0.72, y0 + 3.0, -0.78)
    const edge = wrist.clone().sub(root)
    cylBetween('statue', root.clone().applyMatrix4(base).toArray(), wrist.clone().applyMatrix4(base).toArray(), 0.08 * s, 0.05 * s, 8, { color: 0x9a958a, jitter: 0.03 })
    const feather = (anchor, dir, L, w, push) => {
      const across = edge.clone().normalize()
      const thick = across.clone().cross(dir).normalize()
      const wAxis = thick.clone().cross(dir).normalize()
      const mm = M4().makeBasis(wAxis.multiplyScalar(w), dir.clone().multiplyScalar(L / 2), thick.clone().multiplyScalar(0.045))
      mm.setPosition(anchor.clone().add(dir.clone().multiplyScalar(L / 2)).add(V3(e * push, 0, -push * 0.5)))
      add('statue', new THREE.SphereGeometry(1, 10, 6), { matrix: base.clone().multiply(mm), color: 0x9a958a, jitter: 0.03 })
    }
    // 長羽（往下垂到小腿）
    for (let k = 0; k < 11; k++) {
      const t2 = k / 10
      const anchor = root.clone().addScaledVector(edge, t2)
      anchor.y += Math.sin(t2 * Math.PI) * 0.12
      const dir = V3(e * lerp(0.05, 0.22, t2), -1, lerp(-0.1, -0.32, t2)).normalize()
      feather(anchor, dir, lerp(0.85, 2.3, Math.pow(t2, 0.85)), 0.15, k * 0.012)
    }
    // 覆羽（短，蓋在長羽外面）
    for (let k = 0; k < 9; k++) {
      const t2 = (k + 0.5) / 9
      const anchor = root.clone().addScaledVector(edge, t2)
      anchor.y += Math.sin(t2 * Math.PI) * 0.12 + 0.05
      const dir = V3(e * 0.18, -1, -0.15).normalize()
      feather(anchor, dir, lerp(0.45, 0.8, t2), 0.13, 0.07)
    }
  })
  // 尖刺光環
  const hy = y0 + 2.55
  put('statue', new THREE.TorusGeometry(0.42, 0.035, 6, 32), [0, hy, -0.32])
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2
    put('statue', new THREE.ConeGeometry(0.035, 0.26 + (i % 2) * 0.12, 4), [Math.cos(a) * 0.55, hy + Math.sin(a) * 0.55, -0.32], [0, 0, a - Math.PI / 2])
  }
}
/** 騎士：大頭盔、披風、雙手扶著插在地上的劍、盾牌 */
function knight(x, z, faceY, s = 1) {
  const base = chain(T(x, 0, z), RY(faceY), S(s))
  const { put, cyl } = statueKit(base)
  pedestal(put, () => {})
  const y0 = 2.0
  put('statue', new THREE.CylinderGeometry(0.32, 0.5, 1.35, 14), [0, y0 + 0.68, 0])
  put('statue', new THREE.CylinderGeometry(0.36, 0.32, 0.65, 14), [0, y0 + 1.68, 0])
  put('statue', new THREE.SphereGeometry(0.38, 14, 8), [0, y0 + 1.98, 0], [0, 0, 0], 0x9a958a, [1.25, 0.5, 0.85])
  // 肩甲
  ;[-1, 1].forEach(e => put('statue', new THREE.SphereGeometry(0.2, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), [e * 0.42, y0 + 1.98, 0], [0, 0, e * -0.5]))
  // 大頭盔：圓柱 + 平頂 + 眼縫 + 頂飾
  put('statue', new THREE.CylinderGeometry(0.19, 0.21, 0.4, 14), [0, y0 + 2.3, 0])
  put('statue', new THREE.CylinderGeometry(0.15, 0.19, 0.08, 14), [0, y0 + 2.54, 0])
  put('dark', new THREE.BoxGeometry(0.3, 0.035, 0.05), [0, y0 + 2.36, 0.19], [0, 0, 0], 0x101014)
  put('statue', new THREE.BoxGeometry(0.05, 0.22, 0.32), [0, y0 + 2.66, -0.02])
  // 手臂 → 劍柄
  ;[-1, 1].forEach(e => {
    cyl('statue', [e * 0.42, y0 + 1.9, 0], [e * 0.3, y0 + 1.5, 0.25], 0.1, 0.09)
    cyl('statue', [e * 0.3, y0 + 1.5, 0.25], [e * 0.06, y0 + 1.42, 0.44], 0.09, 0.08)
  })
  put('statue', new THREE.SphereGeometry(0.1, 8, 6), [0, y0 + 1.44, 0.45])
  put('statue', new THREE.BoxGeometry(0.1, 1.35, 0.03), [0, y0 + 0.62, 0.48])
  put('statue', new THREE.BoxGeometry(0.6, 0.07, 0.09), [0, y0 + 1.3, 0.47])
  put('statue', new THREE.CylinderGeometry(0.035, 0.035, 0.26, 6), [0, y0 + 1.5, 0.46])
  put('statue', new THREE.SphereGeometry(0.065, 8, 6), [0, y0 + 1.66, 0.46])
  // 披風：幾條直的褶子
  for (let i = -3; i <= 3; i++) put('statue', new THREE.CylinderGeometry(0.07, 0.11, 1.95, 6), [i * 0.13, y0 + 1.0, -0.42 - Math.abs(i) * -0.03], [0.1, 0, 0])
  // 盾牌（背在左側）
  put('statue', new THREE.CylinderGeometry(0.42, 0.42, 0.07, 3), [-0.58, y0 + 1.25, 0.05], [Math.PI / 2, 0, Math.PI], 0x9a958a, [1, 1, 1.35])
  put('statue', new THREE.BoxGeometry(0.05, 0.5, 0.04), [-0.62, y0 + 1.3, 0.1], [0, 0, 0])
  put('statue', new THREE.BoxGeometry(0.34, 0.05, 0.04), [-0.62, y0 + 1.38, 0.1], [0, 0, 0])
}
// 石道兩側：第一對大天使，之後天使、騎士交錯
for (let i = 0; i < 6; i++) {
  const z = i === 0 ? 7 : 8 + i * 6
  const big = i === 0 ? 1.4 : 1
  const x = i === 0 ? 5.2 : 4.6
  ;[[-1, Math.PI / 2], [1, -Math.PI / 2]].forEach(([s, face]) => {
    const isAngel = i === 0 || (i + (s > 0 ? 1 : 0)) % 2 === 0
    ;(isAngel ? angel : knight)(s * x, z, face, big)
    // 台座污漬（四面）+ 草 + 偶爾藤蔓
    const hs = 0.7 * big
    ;[['+x', s * x + hs, z], ['-x', s * x - hs, z], ['+z', s * x, z + hs], ['-z', s * x, z - hs]].forEach(([f, fx, fz]) => decal('grime', f, fx, 0.35 * big, fz, 1.4 * big, 1.1 * big, 0.02))
    for (let k = 0; k < 10; k++) grassTuft(s * x + range(-1.1, 1.1) * big, z + range(-1.1, 1.1) * big, range(0.8, 1.3), -0.04)
    if (rnd() < 0.5) ivy(s > 0 ? '-x' : '+x', s * x - s * hs, z, 1, 1.6 * big, 3)
  })
}
// 大天使前面的火盆
;[-1, 1].forEach(s => brazier(s * 3.6, 4.9, 0.9))

// ================= 廣場周圍 =================
;[[-12.5, 3.6], [12.5, 3.6], [-6.4, -10.4], [6.4, -10.4]].forEach(([x, z]) => brazier(x, z, 1))
for (let i = 0; i < 5; i++) [-1, 1].forEach(s => lanternPost(s * 3.5, 11 + i * 6, -s)) // 雕像之間
// 廣場兩側的殘破矮牆
;[-1, 1].forEach(s => {
  for (let z = -11; z < 4.5; z += 1.0) {
    if (rnd() < 0.18) continue
    const h = range(0.4, 1.1) * (z > 0 ? 0.6 : 1)
    boxB('trim', 0.7, h, 0.96, s * 15, -0.05, z, { rot: [0, range(-0.04, 0.04), range(-0.04, 0.04)], color: C_TRIM })
    if (rnd() < 0.5) grassTuft(s * 15 + range(-0.6, 0.6), z, 1.2, -0.04)
  }
})
// 碎石堆
function rubble(cx, cz, r, count) {
  for (let i = 0; i < count; i++) {
    const a = rnd() * Math.PI * 2
    const d = Math.sqrt(rnd()) * r
    const s = range(0.15, 0.6) * (1 - d / r * 0.5)
    boxB('trim', s * range(0.8, 1.6), s * range(0.5, 1), s, cx + Math.cos(a) * d, -0.05 - s * 0.15, cz + Math.sin(a) * d, { rot: [range(-0.5, 0.5), rnd() * 3, range(-0.5, 0.5)], color: rnd() < 0.5 ? C_TRIM : C_DARKTRIM })
    if (rnd() < 0.3) grassTuft(cx + Math.cos(a) * d, cz + Math.sin(a) * d, 0.8, -0.04)
  }
}
rubble(-15.5, -14, 1.6, 22)
rubble(15.8, -18, 1.4, 16)
rubble(-13.5, -40, 1.5, 18)
rubble(14, 5.2, 1.0, 10)
// 倒在草地上的小尖塔
{
  const m = chain(T(19, 0.45, -6), RY(0.6), RZ(Math.PI / 2 - 0.08))
  boxM('trim', 0.8, 2.2, 0.8, m.clone().multiply(T(0, 1.1, 0)), { color: C_TRIM })
  add('trim', new THREE.ConeGeometry(0.5, 2.6, 4), { matrix: m.clone().multiply(T(0, 3.5, 0)).multiply(RY(Math.PI / 4)), color: C_TRIM })
  rubble(19.5, -5.2, 1.3, 12)
}

// ================= 墓園（左側草地） =================
for (let row = 0; row < 4; row++) {
  for (let col = 0; col < 6; col++) {
    if (rnd() < 0.15) continue
    const x = -22 - col * 2.2 + range(-0.3, 0.3)
    const z = -14 - row * 3 + range(-0.3, 0.3)
    const lean = [range(-0.15, 0.15), range(-0.2, 0.2), range(-0.12, 0.12)]
    const m = chain(T(x, -0.1, z), RY(lean[1]), RX(lean[0]), RZ(lean[2]))
    if (rnd() < 0.3) {
      // 十字架墓碑
      boxM('trim', 0.18, 1.3, 0.15, m.clone().multiply(T(0, 0.65, 0)), { color: C_TRIM })
      boxM('trim', 0.7, 0.16, 0.15, m.clone().multiply(T(0, 0.95, 0)), { color: C_TRIM })
    } else {
      const h = range(0.7, 1.1)
      boxM('trim', 0.65, h, 0.16, m.clone().multiply(T(0, h / 2, 0)), { color: C_TRIM })
      add('trim', new THREE.CylinderGeometry(0.325, 0.325, 0.16, 12, 1, false, 0, Math.PI), { matrix: m.clone().multiply(T(0, h, 0)).multiply(RX(Math.PI / 2)).multiply(RY(Math.PI / 2)), color: C_TRIM })
    }
    for (let k = 0; k < 4; k++) grassTuft(x + range(-0.5, 0.5), z + range(-0.3, 0.5), range(0.9, 1.3), -0.04)
  }
}
// 墓園的鐵柵欄
for (let x = -35; x <= -19; x += 0.4) {
  if (x > -28 && x < -26.5) continue
  cylBetween('iron', [x, -0.05, -8.5], [x, 1.1 + (Math.round(x / 0.4) % 2) * 0.1, -8.5], 0.02, 0.02, 4, { color: 0x26262a })
  add('iron', new THREE.ConeGeometry(0.04, 0.12, 4), { pos: [x, 1.18 + (Math.round(x / 0.4) % 2) * 0.1, -8.5], color: 0x26262a })
}
;[0.35, 0.95].forEach(y => cylBetween('iron', [-35, y, -8.5], [-28, y, -8.5], 0.015, 0.015, 4, { color: 0x26262a }))
;[0.35, 0.95].forEach(y => cylBetween('iron', [-26.5, y, -8.5], [-19, y, -8.5], 0.015, 0.015, 4, { color: 0x26262a }))

// ================= 樹 =================
// 葉片：一片片帶透明貼圖的四邊形（正反各一份），法線從葉叢中心往外（整叢的明暗像一團，但看得到一片片葉子）
const cardData = { leafCard: { p: [], n: [], c: [], uv: [] }, needleCard: { p: [], n: [], c: [], uv: [] } }
/** 一片四邊形：center 中心、ax / ay 半邊向量（uv 的 u / v 方向）、法線 nrm、顏色 col（線性） */
function card(mat, center, ax, ay, nrm, col) {
  const d = cardData[mat]
  const P = (sx, sy) => center.clone().addScaledVector(ax, sx).addScaledVector(ay, sy).toArray()
  const q = [[P(-1, -1), [0, 0]], [P(1, -1), [1, 0]], [P(1, 1), [1, 1]], [P(-1, 1), [0, 1]]]
  ;[[0, 1, 2], [0, 2, 3], [0, 2, 1], [0, 3, 2]].forEach(tri => tri.forEach(i => {
    d.p.push(...q[i][0])
    d.n.push(nrm.x, nrm.y, nrm.z)
    d.c.push(...col)
    d.uv.push(...q[i][1])
  }))
}
function addCards(mat) {
  const d = cardData[mat]
  if (!d.p.length) return
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(d.p, 3))
  g.setAttribute('normal', new THREE.Float32BufferAttribute(d.n, 3))
  g.setAttribute('color', new THREE.Float32BufferAttribute(d.c, 3))
  g.setAttribute('uv', new THREE.Float32BufferAttribute(d.uv, 2))
  buckets[mat].push(g)
}
const randDir = () => {
  const y = range(-1, 1)
  const a = rnd() * Math.PI * 2
  const r = Math.sqrt(1 - y * y)
  return V3(Math.cos(a) * r, y, Math.sin(a) * r)
}
// 落葉樹的葉色（線性）：秋天的橘、黃、紅褐，少數還是綠的
const LEAF_COLS = [[0.5, 0.2, 0.04], [0.55, 0.32, 0.06], [0.42, 0.12, 0.04], [0.36, 0.32, 0.08], [0.16, 0.24, 0.06], [0.6, 0.42, 0.1]]
/** 一叢葉子：中心 center、半徑 radius；裡面放一顆小的深色葉團補密度（遠看才不會透光） */
function leafCluster(center, radius, col) {
  const count = Math.round(radius * radius * 20)
  for (let k = 0; k < count; k++) {
    const dir = randDir()
    const r = radius * Math.pow(rnd(), 0.5)
    const pos = center.clone().add(V3(dir.x * r, dir.y * r * 0.75, dir.z * r))
    const size = range(0.32, 0.5)
    const ax = randDir().multiplyScalar(size)
    const ay = ax.clone().cross(randDir()).normalize().multiplyScalar(size)
    const nrm = pos.clone().sub(center).normalize().add(V3(0, 0.45, 0)).normalize()
    const shade = (0.55 + 0.45 * (r / radius)) * range(0.85, 1.15) // 裡面暗、外面亮
    card('leafCard', pos, ax, ay, nrm, col.map(v => v * shade))
  }
  const g = new THREE.IcosahedronGeometry(radius * 0.38, 1)
  add('foliage', g, { pos: center.toArray(), scale: [1, 0.75, 1], color: new THREE.Color().setRGB(col[0] * 0.6, col[1] * 0.6, col[2] * 0.6, THREE.LinearSRGBColorSpace).getHex(), jitter: 0.05 })
}
function branch(start, dir, len, r, depth, kind, col) {
  const end = start.clone().add(dir.clone().multiplyScalar(len))
  cylBetween('bark', start.toArray(), end.toArray(), r, r * 0.68, 6, { color: kind === 'dead' ? 0x6a6058 : 0x5a4636, jitter: 0.1 })
  if (kind === 'leafy' && depth <= 1) leafCluster(end, depth === 0 ? range(1.1, 1.5) : range(0.7, 0.9), col.map(v => v * range(0.9, 1.1)))
  if (depth === 0) return
  const kids = depth > 2 ? 2 : 2 + Math.floor(rnd() * 2)
  for (let k = 0; k < kids; k++) {
    const nd = dir.clone().add(V3(range(-0.9, 0.9), range(0.1, 0.7), range(-0.9, 0.9))).normalize()
    branch(end, nd, len * range(0.6, 0.8), r * 0.62, depth - 1, kind, col)
  }
}
/** 松樹：細長的樹幹 + 一層層往下垂的針葉枝（兩片交叉的針葉貼圖），裡面一個深色圓錐補密度 */
function pine(x, z, h) {
  const base = h * 0.2
  cylBetween('bark', [x, -0.1, z], [x, h * 0.96, z], 0.24, 0.04, 7, { color: 0x4a3a2c })
  const green = pick([[0.05, 0.1, 0.04], [0.06, 0.12, 0.05], [0.05, 0.09, 0.05]])
  const layers = 14
  for (let k = 0; k < layers; k++) {
    const t = k / (layers - 1)
    const y = base + t * (h - base) * 0.92
    const len = lerp(2.6, 0.45, Math.pow(t, 0.9)) * range(0.85, 1.1)
    const n = Math.round(lerp(9, 5, t))
    const rot0 = rnd() * Math.PI * 2
    for (let j = 0; j < n; j++) {
      const a = rot0 + (j / n) * Math.PI * 2 + range(-0.2, 0.2)
      const droop = range(-0.4, -0.12)
      const dir = V3(Math.cos(a) * Math.cos(droop), Math.sin(droop), Math.sin(a) * Math.cos(droop))
      const side = V3(-Math.sin(a), 0, Math.cos(a))
      const shade = range(0.8, 1.2) * (0.7 + 0.4 * t)
      const col = green.map(v => v * shade)
      const spray = (from, d, l, w) => {
        const sd = d.clone().cross(V3(0, 1, 0)).normalize()
        const up = d.clone().cross(sd).normalize()
        const center = from.clone().addScaledVector(d, l / 2)
        const nrm = d.clone().multiplyScalar(0.6).add(V3(0, 0.7, 0)).normalize()
        card('needleCard', center, d.clone().multiplyScalar(l / 2), sd.multiplyScalar(w), nrm, col)
        card('needleCard', center, d.clone().multiplyScalar(l / 2), up.multiplyScalar(w * 0.6), nrm, col.map(v => v * 0.8))
      }
      const from = V3(x, y, z)
      spray(from, dir, len, len * 0.32)
      // 兩支側枝：從枝條中段往兩側斜出去
      ;[-1, 1].forEach(sgn => {
        const sd = dir.clone().addScaledVector(side, sgn * 0.9).normalize()
        sd.y -= 0.1
        spray(from.clone().addScaledVector(dir, len * range(0.3, 0.5)), sd.normalize(), len * 0.5, len * 0.2)
      })
    }
  }
  const core = new THREE.ConeGeometry(0.7, h - base, 7)
  add('foliage', core, { pos: [x, base + (h - base) / 2, z], color: 0x18261a, jitter: 0.1 })
}
let placed = 0
while (placed < 55) {
  const x = range(-62, 62)
  const z = range(-85, 46)
  if (Math.abs(x) < 19 && z > -60 && z < 8) continue
  if (Math.abs(x) < 8 && z >= 0) continue
  if (x < -17 && x > -37 && z < -7 && z > -26) continue
  placed++
  const roll = rnd()
  if (roll < 0.5) pine(x, z, range(7, 12))
  else {
    const kind = roll < 0.88 ? 'leafy' : 'dead'
    branch(V3(x, -0.1, z), V3(range(-0.15, 0.15), 1, range(-0.15, 0.15)).normalize(), range(2.4, 3.6), range(0.25, 0.4), 3, kind, pick(LEAF_COLS))
  }
  if (Math.hypot(x, z + 10) < 45) for (let k = 0; k < 5; k++) grassTuft(x + range(-1.5, 1.5), z + range(-1.5, 1.5), range(1, 1.5), -0.06)
}
// 墓園旁的枯樹
branch(V3(-30, -0.1, -24), V3(0.1, 1, 0).normalize(), 3, 0.38, 4, 'dead')
branch(V3(-19, -0.1, -27), V3(-0.1, 1, 0.1).normalize(), 2.6, 0.32, 4, 'dead')

// ================= 草地上的雜草 =================
for (let i = 0; i < 4200; i++) {
  const a = rnd() * Math.PI * 2
  const d = Math.pow(rnd(), 0.85) * 42
  const x = Math.cos(a) * d
  const z = -10 + Math.sin(a) * d * 1.2
  if (Math.abs(x) < 16 && z > -55 && z < 6) {
    // 教堂、廣場範圍：只長在牆腳
    const nearWall = (Math.abs(Math.abs(x) - 8.3) < 0.4 && z < -12) || (Math.abs(Math.abs(x) - 14.3) < 0.4 && z < -12 && z > -18) || (Math.abs(z + 11.7) < 0.3 && Math.abs(x) > 3.5)
    if (!nearWall) continue
  }
  if (Math.abs(x) < 3 && z > 4) continue
  grassTuft(x, z, rnd() < 0.15 ? range(1.1, 1.6) : range(0.5, 0.95), -0.07)
}
// 牆腳的雜草（外面）
for (let z = -12.5; z > -52; z -= 0.6) [-1, 1].forEach(s => grassTuft(s * range(8.15, 8.6), z, range(0.9, 1.5), -0.06))

addRaw('foliage', tuftData.p, tuftData.n, tuftData.c)
addRaw('leaves', ivyData.p, ivyData.n, ivyData.c)
addCards('leafCard')
addCards('needleCard')

// ================= 輸出 =================
const root = new THREE.Group()
root.name = 'medieval_cathedral'
let tris = 0
Object.entries(buckets).forEach(([name, list]) => {
  if (!list.length) return
  let g = mergeGeometries(list)
  if (!g) throw Error(`合併失敗：${name}`)
  g = mergeVertices(g, 1e-4)
  tris += g.index.count / 3
  const mesh = new THREE.Mesh(g, MATS[name])
  mesh.name = name
  root.add(mesh)
})
// 走路測試（WALKTEST=1）：模擬遊戲的 Terrain：往前走時膝蓋 / 胸口高度的射線撞到東西 = 擋住；地板從腳底上方 0.35 往下找
// 量地板高度（FLOOR="x,z;x,z"）：從 5 公尺高往下找第一個面
if (process.env.FLOOR) {
  root.updateMatrixWorld(true)
  const { MeshBVH, acceleratedRaycast } = await import('three-mesh-bvh')
  const meshes = root.children.filter(m => m.isMesh)
  meshes.forEach(m => { m.geometry.boundsTree = new MeshBVH(m.geometry); m.raycast = acceleratedRaycast })
  const ray = new THREE.Raycaster()
  ray.firstHitOnly = true
  process.env.FLOOR.split(';').forEach(pt => {
    const [x, z] = pt.split(',').map(Number)
    ;[[0, 0], [0.8, 0], [-0.8, 0], [0, 0.8], [0, -0.8]].forEach(([dx, dz]) => {
      ray.set(V3(x + dx, 5, z + dz), V3(0, -1, 0))
      const hit = ray.intersectObjects(meshes, false)[0]
      console.log(`(${x + dx}, ${z + dz})：${hit ? `${hit.point.y.toFixed(3)}（${hit.object.name}）` : '沒有'}`)
    })
  })
  process.exit(0)
}
if (process.env.WALKTEST) {
  root.updateMatrixWorld(true)
  const ray = new THREE.Raycaster()
  const { MeshBVH, acceleratedRaycast } = await import('three-mesh-bvh')
  const meshes = root.children.filter(m => m.isMesh)
  meshes.forEach(m => { m.geometry.boundsTree = new MeshBVH(m.geometry); m.raycast = acceleratedRaycast })
  ray.firstHitOnly = true
  const cast = (o, d, far) => { ray.set(o, d); ray.far = far; return ray.intersectObjects(meshes, false)[0] }
  const DIRS = Array.from({ length: 8 }, (_, i) => V3(Math.cos(i * Math.PI / 4), 0, Math.sin(i * Math.PI / 4)))
  const walk = (x, zs, ze, dz) => {
    let y = 0
    for (let z = zs; dz < 0 ? z >= ze : z <= ze; z += dz) {
      const fl = cast(V3(x, y + 0.35, z), V3(0, -1, 0), 30)
      if (!fl) return `z ${z.toFixed(1)} 沒地板`
      if (fl.point.y < y - 0.3) return `z ${z.toFixed(1)} 掉下去 ${y.toFixed(2)} → ${fl.point.y.toFixed(2)}`
      y = fl.point.y
      if (!cast(V3(x, y + 3, z + Math.sign(dz) * 0.3), V3(0, -1, 0), 6)) return `z ${z.toFixed(1)} 前方沒地面`
      const wall = [0.4, 1.2].map(h => cast(V3(x, y + h, z), V3(0, 0, Math.sign(dz)), Math.abs(dz) + 0.3)).find(Boolean)
      if (wall) return `z ${z.toFixed(1)} 牆：${wall.object.name} @(${wall.point.x.toFixed(2)}, ${wall.point.y.toFixed(2)}, ${wall.point.z.toFixed(2)})`
      for (let h = 0.5; h <= 1.75; h += 0.25) {
        const hit = DIRS.map(d => cast(V3(x, y + h, z), d, 0.28)).find(Boolean)
        if (hit) return `z ${z.toFixed(1)} 膠囊卡到：${hit.object.name} @(${hit.point.x.toFixed(2)}, ${hit.point.y.toFixed(2)}, ${hit.point.z.toFixed(2)})`
      }
    }
    return '通過'
  }
  for (let x = -2.1; x <= 2.11; x += 0.3) console.log(`x ${x.toFixed(1)}  進：${walk(x, -6, -17, -0.1)}  出：${walk(x, -16, -6, 0.1)}`)
  process.exit(0)
}
// 光源：點光源（遊戲端依早晚調亮度、低畫質關掉）
LAMPS.forEach(({ kind, pos, color, intensity, distance }, i) => {
  const light = new THREE.PointLight(color, intensity, distance, 2)
  light.name = `lamp_${kind}_${i}`
  light.position.fromArray(pos)
  root.add(light)
})
console.log(`光源 ${LAMPS.length} 個`)
console.time('匯出')
const glb = await new GLTFExporter().parseAsync(root, { binary: true, maxTextureSize: 2048 })
console.timeEnd('匯出')
const out = process.argv[2] ?? 'medieval_cathedral.glb'
fs.writeFileSync(out, Buffer.from(glb))
console.log(`輸出 ${out}：${(glb.byteLength / 1024 / 1024).toFixed(2)} MB，${Math.round(tris)} 個三角形，${root.children.length} 個網格`)
