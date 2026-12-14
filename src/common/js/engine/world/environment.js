import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { SitSpot } from './sitSpot.js'
import { HideSpot } from './hideSpot.js'
import { floorMaterials } from './floorMaterials.js'

/**
 * Environment：3D 場景模型與場景裡的物件（跟玩法無關）
 *
 * scenes：場景名稱 → 設定
 *   model = GLB；null = 沒有場景模型
 *   ground = 地面平面 y = a·x + b·z + c（模型原始座標，公尺），載入後轉平、對齊 y = 0，角色才會剛好站在地上
 *   transform = 預設擺放 { x, y, z, rotation（度）, scale }（setScene 時套用，之後可用 setTransform 調）
 *   floor = 室外地板（模型外圍沒有地面時用）：一整片平面墊在場景模型底下
 *     材質：model = 取地板模型（GLB）的材質；或 material = 程式產生的材質名稱（floorMaterials，例如 'asphalt'）+ materialOptions
 *     { model / material, tileSize（貼圖每幾公尺重複一次）, margin（場景模型外圍多鋪幾公尺）, y（地面高度，轉平後的模型座標；沒給 = 模型最低點）}
 *     掛在場景模型的 Group 裡（跟著 transform 移動，碰撞、導航也算進去）
 *   props = 放在場景裡的物件（世界座標，不跟 transform 移動）：{ type, ...options }，type 對到 propTypes（sit = SitSpot、hide = HideSpot）
 *   其他欄位（例如打鬥場地寬度）原樣留給使用的人讀（entry）
 *
 * 模型外層 Group 管轉動、位移、大小（setTransform），內層把地面平面轉平；同一個場景模型只載入一次（快取）
 * 模型裡的燈（GLB 的點光源，例如火盆、燈籠）：亮度 = 模型裡的亮度 × setLampLevel（例如晚上調亮）；setLampsEnabled(false) 全部關掉（低畫質）
 * onModelChange(model, entry)：場景模型換好時呼叫（沒有模型 = null）；載入期間又切到別的場景就不呼叫
 */
export class Environment {
  constructor(options) {
    const def = {
      scene: null,
      scenes: {},
      propTypes: { sit: SitSpot, hide: HideSpot }, // 物件種類 → class（建構參數：{ scene, ...options }）
      onPropsChange: null, // (props) → 換場景、物件換好時（例如把實心的物件交給 Terrain 當碰撞物件）
      onMaterial: null, // (material) → 載入的模型每個材質（例如 Sky.patchMaterial 讓霧融進天空）
      onModelChange: null, // (model, entry)
      // 烘焙好光影的模型（MeshBasicMaterial，不吃燈光、接不到影子）：疊一層只畫影子的網格，opacity = 影子最深多黑
      shadowCatcher: { enabled: true, opacity: 0.45 },
      onLoadStart: null, // (name, model)：model = 場景模型網址
      onProgress: null, // (event, name, model)
      onLoadEnd: null, // (name)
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
    this.name = null // 目前的場景
    this.model = null // 目前的場景模型（Group）
    this.props = [] // 目前場景裡的物件
    this.transform = { x: 0, y: 0, z: 0, rotation: 0, scale: 1 }
    this.cache = {} // 場景名稱 → Promise<Group | null>
    this.raycaster = new THREE.Raycaster()
    // 陰影接收層的材質（依正反面各一個，共用）：只畫影子（其他地方透明），深淺由 setShadowStrength 調；不吃霧（影子只在人物附近）
    this.shadowMaterials = {} // side → ShadowMaterial
    this.shadowStrength = 1
    // 場景亮度（setLightLevel）：場景模型的材質共用這個 uniform，顏色乘上它（烘焙光影的場景不吃燈光，晚上要靠這個變暗）
    this.lightUniform = { value: 1 }
    this.lampLevel = 1 // 模型裡的燈的亮度倍率（setLampLevel）
    this.isLampsOn = true // 模型裡的燈開著（setLampsEnabled）
  }

  /** 場景模型的亮度倍率（1 = 原本的顏色）；例如晚上室外調暗，人物不受影響 */
  setLightLevel(value) {
    this.lightUniform.value = value
  }

  // public

  /** 模型裡的燈的亮度倍率（1 = 模型裡的亮度） */
  setLampLevel(level) {
    if (this.lampLevel === level) return
    this.lampLevel = level
    this._applyLamps()
  }

  /** 模型裡的燈開關：每多一個燈，畫面上每個像素都要多算一次，低畫質時關掉 */
  setLampsEnabled(isOn) {
    this.isLampsOn = isOn
    this._applyLamps()
  }

  /** 烘焙光影場景上的影子深淺：0 = 沒有、1 = shadowCatcher.opacity（主光越弱越淡） */
  setShadowStrength(strength) {
    this.shadowStrength = strength
    Object.values(this.shadowMaterials).forEach(m => { m.opacity = this.shadowCatcher.opacity * strength })
  }

  /** 目前場景的設定 */
  get entry() {
    return this.scenes[this.name] ?? null
  }

  /**
   * 切換場景：套用預設擺放、換物件、載入（或從快取拿）場景模型
   * @returns {Promise<THREE.Group | null>} 場景模型換好（沒有模型 / 載入失敗 / 中途又換場景 = null）
   */
  async setScene(name) {
    const entry = this.scenes[name]
    if (!entry) return null
    this.name = name
    this.transform = { x: 0, y: 0, z: 0, rotation: 0, scale: 1, ...entry.transform }
    this._setProps(entry.props)

    if (!entry.model) {
      this._swapModel(null)
      this.onModelChange?.(null, entry)
      return null
    }
    this.cache[name] ??= this._load(name, entry)
    const group = await this.cache[name]
    if (!group || this.name !== name) return null // 載入失敗，或載入期間又切到別的場景
    this._swapModel(group)
    this.onModelChange?.(group, entry)
    return group
  }

  /**
   * 把物件從目前場景的清單拿出來：換場景時不會被刪掉，還留在畫面上（例如傳送時先留著舊營火，新營火好了再刪）
   * 拿出來的物件之後要自己 update、dispose
   */
  detachProp(prop) {
    this.props = this.props.filter(p => p !== prop)
  }

  /** 先在背景載入場景模型（不切換）；之後 setScene 直接用快取 */
  preload(name) {
    const entry = this.scenes[name]
    if (entry?.model) this.cache[name] ??= this._load(name, entry)
  }

  /** 場景模型的擺放：水平轉動（度，繞場地中心）、位移、大小（只給要改的欄位） */
  setTransform(transform) {
    Object.assign(this.transform, transform)
    this._applyTransform()
  }

  /**
   * 從 origin 往 dirs 各方向、在 heights 各高度發射線，回傳最近碰到場景模型的距離（沒碰到 / 沒有模型 = Infinity）
   * 例如格鬥場地：從中心往左右找最近的牆
   */
  getWallDistance({ origin = new THREE.Vector3(), dirs = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(-1, 0, 0)], heights = [1], maxDistance = Infinity } = {}) {
    if (!this.model) return Infinity
    this.model.updateMatrixWorld(true)
    const ray = this.raycaster
    ray.far = maxDistance
    const from = new THREE.Vector3()
    let distance = Infinity
    heights.forEach(h => {
      dirs.forEach(dir => {
        ray.set(from.set(origin.x, origin.y + h, origin.z), dir)
        const hit = ray.intersectObject(this.model, true).find(item => item.object.visible)
        if (hit) distance = Math.min(distance, hit.distance)
      })
    })
    return distance
  }

  // internal

  /** 不吃燈光的網格（MeshBasicMaterial）；半透明、鏤空的（樹葉、鐵絲網）不加影子層，不然整片都會有影子 */
  _isUnlit(mesh) {
    if (!this.shadowCatcher.enabled || mesh.isSkinnedMesh) return false
    return [mesh.material].flat().every(m => m.isMeshBasicMaterial && !m.transparent && !(m.alphaTest > 0))
  }

  /**
   * 陰影接收層：同一個形狀、只畫影子的網格，掛在原本網格底下（位置跟著）
   * 射線、碰撞都略過它（userData.isShadowCatcher；raycast 不做事）
   */
  _addShadowCatcher(mesh) {
    const catcher = new THREE.Mesh(mesh.geometry, this._getShadowMaterial([mesh.material].flat()[0].side))
    catcher.receiveShadow = true
    catcher.castShadow = false
    catcher.userData.isShadowCatcher = true
    catcher.raycast = () => {}
    catcher.renderOrder = 1 // 畫在場景之後（半透明疊上去）
    mesh.add(catcher)
  }

  /**
   * 場景亮度：材質的顏色（霧之前）乘上 lightUniform；接在原本的 onBeforeCompile（例如 Sky.patchMaterial 的霧）後面
   * 同一個材質只套一次（場景模型有快取，換回來不會再套）
   */
  _patchLight(material) {
    if (!material || material.userData.isLightPatched) return
    material.userData.isLightPatched = true
    const prevCompile = material.onBeforeCompile
    const prevKey = material.customProgramCacheKey
    material.onBeforeCompile = (shader, renderer) => {
      prevCompile?.call(material, shader, renderer)
      shader.uniforms.uEnvLight = this.lightUniform
      shader.fragmentShader = `uniform float uEnvLight;\n${shader.fragmentShader}`.replace(
        '#include <opaque_fragment>',
        '#include <opaque_fragment>\n\tgl_FragColor.rgb *= uEnvLight;',
      )
    }
    material.customProgramCacheKey = () => `${prevKey.call(material)}|envLight`
    material.needsUpdate = true
  }

  /** 陰影接收層的材質：跟原本網格同一面（場景常用雙面，只畫正面會被剔除） */
  _getShadowMaterial(side) {
    this.shadowMaterials[side] ??= new THREE.ShadowMaterial({ side, opacity: this.shadowCatcher.opacity * this.shadowStrength, depthWrite: false, fog: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 })
    return this.shadowMaterials[side]
  }

  _swapModel(group) {
    const scene = this.scene
    if (this.model && this.model !== group) scene.remove(this.model)
    this.model = group
    if (group) {
      scene.add(group)
      this._applyTransform()
      this._applyLamps()
    }
  }

  /** 目前場景模型裡的燈：開關、亮度 = 模型裡的亮度 × lampLevel */
  _applyLamps() {
    ;(this.model?.userData.lamps ?? []).forEach(light => {
      light.visible = this.isLampsOn
      light.intensity = light.userData.baseIntensity * this.lampLevel
    })
  }

  _applyTransform() {
    if (!this.model) return
    const { x, y, z, rotation, scale } = this.transform
    this.model.rotation.y = THREE.MathUtils.degToRad(rotation)
    this.model.position.set(x, y, z)
    this.model.scale.setScalar(scale)
  }

  /** 換場景時換物件：拿掉舊的，照場景設定放新的 */
  _setProps(props = []) {
    this.props.forEach(prop => prop.dispose())
    this.props = props
      .filter(p => this.propTypes[p.type])
      .map(({ type, ...options }) => new this.propTypes[type]({ scene: this.scene, onMaterial: this.onMaterial, ...options }))
    this.onPropsChange?.(this.props)
  }

  /**
   * 模型每個網格：接影子、材質套發光 / onMaterial / 亮度；不吃燈光的加陰影接收層
   * @returns {THREE.Light[]} 模型裡的燈（記下原本的亮度 userData.baseIntensity）
   */
  _prepareMaterials(root, emissive = {}) {
    const unlit = []
    const lamps = []
    root.traverse(obj => {
      if (obj.isLight) {
        obj.userData.baseIntensity = obj.intensity
        lamps.push(obj)
      }
      if (!obj.isMesh) return
      obj.receiveShadow = true
      ;[obj.material].flat().forEach(material => {
        // emissive：名稱包含這個字的材質自己發光（例如天花板的燈片）
        const key = Object.keys(emissive).find(k => material.name.includes(k))
        if (key && material.emissive) material.emissive.set(emissive[key])
        this.onMaterial?.(material)
        this._patchLight(material)
      })
      if (this._isUnlit(obj)) unlit.push(obj)
    })
    unlit.forEach(obj => this._addShadowCatcher(obj)) // traverse 結束後才加，避免走訪到新加的
    return lamps
  }

  /**
   * 室外地板的材質：material = 程式產生（floorMaterials）；model = 地板模型第一個網格的材質
   * @returns {Promise<THREE.Material | null>} 沒有 / 載入失敗 = null（不影響場景）
   */
  async _getFloorMaterial(loader, { model, material, materialOptions }) {
    if (material) {
      const create = floorMaterials[material]
      if (!create) console.warn(`[Environment] 沒有地板材質 ${material}`)
      return create?.(materialOptions) ?? null
    }
    if (!model) return null
    try {
      const gltf = await loader.loadAsync(model)
      let source = null
      gltf.scene.traverse(obj => { if (!source && obj.isMesh) source = obj })
      return source ? [source.material].flat()[0] : null
    } catch (err) {
      console.warn(`[Environment] 地板模型 ${model} 載入失敗`, err)
      return null
    }
  }

  /**
   * 室外地板：一整片平面鋪滿場景模型（轉平後）的水平範圍 + margin，材質由 _getFloorMaterial 取得
   * 貼圖照世界座標重複：每 tileSize 公尺一張（無縫貼圖才不會看到接縫）
   * 高度：y 有給就用；沒給 = 場景模型最低點 + lift（貼著模型底部，lift 避免跟模型底面重疊閃爍）
   * 平面切成約 cell 公尺的格子（導航只取場地附近的三角形，太大的三角形會被略過）
   * @returns {THREE.Mesh | null}
   */
  _buildFloor(material, level, { y = null, lift = 0.01, margin = 10, tileSize = 3, cell = 4 }) {

    level.updateMatrixWorld(true)
    const area = new THREE.Box3().setFromObject(level, true) // 逐頂點算（轉平後的模型有傾斜，用包圍盒會算太低）
    const height = y ?? area.min.y + lift
    const minX = area.min.x - margin
    const minZ = area.min.z - margin
    const width = area.max.x + margin - minX
    const depth = area.max.z + margin - minZ
    const geometry = new THREE.PlaneGeometry(width, depth, Math.ceil(width / cell), Math.ceil(depth / cell))
    geometry.rotateX(-Math.PI / 2).translate(minX + width / 2, height, minZ + depth / 2)
    // UV = 世界座標 / tileSize（z 反過來，貼圖不會左右顛倒）
    const pos = geometry.attributes.position
    const uv = geometry.attributes.uv
    for (let i = 0; i < pos.count; i++) uv.setXY(i, pos.getX(i) / tileSize, -pos.getZ(i) / tileSize)

    const mesh = new THREE.Mesh(geometry, material)
    mesh.name = 'floor'
    this._prepareMaterials(mesh)
    return mesh
  }

  /**
   * 載入場景模型：外層 Group 管擺放，內層把地面平面轉平、往下移到 y = 0
   * @returns {Promise<THREE.Group | null>} 載入失敗回傳 null（之後再選一次會重新載入）
   */
  async _load(name, { model, ground = [0, 0, 0], emissive = {}, floor = null }) {
    this.onLoadStart?.(name, model)
    try {
      const loader = new GLTFLoader()
      // 地板模型跟場景模型一起載；地板載入失敗不影響場景
      const floorLoad = floor ? this._getFloorMaterial(loader, floor) : null
      const gltf = await loader.loadAsync(model, e => this.onProgress?.(e, name, model))
      const lamps = this._prepareMaterials(gltf.scene, emissive)
      const [a, b, c] = ground
      const level = new THREE.Group()
      // 平面 y = a·x + b·z + c 的法線 (-a, 1, -b) 轉到正上方，平面上 (0, c, 0) 那點移到原點
      level.quaternion.setFromUnitVectors(new THREE.Vector3(-a, 1, -b).normalize(), new THREE.Vector3(0, 1, 0))
      level.position.set(0, c, 0).applyQuaternion(level.quaternion).negate()
      level.add(gltf.scene)
      const group = new THREE.Group()
      group.userData.lamps = lamps
      group.add(level)
      const floorMaterial = await floorLoad
      if (floorMaterial) group.add(this._buildFloor(floorMaterial, level, floor))
      return group
    } catch (err) {
      console.warn(`[Environment] 場景模型 ${model} 載入失敗`, err)
      delete this.cache[name]
      return null
    } finally {
      this.onLoadEnd?.(name)
    }
  }
}
