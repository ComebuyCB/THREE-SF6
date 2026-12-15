import * as THREE from 'three'

/**
 * PropBeacon：遠處就看得出「這裡可以互動」的提示（InteractiveProp 的 beacon 選項）
 * - 物件上方一顆柔和光點（四芒星光暈，慢慢呼吸、上下浮動），加幾顆亮粒子慢慢往下飄、落到物件上淡掉
 * - 不改物件本身的材質，也不加燈光：物件原本的樣子不變
 * - 跟著的人走近（near 內）就淡出，交給物件發亮、按鍵提示；太遠（far 外）也不顯示
 * - 鏡頭越遠畫得越大（最多 maxScale 倍）：在畫面上大小差不多，遠處也看得到
 * - fog = false：不被霧蓋住（黑暗霧裡也看得見，可以循著光點找過去）
 */
export class PropBeacon {
  constructor(options) {
    const def = {
      scene: null, // THREE.Scene
      position: [0, 0, 0], // 物件頂端（世界座標）：光點在這上方 height，粒子落到這裡
      color: 0xffe2a0, // 光點與粒子的顏色（跟火焰的橘紅錯開，看得出是提示不是火星）
      height: 0.7, // 光點在物件頂端上方多高（公尺）
      size: 0.45, // 光點大小（公尺；鏡頭近時）
      motes: 6, // 往下飄的粒子數
      moteSize: 0.09, // 粒子大小（公尺；鏡頭近時）
      fallHeight: 1.5, // 粒子從物件頂端上方多高開始往下飄（公尺）
      fallSpeed: 0.3, // 粒子往下飄的速度（公尺 / 秒）
      spread: 0.4, // 粒子水平散開的半徑（公尺）
      near: 3, // 跟著的人離物件 near 公尺內：完全淡出
      fadeRange: 3, // near ~ near + fadeRange：漸漸出現
      far: 45, // 鏡頭離物件 far 公尺外：不顯示
      refDistance: 7, // 鏡頭離物件超過這距離開始放大
      maxScale: 3.5, // 最多放大幾倍
      fog: false, // 要不要被霧蓋住
      speed: 3, // 淡入淡出速度（每秒）
    }

    // 1. merge options
    Object.keys(def).forEach(k => {
      if (options?.[k] !== undefined) def[k] = options[k]
    })

    // 2. assign public config
    Object.assign(this, def)

    // 3. setup runtime state
    this.group = new THREE.Group()
    this.group.position.fromArray(this.position)
    this.core = null
    this.moteSprites = [] // { sprite, phase（0 ~ 1 起始進度）, x, z, sway }
    this.level = 0 // 0 ~ 1：目前顯示程度
    this.time = Math.random() * 10 // 每個光點錯開呼吸節奏
    this.isDisposed = false
    this._camPos = new THREE.Vector3()

    // 4. init
    this.init()
  }

  init() {
    const makeMaterial = map => new THREE.SpriteMaterial({ map, color: this.color, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, fog: this.fog })
    this.core = new THREE.Sprite(makeMaterial(getCoreTexture()))
    this.core.renderOrder = 10
    this.group.add(this.core)
    for (let i = 0; i < this.motes; i++) {
      const sprite = new THREE.Sprite(makeMaterial(getMoteTexture()))
      sprite.renderOrder = 10
      this.group.add(sprite)
      const mote = { sprite, phase: i / this.motes, x: 0, z: 0, sway: Math.random() * Math.PI * 2 }
      this._resetMote(mote)
      this.moteSprites.push(mote)
    }
    this.group.visible = false
    this.scene.add(this.group)
  }

  // public

  /**
   * 每個畫面更新
   * @param {number} delta 遊戲時間（秒）
   * @param {{ camera: THREE.Camera, point: THREE.Vector3 | null }} focus
   *   camera = 算放大倍數；point = 跟著的人的位置（null = 不顯示，例如格鬥模式、正在用這個物件）
   */
  update(delta, { camera = null, point = null } = {}) {
    if (this.isDisposed) return
    this.time += delta
    const p = this.group.position
    const camDist = camera ? camera.getWorldPosition(this._camPos).distanceTo(p) : 0

    // 1. 顯示程度：人越近越淡（交給發亮、按鍵提示），鏡頭太遠不顯示
    let target = 0
    if (point && camera) {
      const dist = Math.hypot(point.x - p.x, point.z - p.z)
      target = THREE.MathUtils.smoothstep(dist, this.near, this.near + this.fadeRange) * (1 - THREE.MathUtils.smoothstep(camDist, this.far - 8, this.far))
    }
    const k = 1 - Math.exp(-this.speed * delta)
    this.level += (target - this.level) * (delta > 0 ? k : 1)
    if (this.level < 0.002 && target === 0) this.level = 0
    this.group.visible = this.level > 0
    if (!this.group.visible) return

    // 2. 光點：呼吸、上下浮動、慢慢轉
    const t = this.time
    const zoom = THREE.MathUtils.clamp(camDist / this.refDistance, 1, this.maxScale)
    const breath = 0.5 + 0.5 * Math.sin(t * 2.2)
    this.core.position.y = this.height + Math.sin(t * 1.3) * 0.06
    this.core.scale.setScalar(this.size * zoom * (0.9 + 0.2 * breath))
    this.core.material.opacity = this.level * (0.7 + 0.3 * breath)
    this.core.material.rotation = t * 0.25

    // 3. 粒子：從上方慢慢飄落到物件頂端，中段最亮，頭尾淡掉；一圈落完換個位置重來
    const moteZoom = Math.sqrt(zoom) // 粒子放大少一點：遠處只剩光點最明顯
    const cycle = this.fallHeight / this.fallSpeed
    this.moteSprites.forEach(mote => {
      const raw = t / cycle + mote.phase
      const progress = raw % 1
      const round = Math.floor(raw)
      if (round !== mote.round) {
        mote.round = round
        this._resetMote(mote)
      }
      const { sprite } = mote
      sprite.position.set(mote.x + Math.sin(t * 1.4 + mote.sway) * 0.05, this.fallHeight * (1 - progress) + 0.05, mote.z + Math.cos(t * 1.1 + mote.sway) * 0.05)
      sprite.scale.setScalar(this.moteSize * moteZoom * (1 - progress * 0.4))
      sprite.material.opacity = this.level * Math.sin(Math.PI * progress) * (0.75 + 0.25 * Math.sin(t * 9 + mote.sway)) // 微微閃
    })
  }

  /** 從場景拿掉 */
  dispose() {
    this.isDisposed = true
    this.scene.remove(this.group)
    ;[this.core, ...this.moteSprites.map(m => m.sprite)].forEach(sprite => sprite.material.dispose())
  }

  // internal

  /** 粒子換一個起點（水平隨機，中間多、外圍少） */
  _resetMote(mote) {
    const r = this.spread * Math.sqrt(Math.random())
    const a = Math.random() * Math.PI * 2
    mote.x = Math.cos(a) * r
    mote.z = Math.sin(a) * r
  }
}

// 貼圖（canvas 畫的，所有光點共用）
let coreTexture = null
let moteTexture = null

/** 光點：柔和的圓形光暈 + 細細的四芒星 */
function getCoreTexture() {
  if (coreTexture) return coreTexture
  const size = 128
  const c = size / 2
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')
  const glow = ctx.createRadialGradient(c, c, 0, c, c, c)
  glow.addColorStop(0, 'rgba(255,255,255,1)')
  glow.addColorStop(0.12, 'rgba(255,255,255,.85)')
  glow.addColorStop(0.35, 'rgba(255,255,255,.22)')
  glow.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, size, size)
  // 四芒星：兩條細長的光，中間亮、兩端淡
  ;[0, Math.PI / 2].forEach(angle => {
    ctx.save()
    ctx.translate(c, c)
    ctx.rotate(angle)
    const ray = ctx.createLinearGradient(-c, 0, c, 0)
    ray.addColorStop(0, 'rgba(255,255,255,0)')
    ray.addColorStop(0.5, 'rgba(255,255,255,.9)')
    ray.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = ray
    ctx.beginPath()
    ctx.ellipse(0, 0, c * 0.95, 2.2, 0, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
  })
  coreTexture = new THREE.CanvasTexture(canvas)
  coreTexture.colorSpace = THREE.SRGBColorSpace
  return coreTexture
}

/** 粒子：小小的圓形亮點 */
function getMoteTexture() {
  if (moteTexture) return moteTexture
  const size = 32
  const c = size / 2
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')
  const glow = ctx.createRadialGradient(c, c, 0, c, c, c)
  glow.addColorStop(0, 'rgba(255,255,255,1)')
  glow.addColorStop(0.3, 'rgba(255,255,255,.6)')
  glow.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, size, size)
  moteTexture = new THREE.CanvasTexture(canvas)
  moteTexture.colorSpace = THREE.SRGBColorSpace
  return moteTexture
}
