import * as THREE from 'three'

// Recast（WASM，約 1 MB）第一次生成時才載入、初始化一次，所有 Navigation 共用；載入失敗不影響遊戲其他部分
let recastReady = null
const loadRecast = async () => {
  const [core, generators] = await Promise.all([import('@recast-navigation/core'), import('@recast-navigation/generators')])
  await core.init()
  return { ...core, generateTiledNavMesh: generators.generateTiledNavMesh }
}

/**
 * Navigation：場景的導航網格（Recast / Detour，recast-navigation-js）與最短路徑查詢（跟玩法無關）
 * - build(key, objects)：從場景模型（世界座標）生成導航網格；同一個 key 已經生成過就直接用（場景、擺放沒變）
 *   只取 range 公尺內的三角形（大地圖只生成場地附近），角色的半徑、身高、能踩上去的高度差、坡度照 agent
 *   多層樓（上下重疊的地板）、樓梯、斜坡由 Recast 自動處理
 * - findPath(from, to)：最短路徑的轉折點（世界座標），終點到不了時走到最接近的地方（isComplete = false）
 * - 除錯顯示（setDebugVisible）：可走的範圍（綠色）、最後一次查到的路徑（黃線）
 *
 * 生成很花時間（建築學校約 1 ~ 2 秒，畫面會停一下），所以只在第一次需要導航時才生成
 */
export class Navigation {
  constructor(options) {
    const def = {
      scene: null, // 除錯顯示加到哪個 THREE.Scene
      // 角色：radius 半徑、height 身高（天花板比這低的地方不能走）、climb 能直接踩上去的高度差、slope 能走的最大坡度（度）
      agent: { radius: 0.3, height: 1.75, climb: 0.35, slope: 45 },
      // 體素大小：cs 水平、ch 垂直（公尺，越小越精細也越慢）；tileSize 每塊幾個體素（分塊生成，大場景比較穩）
      voxel: { cs: 0.1, ch: 0.05, tileSize: 64 },
      range: 80, // 只用世界原點（場地中心）水平這麼遠內的三角形（公尺）
      halfExtents: { x: 1, y: 2, z: 1 }, // 起點 / 終點找最近的可走位置時，各方向找多遠（公尺）
      completeGap: 0.5, // 路徑終點離目標水平差多少以內算「到得了」（公尺）
      debugLift: 0.05, // 除錯顯示往上抬一點（公尺），不跟地板重疊閃爍
    }

    // 1. merge options
    Object.keys(def).forEach(k => {
      if (def[k]?.constructor === Object) {
        Object.assign(def[k], options?.[k])
      } else if (options?.[k] !== undefined) {
        def[k] = options[k]
      }
    })

    // 2. assign public config
    Object.assign(this, def)

    // 4. setup runtime state
    this.key = null // 目前導航網格對應的 key（null = 沒有）
    this.navMesh = null
    this.query = null
    this.building = null // 生成中：{ key, promise }
    this.isDebugVisible = false
    this.debugMesh = null // 可走的範圍
    this.pathLine = null // 最後一次查到的路徑
    this.recast = null // 載入好的 Recast 模組
  }

  // public

  /** 有沒有可以用的導航網格 */
  get isReady() {
    return !!this.query
  }

  /**
   * 生成導航網格（同一個 key 生成過就跳過；生成中再呼叫會等同一次）
   * @param {string} key 場景與擺放的識別字串（換場景、調整擺放時要不同）
   * @param {THREE.Object3D[]} objects 要算進去的模型（場景、實心的物件）；要已經放在場景裡（用世界座標）
   * @returns {Promise<boolean>} 成功與否
   */
  async build(key, objects) {
    if (this.key === key && this.query) return true
    if (this.building?.key === key) return this.building.promise
    const promise = this._build(key, objects)
    this.building = { key, promise }
    try {
      return await promise
    } finally {
      if (this.building?.promise === promise) this.building = null
    }
  }

  /** 丟掉目前的導航網格（換場景時） */
  clear() {
    this.query?.destroy()
    this.navMesh?.destroy()
    this.query = null
    this.navMesh = null
    this.key = null
    this._removeDebugMesh()
    this.showPath(null)
  }

  /**
   * 最短路徑
   * @param {THREE.Vector3} from 起點（腳底）
   * @param {THREE.Vector3} to 目標
   * @returns {{ points: THREE.Vector3[], isComplete: boolean } | null} points 含起點；找不到可走的位置 = null
   */
  findPath(from, to) {
    if (!this.query) return null
    const res = this.query.computePath(from, to, { halfExtents: this.halfExtents })
    if (!res.success || !res.path.length) return null
    const points = res.path.map(p => new THREE.Vector3(p.x, p.y, p.z))
    const end = points[points.length - 1]
    const isComplete = Math.hypot(end.x - to.x, end.z - to.z) <= this.completeGap
    return { points, isComplete }
  }

  /** 除錯顯示（可走的範圍、路徑）開關 */
  setDebugVisible(isVisible) {
    this.isDebugVisible = isVisible
    if (isVisible && this.navMesh && !this.debugMesh) this._addDebugMesh()
    if (this.debugMesh) this.debugMesh.visible = isVisible
    if (this.pathLine) this.pathLine.visible = isVisible
  }

  /** 除錯顯示的路徑（null = 清掉） */
  showPath(points) {
    if (this.pathLine) {
      this.scene?.remove(this.pathLine)
      this.pathLine.geometry.dispose()
      this.pathLine.material.dispose()
      this.pathLine = null
    }
    if (!points?.length || !this.scene) return
    const lifted = points.map(p => p.clone().setY(p.y + this.debugLift * 2))
    const geometry = new THREE.BufferGeometry().setFromPoints(lifted)
    const material = new THREE.LineBasicMaterial({ color: 0xffd400, depthTest: false })
    this.pathLine = new THREE.Line(geometry, material)
    this.pathLine.renderOrder = 999
    this.pathLine.visible = this.isDebugVisible
    this.scene.add(this.pathLine)
  }

  // internal

  async _build(key, objects) {
    recastReady ??= loadRecast()
    let recast
    try {
      recast = await recastReady
    } catch (err) {
      console.warn('[Navigation] Recast 載入失敗', err)
      recastReady = null // 下次再試
      return false
    }
    const { NavMeshQuery, generateTiledNavMesh } = recast
    this.recast = recast
    const { positions, indices } = this._collectGeometry(objects)
    if (!indices.length) {
      console.warn('[Navigation] 範圍內沒有可以用的三角形')
      return false
    }
    const { radius, height, climb, slope } = this.agent
    const { cs, ch, tileSize } = this.voxel
    const t0 = performance.now()
    const result = generateTiledNavMesh(positions, indices, {
      cs,
      ch,
      tileSize,
      walkableSlopeAngle: slope,
      // 下面三個是體素數（不是公尺）
      walkableHeight: Math.ceil(height / ch),
      walkableClimb: Math.floor(climb / ch),
      walkableRadius: Math.ceil(radius / cs),
      maxEdgeLen: 40,
      maxSimplificationError: 1.3,
      minRegionArea: 8,
      mergeRegionArea: 20,
      maxVertsPerPoly: 6,
      // 細節網格取樣（公尺）：太小在大面積的多邊形上會超出 Recast 的上限而當掉
      detailSampleDist: 2,
      detailSampleMaxError: 0.2,
    })
    if (!result.success) {
      console.warn('[Navigation] 導航網格生成失敗', result.error)
      return false
    }
    this.clear()
    this.navMesh = result.navMesh
    this.query = new NavMeshQuery(this.navMesh)
    this.key = key
    console.info(`[Navigation] 導航網格生成完成：${indices.length / 3} 個三角形，${Math.round(performance.now() - t0)} ms`)
    if (this.isDebugVisible) this._addDebugMesh()
    return true
  }

  /** 模型的三角形（世界座標）攤平成 positions / indices；只留 range 內的，蒙皮網格、影子接收面不算 */
  _collectGeometry(objects) {
    const positions = []
    const indices = []
    const v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()]
    const range = this.range
    objects.filter(Boolean).forEach(object => {
      object.updateMatrixWorld(true)
      object.traverse(obj => {
        if (!obj.isMesh || obj.isSkinnedMesh || obj.userData.isShadowCatcher || !obj.visible) return
        const pos = obj.geometry.attributes.position
        if (!pos) return
        const index = obj.geometry.index
        const count = index ? index.count : pos.count
        for (let i = 0; i + 2 < count; i += 3) {
          for (let k = 0; k < 3; k++) v[k].fromBufferAttribute(pos, index ? index.getX(i + k) : i + k).applyMatrix4(obj.matrixWorld)
          // 三個頂點都在範圍外（同一邊）的三角形丟掉
          if (v.every(p => p.x > range) || v.every(p => p.x < -range) || v.every(p => p.z > range) || v.every(p => p.z < -range)) continue
          const base = positions.length / 3
          v.forEach(p => positions.push(p.x, p.y, p.z))
          indices.push(base, base + 1, base + 2)
        }
      })
    })
    return { positions: new Float32Array(positions), indices: new Uint32Array(indices) }
  }

  _addDebugMesh() {
    if (!this.scene || !this.navMesh) return
    const [positions, indices] = this.recast.getNavMeshPositionsAndIndices(this.navMesh)
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    geometry.setIndex(indices)
    geometry.translate(0, this.debugLift, 0)
    const material = new THREE.MeshBasicMaterial({ color: 0x20d060, transparent: true, opacity: 0.35, depthWrite: false, side: THREE.DoubleSide })
    this.debugMesh = new THREE.Mesh(geometry, material)
    this.debugMesh.raycast = () => {} // 不擋射線（擋牆、地板、視線）
    this.debugMesh.visible = this.isDebugVisible
    this.scene.add(this.debugMesh)
  }

  _removeDebugMesh() {
    if (!this.debugMesh) return
    this.scene?.remove(this.debugMesh)
    this.debugMesh.geometry.dispose()
    this.debugMesh.material.dispose()
    this.debugMesh = null
  }
}
