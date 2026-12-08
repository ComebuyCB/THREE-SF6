import * as THREE from 'three'

/**
 * 程式產生的地板材質（不用貼圖檔）：名稱 → (options) => THREE.Material
 * 貼圖都是無縫的（上下左右接得起來），由使用的人設定 UV 重複
 */
export const floorMaterials = {
  asphalt: createAsphaltMaterial,
}

/**
 * 柏油路：深灰底 + 大片深淺斑塊（舊補丁、髒污）+ 細碎顆粒（碎石）+ 少量亮點
 * 同一張灰階圖也當 bumpMap，讓顆粒有一點凹凸
 */
export function createAsphaltMaterial(options) {
  const def = {
    size: 512, // 貼圖解析度（像素）
    color: '#3b3c3e', // 底色
    patches: [{ cells: 3, strength: 6 }, { cells: 11, strength: 4 }], // 斑塊（大小兩層疊加）：一張貼圖分幾格、亮度起伏（0–255）
    grain: 34, // 細顆粒的亮度起伏（0–255）
    stones: { density: 0.012, strength: 55 }, // 亮的碎石：每像素出現機率、亮多少
    roughness: 0.92,
    bumpScale: 1.2,
    seed: 7,
  }
  Object.keys(def).forEach(k => {
    if (def[k]?.constructor === Object) {
      Object.assign(def[k], options?.[k])
    } else if (options?.[k] !== undefined) {
      def[k] = options[k]
    }
  })
  const { size, color, patches, grain, stones, roughness, bumpScale, seed } = def

  const random = createRandom(seed)
  const base = new THREE.Color(color)
  const baseRGB = [base.r, base.g, base.b].map(v => v * 255)
  const layers = patches.map(({ cells, strength }) => ({ noise: createPeriodicNoise(cells, random), strength }))

  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')
  const image = ctx.createImageData(size, size)
  const data = image.data
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let shade = layers.reduce((sum, { noise, strength }) => sum + (noise(x / size, y / size) - 0.5) * 2 * strength, 0)
      shade += (random() - 0.5) * grain
      if (random() < stones.density) shade += stones.strength * (0.5 + random() * 0.5)
      const i = (y * size + x) * 4
      data[i] = baseRGB[0] + shade
      data[i + 1] = baseRGB[1] + shade
      data[i + 2] = baseRGB[2] + shade
      data[i + 3] = 255
    }
  }
  ctx.putImageData(image, 0, 0)

  const map = new THREE.CanvasTexture(canvas)
  map.wrapS = map.wrapT = THREE.RepeatWrapping
  map.colorSpace = THREE.SRGBColorSpace
  map.anisotropy = 8
  const bumpMap = map.clone()
  bumpMap.colorSpace = THREE.NoColorSpace

  return new THREE.MeshStandardMaterial({ name: 'asphalt', map, bumpMap, bumpScale, roughness, metalness: 0 })
}

/** 可重現的亂數（同一個 seed 每次產生一樣的圖） */
function createRandom(seed) {
  let s = seed >>> 0 || 1
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

/** 週期性的平滑雜訊（u、v ∈ 0–1，邊界接得起來）：cells × cells 格的隨機值，雙線性 + smoothstep 內插 */
function createPeriodicNoise(cells, random) {
  const grid = Array.from({ length: cells * cells }, () => random())
  const at = (x, y) => grid[((y % cells) + cells) % cells * cells + ((x % cells) + cells) % cells]
  const smooth = t => t * t * (3 - 2 * t)
  return (u, v) => {
    const x = u * cells
    const y = v * cells
    const x0 = Math.floor(x)
    const y0 = Math.floor(y)
    const tx = smooth(x - x0)
    const ty = smooth(y - y0)
    const top = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * tx
    const bottom = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * tx
    return top + (bottom - top) * ty
  }
}
