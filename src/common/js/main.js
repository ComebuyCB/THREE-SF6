import * as THREE from 'three'
import GUI from 'three/addons/libs/lil-gui.module.min.js'
import { Fighter, FPS, FLASH_COLOR } from './games/fighting/fighter.js'
import { FrameMeter } from './games/fighting/frameMeter.js'
import { MixamoLoader } from './engine/assets/mixamoLoader.js'
import { Stage } from './games/fighting/stage.js'
import { Hud } from './games/fighting/hud.js'
import { Popup } from './engine/ui/popup.js'
import { SettingsMenu } from './engine/ui/settingsMenu.js'
import { Sound } from './engine/audio/sound.js'
import { HitEffect } from './engine/fx/hitEffect.js'
import { FootMarker } from './games/fighting/footMarker.js'
import { FreeMode } from './games/fighting/freeMode.js'
import { Combat, LineSpace } from './games/fighting/combat.js'
import { addSmileMorph } from './engine/character/faceMorph.js'
import { FighterAI, AI_LEVELS } from './games/fighting/ai.js'
import { InputHistory } from './games/fighting/inputHistory.js'
import { MoveList } from './games/fighting/moveList.js'
import { MotionInput } from './games/fighting/motionInput.js'
import { Round } from './games/fighting/round.js'
import { WEATHERS } from './engine/world/atmosphere.js'
import { Navigation } from './engine/world/navigation.js'
import { GameCore } from './engine/core/gameCore.js'
import { OrbitCamera } from './engine/camera/orbitCamera.js'
import { PointerLook } from './engine/input/pointerLook.js'
import { brightenScene, getHipsPin, makeInPlace, padClip, speedUpClip, trimClip, turnClip } from './engine/assets/clipTools.js'

const MODEL_DIR = 'src/model'
// 聲音依用途分資料夾：fight/hit 打擊、fight/superArt 絕招、fight/drive 動力系統（DI）；ambient 環境、weather 天氣（之後加）
const SOUND_DIR = 'src/sound'
const FIGHT_HIT_SOUND_DIR = `${SOUND_DIR}/fight/hit`
const FIGHT_SUPER_SOUND_DIR = `${SOUND_DIR}/fight/superArt`
const FIGHT_DRIVE_SOUND_DIR = `${SOUND_DIR}/fight/drive`
const AMBIENT_SOUND_DIR = `${SOUND_DIR}/ambient`
const BGM_SOUND_DIR = `${SOUND_DIR}/bgm`
const SUPER_ARTS = ['dog_bear', 'kick_ball', 'monkey_yarn', 'shake_head', 'dodge_step', 'wind_step']

/**
 * FighterViewer：雙人對戰場景
 * 流程：建立場景 → 載入人物 FBX 與共用動作 FBX，在程式裡綁定（見 mixamoLoader.js）
 *       → 建立 P1 / P2 Fighter → 固定 60fps 推進遊戲邏輯（_step）：
 *         輸入 → 人物更新 → 吸附 → 推擠 → 面向 → 命中判定 → 連段 → 幀數表
 *       → 畫面更新（GameCore 的遊戲迴圈呼叫 _update / _beforeRender / _afterRender）：絕招演出、鏡頭、HUD 與渲染，跟螢幕更新率走
 * 絕招演出：鏡頭拉近 + 停留期間只有放招的人推進招式（幀數表記成凍結中的前搖），其他一切暫停；鏡頭拉回時遊戲已經繼續
 * P2 用方向鍵操作（← → 移動 / 防禦、↑ 跳、↓ + 後原地防禦），按著 Shift 再按 P1 的數字鍵 = P2 出招；GUI 勾選「AI 操作」時改由 ai.js 操作
 */
class FighterViewer {
  constructor(options) {
    const def = {
      el: '#stage',
      characters: [
        { name: 'Zhao Tiechun', url: `${MODEL_DIR}/characters/meshy.glb`, brightness: 1.35, smile: { corners: [[-0.034, 1.556], [0.034, 1.556]], radius: 0.014, lift: 0.007, outward: 0.003, back: 0.002, minZ: 0.05 } },
        // Meshy2：AccuRIG 綁骨架，用 FbxToGlb 的 convert_accurig.py 轉檔（骨頭改成 mixamorig 名稱、0_T-Pose 設成靜止姿勢、減面到 20%，手指有拇指、食指、中指、小指）
        { name: 'Ming Wenjun', url: `${MODEL_DIR}/characters/meshy2.glb` },
        // Lin Zhenwu：程式產生（tools/character，Blender + MPFB 人體 + 程式做的道服），MPFB 的 Mixamo 骨架
        { name: 'Lin Zhenwu', url: `${MODEL_DIR}/characters/martial_artist.glb` },
        { name: 'Erika', url: `${MODEL_DIR}/characters/erika.glb` },
        { name: 'Remy', url: `${MODEL_DIR}/characters/remy.glb` },
        { name: 'Bladman', url: `${MODEL_DIR}/characters/bladman.glb` },
        { name: 'Meshy_old', url: `${MODEL_DIR}/characters/meshy_old.glb`, brightness: 1.35, smile: { corners: [[-0.034, 1.556], [0.034, 1.556]], radius: 0.014, lift: 0.007, outward: 0.003, back: 0.002, minZ: 0.05 } },
        // Meshy：AccuRIG 重新綁骨架（骨頭改成 mixamorig 名稱，手只有拇指、食指）；Meshy_old：Meshy 匯出（Mixamo 骨架範本）
        // brightness：材質顏色倍率（貼圖偏暗）
        // smile：程式推嘴角做出微笑（模型沒有表情，見 faceMorph.js），座標是模型原始網格座標（公尺）
        // Yvonne：AccuRIG 綁骨架、骨頭改成 mixamorig 名稱；角與頭髮比頭頂高約 19 公分，height 算進去，身體才跟其他人物差不多高
        { name: 'Yvonne', url: `${MODEL_DIR}/characters/yvonne.glb`, height: 1.93 },
      ],
      // 所有人物共用的動作（Mixamo 下載時選 Without Skin）；key 對應 Fighter 的狀態與招式（moves）
      anims: {
        idle: `${MODEL_DIR}/anims/normal/Idle.fbx`,
        walk: `${MODEL_DIR}/anims/normal/Walking.fbx`,
        run: `${MODEL_DIR}/anims/normal/Running.fbx`, // 自由模式（V）跑步
        fastRun: `${MODEL_DIR}/anims/normal/StandardRun.fbx`, // 自由模式的衝刺
        dash: `${MODEL_DIR}/anims/normal/Walking_dash.fbx`, // 衝刺（地面 / 空中 / 衝刺取消共用），後衝倒著播
        hit: `${MODEL_DIR}/anims/normal/HitTo.fbx`,
        headHit: `${MODEL_DIR}/anims/normal/HeadHit.fbx`, // 被動力衝擊反擊（DI 打中出招中的對手）的受擊動作（招式的 hitAnim）
        light: `${MODEL_DIR}/anims/normal/Punching_L.fbx`,
        medium: `${MODEL_DIR}/anims/normal/Punching_M.fbx`,
        heavy: `${MODEL_DIR}/anims/normal/Punching_H.fbx`,
        TC_HH: `${MODEL_DIR}/anims/normal/Punching_H.fbx`, // 衍生：重 → 重（鏡像換手，見 moveSets.js）
        TC_HHH: `${MODEL_DIR}/anims/normal/MmaKick_H.fbx`, // 衍生：重 → 重 → 重
        DI: `${MODEL_DIR}/anims/normal/MmaKick_H.fbx`, // 動力衝擊（暫用，之後換）
        airMedium: `${MODEL_DIR}/anims/normal/KneeKickLead.fbx`, // 空中中攻擊（左膝）
        airHeavy: `${MODEL_DIR}/anims/normal/MmaKick.fbx`, // 空中重攻擊
        fly: `${MODEL_DIR}/anims/normal/FlyingBack.fbx`, // 被打飛（招式的 launch）、浮空挨打（lock.juggle）
        getUp: `${MODEL_DIR}/anims/normal/KipUp.fbx`, // 飛走後起身
        // 站著倒地：被動力衝擊打中（招式的 crumple）；血量 0、連段結束：站著死（受擊 / 防禦硬直結束時）；被打飛的 fly 播完倒地後接 flyDeath（播完不起身，期間無敵）
        death: `${MODEL_DIR}/anims/normal/StandingDown.fbx`,
        flyDeath: `${MODEL_DIR}/anims/normal/FlyingBack_Death.fbx`,
        jump: `${MODEL_DIR}/anims/normal/Jumping.fbx`,
        block: `${MODEL_DIR}/anims/normal/BodyBlock.fbx`,
        // 自由模式坐下（freeMode.js sitAnims）：坐下 = standUp 倒著播 → sitIdle 循環；起身 = standUp 正著播
        standUp: `${MODEL_DIR}/anims/normal/StandingUp.fbx`,
        sitIdle: `${MODEL_DIR}/anims/normal/SittingIdle.fbx`,
        hideIdle: `${MODEL_DIR}/anims/normal/StandardIdle.fbx`, // 躲在櫃子裡站著（freeMode.js hide.idleAnim）
        ...Object.fromEntries(SUPER_ARTS.map(name => [name, `${MODEL_DIR}/anims/superArt/${name}.fbx`])),
      },
      // 有 root motion 的動作：保留臀部前後位移曲線，由程式轉成人物座標（其餘動作完全原地播放）
      rootMotionAnims: ['fly', ...SUPER_ARTS],
      // root motion 改取臀部的 X（側向）位移：動畫朝側面表演的招式（例如 faceCamera）
      rootMotionAxisX: ['shake_head'],
      // 動畫自己會往上跳的動作：拿掉臀部往上的位移（保留下蹲），高度改由程式的拋物線控制
      flattenRiseAnims: ['jump'],
      // 第一幀臀部就偏離中心（整個人偏出判定框）的動作：臀部水平位置固定在原點，而不是第一幀的位置
      centerHipsAnims: [],
      // 接在另一個動作後面播的動作：臀部水平位置固定在對齊目標的位置（動作 key → 目標 key），才不會偏離人物
      //   FlyingBack_Death 原檔的臀部回到 x 0、z 0，跟 FlyingBack 固定的位置不同，接上時人會跳開
      alignHipsAnims: { flyDeath: 'fly' },
      // 動作某一段朝向偏掉時轉正：[[幀, 度], ...]（裁切後的遊戲幀，中間平滑過渡；正值 = 往人物左手邊轉），不改 FBX 檔
      turnAnims: {
        // 中段兩手在胸前繞線時身體偏向鏡頭約 65 度：轉回來面對對手，收招前回到原本的架式
        monkey_yarn: [[6, 0], [45, 65], [120, 65], [150, 0]],
      },
      // 裁掉動作開頭 start / 結尾 end 幾幀（遊戲幀），不改 FBX 檔；招式的 startup / recovery / hits 照裁切後的幀數
      // 補幀：padStart = 開頭停在第一個姿勢多撐幾幀、padEnd = 結尾停在最後一個姿勢多撐幾幀（遊戲幀；先裁切、加速，最後才補）
      //   用途：動畫不夠長，或從前一個動作淡入（例如站立 → 出拳）時讓過渡多留幾幀；招式幀數照補完的長度
      trimAnims: {
        // Rokoko 匯出的絕招第 0 幀是 T 字形：裁掉 2 幀（= 30F 檔的第 0 幀），絕招停頓時才不會看到
        dog_bear: { start: 7, end: 10 }, // 開頭多裁 5 幀（招式幀數已跟著往前挪）
        kick_ball: { start: 2 },
        monkey_yarn: { start: 2 },
        shake_head: { start: 2 },
        dodge_step: { start: 2 }, // 第 2 次起從第 50 幀開始（2 + fighter.js firstPassDelay 48）
        wind_step: { start: 2, end: 20 },
        light: { start: 6, end: 4 },
        medium: { start: 9, end: 2 },
        heavy: { start: 9, padEnd: 1 },
        TC_HH: { start: 9 }, // 跟 heavy 同一個動作、同樣的裁切
        DI: { start: 6 }, // 裁到第 36 幀（攻擊判定第 1 幀）附近踢到
        TC_HHH: { start: 22 }, // 迴旋踢前的準備動作：裁到第 20 幀剛好踢到
        // 防禦動作（原檔 13 幀 = 24 遊戲幀，從手放低的預備姿勢開始）：只留中間一段：手舉起中 → 最高 → 放下
        block: { start: 8, end: 2 },
        // 空中中攻擊（KneeKickLead 原檔 23 幀 = 44 遊戲幀）：裁掉開頭站姿、腳往後收的準備（12 幀），結尾膝蓋收回、落地站穩（20 幀）
        // 停在膝蓋頂到最前的姿勢等落地（holdUntilLand）
        airMedium: { start: 12, end: 20 },
        // 被動力衝擊反擊的受擊（共 86 幀）：0 ~ 1 靜止、2 ~ 11 頭往後甩、12 ~ 44 身體往下垮到最低點、44 ~ 68 站回來、68 ~ 86 站好
        // 之後接倒地，留到最低點（第 44 幀）就好，不然會先站回來再倒下去；受擊時間跟著裁切後的長度（crumple.delay 沒填）
        headHit: { end: 42 },
        hit: { start: 6 }, // 受擊動作
        getUp: { start: 5, end: 5 }, // 起身（KipUp，60 幀）：頭尾各裁 5 幀 → 50 幀
        standUp: { start: 68, end: 12 }, // 起身（坐下時倒著播）：結尾跟 idle 接不太起來，裁掉最後 20 幀
      },
      // 動作開頭加快：前 to 幀（遊戲幀，裁切後）用 rate 倍速播完，之後照原速；招式幀數照加快後的時間
      speedAnims: {
        wind_step: { to: 60, rate: 2 }, // 跳躍段（前 60 幀）2 倍速 → 30 幀落地
      },
      // 3D 場景（GUI 可切換）：
      //   model = GLB；ground = 地面平面 y = a·x + b·z + c（模型原始座標，公尺），載入後轉平、對齊 y = 0，人物才會剛好站在地上
      //   transform = 預設擺放（切換到這個場景時套用，之後可在 GUI 調）：x / y / z 位移（公尺）、rotation 水平轉動（度）、scale 大小
      //     z 正數 = 場景往鏡頭方向移（人物站到模型裡比較後面的位置）
      //   halfWidth = 切換到這個場景時的打鬥場地半寬（公尺）；沒填 = 預設的 stageHalfWidth
      //   model 是 null = 沒有場景：只有影子地板與天空（自由模式限制在 ±halfWidth 的方框內）
      //   props = 放在場景裡的物件（世界座標，不跟 transform 移動）：
      //     { type: 'sit', url, position: [x, y, z], rotation（度）, scale, radius } 可以坐下的物件（sitSpot.js；自由模式靠近按 F）
      //     sound = 物件的循環聲 { name（sounds 的名稱）, near, far }：離人物越近越大聲（營火：campfire）
      //     warpTo = 坐下後傳送到哪個場景（四周變全黑 → 換場景，人物放到那裡營火前的相對位置 → 亮回來；見 _startWarp）
      //       到達的營火：那個場景裡 warpTo 指回來的營火（互相連接），沒有就用第一個營火
      //     playFrames = 動畫只循環一段：正數 = 前幾幀、負數 = 後幾幀（營火：最後 40 幀）
      //     { type: 'hide', url, position, facing（門朝的方向，度）, height } 可以躲進去的物件（hideSpot.js；實心，F 躲藏 / 離開）
      //   place = '室外'（預設，影子跟著太陽、月亮）| '室內'（影子固定從上方照，不受時間天氣影響）
      //   emissive = { 材質名稱（包含即可）: 顏色 } 這些材質自己發光（例如天花板的燈片）
      //   view = { far, fogNear, fogFar } 這個場景看多遠（公尺）：鏡頭最遠畫到哪、地平線霧的範圍；沒填 = 預設（很大的戶外地圖才需要）
      //   cameraCollision = true：切到這個場景時強制打開鏡頭避開物體（窄隧道，鏡頭在牆外），離開時回到原本的設定
      //   patrol = AI 導航的 A、B 點 [[x, y, z], [x, y, z]]（世界座標，y = 地板高度，多層樓時用來分辨哪一層）：切到這個場景時填進 GUI「AI 導航」
      //   fightSpots = 格鬥位置 [{ x, y, z, r, halfWidth }, ...]：自由模式回到格鬥模式時，場景移到離 P1 最近的那個點（該點變成場地中心）
      //     x / y / z = 該點的世界座標（照這個場景預設的 transform 量，跟 patrol 一樣；y = 地板高度）
      //     r = 在該點打的時候場景再轉幾度（跟 transform.rotation 同方向，0 = 跟預設一樣的方向）；halfWidth = 該點的場地半寬（沒填 = 場景的 halfWidth）
      //     沒填 = 照舊回到目前的場地中心；props 不跟著移動（有 props 的場景先別用）
      scenes: {
        無: { model: null, halfWidth: 5 },
        // 建築學校（約 56 × 39 公尺的兩層樓建築，天花板約 3 公尺）：模型沿 z 方向有 1.8 度的傾斜（一樓地面 y = 0.0322·z + 0.004）
        // 模型外圍沒有地面：用柏油材質（程式產生，每 4 公尺重複）鋪一整片到建築外圍 5 公尺，高度貼著模型最低點（地基底部，約一樓地面下 0.9 公尺）
        // 改用草地：floor: { model: `${MODEL_DIR}/background/ground/simple_grass_ground_free_low_model.glb`, tileSize: 3, margin: 5 }
        // 模型裡 (14.5, -23) 北側那間教室（左右約 8 公尺、前後約 3 公尺）移到場地中心
        // 房間很淺，鏡頭在牆外，一定要開鏡頭避開物體
        // 巡邏：場地中心（一樓教室）↔ 二樓走廊（模型裡 (30, -12)，走模型裡 (10, -5) 附近的樓梯上去）
        建築學校: {
          model: `${MODEL_DIR}/background/construction_school.glb`, ground: [0, 0.0322, 0.004], transform: { x: -14.5, y: 0, z: 23, rotation: 0, scale: 1 },
          floor: { material: 'asphalt', tileSize: 4, margin: 5 },
          halfWidth: 4, place: '室內', cameraCollision: true,
          patrol: [[0, 0, 0], [15.5, 3, 11]],
          fightSpots: [{ x: 0, y: 0, z: 0, r: 0 }, { x: 15.5, y: 3, z: 11, r: 0 }],
        },
        // 模型中央是房子與門口台階：往後移，人物站在房子前的空地，房子當背景
        閥門房: {
          model: `${MODEL_DIR}/background/bayard_station_valve_house.glb`, ground: [0.0013, -0.0167, 9.416], transform: { x: 1.5, y: -0.05, z: -8.1, rotation: 0, scale: 0.9 }, halfWidth: 7.8,
          // 跟中世紀大教堂 (12, 10) 的營火互相連接（坐下傳送）
          props: [{ type: 'sit', url: `${MODEL_DIR}/items/animated_fire.glb`, sound: { name: 'campfire' }, warpTo: '中世紀大教堂', playFrames: -40, position: [33.5, -0.45, 6.6] }],
        },
        // 室內（天花板約 2.8 公尺）：模型裡 (-28, -1) 那塊大廳移到場地中心，打鬥線到鏡頭之間左右 7.5 公尺內沒有牆，背後牆約 3 公尺
        後室_VR: {
          model: `${MODEL_DIR}/background/backrooms_vr.glb`, ground: [0, 0, -0.12], transform: { x: 28, y: 0, z: 1, rotation: 0, scale: 1 }, place: '室內',
          props: [
            // 跟中世紀大教堂 (6, -50) 的營火互相連接（坐下傳送）
            { type: 'sit', url: `${MODEL_DIR}/items/animated_fire.glb`, sound: { name: 'campfire' }, warpTo: '中世紀大教堂', playFrames: -10, position: [28, 0, 2] },
            // 跟後室_PSX 的營火互相連接（坐下傳送）
            { type: 'sit', url: `${MODEL_DIR}/items/animated_fire.glb`, sound: { name: 'campfire' }, warpTo: '後室_PSX', playFrames: -40, position: [-21, 0, -2] },
            // 櫃子靠在打鬥場地後面的牆邊（牆約在 z = -3.3），門朝鏡頭（+z）
            { type: 'hide', url: `${MODEL_DIR}/items/locker_rough_texture.glb`, position: [3, 0, -2.9], facing: 0 },
          ],
        },
        // PSX 後室：PS1 風格的低面數後室；模型裡 (6, -22) 那塊移到場地中心：左右 9 公尺、前 16 公尺、背後牆 6 公尺，打鬥線到鏡頭之間沒有牆
        後室_PSX: {
          model: `${MODEL_DIR}/background/psx_-_backroom.glb`, ground: [0, 0, -0.34], transform: { x: -6, y: 0, z: 22, rotation: 0, scale: 1 }, place: '室內',
          // 跟後室_VR (-21, 0, -2) 的營火互相連接（坐下傳送）
          props: [{ type: 'sit', url: `${MODEL_DIR}/items/animated_fire.glb`, sound: { name: 'campfire' }, warpTo: '後室_VR', playFrames: -40, position: [3.5, 0, -23.5] }],
        },
        // Kane 後室（kane pixels）：原檔天花板 5.4 公尺，縮到 0.55 倍（約 3 公尺）；模型裡 (0, -39) 有燈的走道移到場地中心，打鬥線到鏡頭之間沒有牆
        後室_Kane: { model: `${MODEL_DIR}/background/backrooms_kane_pixels_map_asinc.glb`, ground: [0, 0, -0.19], transform: { x: 0, y: 0, z: 21.45, rotation: 0, scale: 0.55 }, place: '室內', view: { far: 200, fogNear: 40, fogFar: 180 }, emissive: { LIGHTZZZ: 0xfff6dc } },
        // 舊地鐵隧道：一整圈環狀隧道，原檔淨空只有寬 1.25、高 1.27 公尺，放大 3 倍（約寬 3.75、高 3.8 公尺）
        // 模型裡 z = -6.875 那段沿 x 的直線（約 18 公尺 × 3 倍）移到場地中心，沿隧道打；正後方 x = 0 有岔出去的通道當背景
        // 鏡頭在隧道牆外面，一定要開鏡頭避開物體
        // 程式生成城市（約 265 × 255 公尺，比例 1:1，大樓高到 100 公尺）：模型裡 (-35, 58.5) 東西向大馬路（寬約 10 公尺）的中間移到場地中心
        // 沿馬路打，左右 7.5 公尺內沒有障礙物，背後約 15 公尺是一排建築；街道很長、大樓很高，看遠一點
        城市: { model: `${MODEL_DIR}/background/procedural_city_5.glb`, transform: { x: 35, y: 0, z: -58.5, rotation: 0, scale: 1 }, view: { far: 400, fogNear: 60, fogFar: 350 } },
        地鐵隧道: { model: `${MODEL_DIR}/background/old_metro_tunnel_free.glb`, ground: [0, 0, 0.408], transform: { x: 0, y: 0, z: 14, rotation: 0, scale: 2 }, place: '室內', cameraCollision: true },
        // 中世紀大教堂（程式產生的暗色風化哥德風模型，含程式產生的貼圖）：模型原點 = 教堂正面前的石板廣場（左右 ±14 公尺），大門在原點正後方 12 公尺（寬 5、高約 9 公尺，門開著可以走進去）
        // 場地中心 = 模型裡 (0, -7)（廣場靠教堂那半邊，transform z = 7），場地半寬 14 = 整個廣場寬；以下 props、patrol 都是世界座標（= 模型座標 z + 7）
        // 鏡頭那側（+z）是中間的卵石道，兩旁各 6 座雕像（天使、騎士）與燈柱；左側草地有墓園；教堂內部：中殿寬約 13.6、長約 37 公尺，長椅（面向祭壇）、祭壇在最裡面
        // 草地 147 公尺見方（中心在 z = -20）；火盆、燈籠是模型裡的點光源（GameCore 依早晚調亮度、低畫質關掉）
        // 巡邏：模型原點（廣場靠卵石道那邊）↔ 教堂裡祭壇前
        中世紀大教堂: {
          model: `${MODEL_DIR}/background/medieval_cathedral.glb`, transform: { x: 0, y: 0, z: 7, rotation: 0, scale: 1 }, halfWidth: 14.5,
          view: { far: 200, fogNear: 40, fogFar: 130 }, // 草地邊緣約 70 公尺外：霧拉近一點，邊緣不會太明顯
          patrol: [[0, 0, 7], [0, 0, -35]],
          props: [
            // 營火 1：模型裡 (12, 10)，卵石道右邊的草地（雕像外側），跟閥門房的營火互相連接（坐下傳送）
            { type: 'sit', url: `${MODEL_DIR}/items/animated_fire.glb`, sound: { name: 'campfire' }, warpTo: '閥門房', playFrames: -40, position: [12, -0.07, 17] },
            // 營火 2：模型裡 (6, -50)，教堂裡祭壇右邊的第二層台階上（高 0.4），跟後室_VR (28, 0, 2) 的營火互相連接
            { type: 'sit', url: `${MODEL_DIR}/items/animated_fire.glb`, sound: { name: 'campfire' }, warpTo: '後室_VR', playFrames: -40, position: [6, 0.4, -43] },
          ],
        },
      },
      // 天空（GUI 可切換）：procedural = 程式畫的動態天空（skyDome.js）；其餘是 2:1 全景圖，當作無限遠的背景，3D 場景沒擋住的地方看得到
      skies: {
        動態天空: 'procedural',
        基隆: 'src/common/img/Keelung.jpg',
        晴天: 'src/common/img/DaySky.jpg',
        機庫外: 'src/common/img/hanger_exterior.webp',
      },
      mouseChordTime: 50, // 自由模式：滑鼠左右鍵在幾毫秒內先後按下算一起按（中攻擊）；輕 / 重攻擊會等這麼久才出
      dashTapWindow: 250, // 連按兩下方向鍵的間隔（毫秒）內算衝刺
      timeScaleStep: 0.1, // 遊戲速度快捷鍵（- / =）每按一下調多少
      characterHeight: 1.75, // 人物身高（公尺）：模型原始尺寸不同，載入後縮放成一致；characters 可個別填 height
      stageHalfWidth: 7.5, // 場地邊界 x = ±7.5（最大值；開啟「場景牆壁當邊界」時，場景的牆更近就縮到牆的位置）
      // 場景牆壁當邊界：從場地中心沿 ±x 方向、在這幾個高度（公尺）各發一條射線，最近碰到的場景物體就是邊界
      sceneWallHeights: [0.3, 1, 1.6],
      startGap: 3, // 開場兩人距離（P1 x = -1.5、P2 x = 1.5）
      maxDistance: 5, // 兩人最遠距離（公尺），超過時往外移動的一方被擋住
      rushInputFrames: 8, // 衝刺取消鍵按下後記住幾幀：跟出招鍵差幾幀內按都算
      bufferFrames: 8, // 任何動作結束前幾幀內按攻擊 / 絕招鍵會記住，動作最後一幀接著出招
      dashBufferFrames: 5, // 前前 / 後後的最後幾幀內按攻擊 / 絕招 / 再次衝刺會記住，衝刺結束接著出
      hitstopFrames: 3, // 命中時雙方停頓幀數（頓幀）；招式有填 hitstop 時用招式的
      // 受擊搖晃（招式有 hitShake 才搖）：被打中的人在頓幀期間沿 z 軸來回搖 cycles 次（頓幀越長搖得越慢）
      hitShake: { cycles: 2, amplitude: 0.15 },
      // 鏡頭晃動：命中時鏡頭上下左右抖 frames 幀、每秒 frequency 次，幅度線性減弱到 0
      // 招式有 cameraShake 照招式的；沒填的絕招用 superAmplitude（絕招命中不頓幀，改用晃鏡頭表現打擊感），一般招式不晃
      cameraShake: { frames: 12, frequency: 25, superAmplitude: 0.03 },
      // 環繞鏡頭（H）：一直看著兩人中點，前 pullTime 秒拉遠（距離 × pullScale），繞一整圈共 duration 秒，最後 returnTime 秒拉回原本的鏡頭（秒，不受遊戲速度影響）
      fightCameraY: 1.15, // 格鬥鏡頭的注視點高度（公尺）：越高人物在畫面裡越下面（腳下留空越少）
      // 場地變暗（絕招發動的瞬間）：用黑暗霧，以放招的人為中心 near ~ from 公尺漸暗（第 1 幀，凍結幀），
      // 之後全暗的距離慢慢拉到 to 公尺、天空跟著亮回來，frames 幀後關掉；人物不受影響（像聚光在人物身上）
      darkPulse: {
        near: 0, color: '#000000', skyDarken: 1,
        super: { from: 10, to: 30, frames: 40 }, // 絕招
      },
      orbitCamera: { duration: 3, pullTime: 0.5, returnTime: 0.5, pullScale: 1.8 },
      // 自由模式 → 格鬥模式（V）：人物飛回開場位置、鏡頭移回預設位置的過渡（時間同進入自由模式的鏡頭轉向 freeMode.js enterTime）
      //   arcHeight = 飛行弧線最高多高（公尺）
      fightReturn: { arcHeight: 1.2 },
      // 音效：一般招式命中 hit、絕招命中 superHit、防禦住 block、倒地 knockdown；其他 key 給招式的 sounds 用；{ url, volume } 可個別調音量
      sounds: {
        // 格鬥：打擊、防禦、倒地（src/sound/fight/hit）
        hit: { url: `${FIGHT_HIT_SOUND_DIR}/hit2.mp3`, volume: 0.8 },
        superHit: { url: `${FIGHT_HIT_SOUND_DIR}/hit2.mp3`, volume: 0.8 },
        block: `${FIGHT_HIT_SOUND_DIR}/hit1.mp3`,
        knockdown: `${FIGHT_HIT_SOUND_DIR}/knockdown.wav`,
        // 格鬥：絕招的語音、音效（src/sound/fight/superArt）
        dog_bear: `${FIGHT_SUPER_SOUND_DIR}/dog_bear.wav`,
        dog_bear_title: `${FIGHT_SUPER_SOUND_DIR}/dog_bear_title.wav`,
        kick_ball_title: `${FIGHT_SUPER_SOUND_DIR}/kick_ball_title.wav`,
        shake_head: `${FIGHT_SUPER_SOUND_DIR}/shake_head.wav`,
        shake_head_title: `${FIGHT_SUPER_SOUND_DIR}/shake_head_title.wav`,
        dodge_step_title: `${FIGHT_SUPER_SOUND_DIR}/dodge_step_title.wav`,
        wind_step_title: { url: `${FIGHT_SUPER_SOUND_DIR}/wind_step_title.wav`, volume: 0.8 },
        // 格鬥：動力系統（src/sound/fight/drive）
        DI: { url: `${FIGHT_DRIVE_SOUND_DIR}/DI.mp3`, volume: 0.2 },
        // 環境（src/sound/ambient）：循環播放；雨聲跟著雨量、營火聲跟著離人物的距離（見 _updateAmbientSound）
        raining: { url: `${AMBIENT_SOUND_DIR}/raining.wav`, bus: 'music' }, // 歸在設定的「環境音」（跟背景音樂同一條音量）
        campfire: { url: `${AMBIENT_SOUND_DIR}/campfire.mp3`, volume: 0.7 },
        // 天氣（src/sound/weather）：之後加
        // 背景音樂（src/sound/bgm）：載入完、按任意鍵開始後循環播放（_waitStart），白天 / 晚上依時間交叉淡入淡出（_updateBgm）
        bgmDay: { url: `${BGM_SOUND_DIR}/farmhouse-summer-early-morning-rural-countryside.mp3`, volume: 0.3, bus: 'music' },
        bgmNight: { url: `${BGM_SOUND_DIR}/silent-night-crickets-bullfrogs-insects-call-frogs.mp3`, volume: 0.8, bus: 'music' },
        roundJingle: { url: `${BGM_SOUND_DIR}/start-and-end.mp3`, volume: 0.5, bus: 'music' }, // 回合音樂：開頭給開打、結尾給倒地（roundSounds）
      },
      // 回合音樂（sounds.roundJingle）播哪一段：from 開始秒數（負數 = 從結尾往前算）、duration 秒
      roundSounds: {
        start: { from: 0, duration: 4 }, // 字幕出現 Fight 時：前 4 秒
        end: { from: -4, duration: 4 }, // 血量 0 倒地第 1 幀：後 4 秒
      },
      bgmFade: 2, // 背景音樂開始時的淡入秒數；早晚切換時每一段音量變化也用這個秒數平滑過去
      // 天氣聲：音量變化的平滑秒數（雨量本身也會依天氣過渡慢慢變，兩個疊起來）
      weatherSoundFade: 1,
      propSoundFade: 0.3, // 物件聲（營火）音量跟著距離變化的平滑秒數
      // 營火傳送（營火設定 warpTo）：坐下後黑暗霧最遠 far 公尺 → 0 花 fadeOut 秒（全黑）→ 換場景；
      // 載入完成、而且全黑至少 hold 秒後，0 → far 花 fadeIn 秒亮回來
      sceneWarp: { fadeOut: 3, hold: 1, fadeIn: 3, far: 100 },
      // 第一人稱時互動提示（F 坐下…）固定在螢幕上的位置（%）：準心下方，不跟著物件跑（物件提示在頂端上方，第一人稱時常常太高看不到）
      firstPersonPrompt: { x: 50, y: 64 },
      knockdownSoundFrame: 35, // 被打飛後第幾幀播倒地音效（身體碰到地面的時間點）
      // 絕招演出（遊戲幀）：鏡頭拉近 → 停留 → 拉回（遊戲繼續）
      // 拉近 + 停留期間其他一切凍結，放招的人從招式的 animStart 開始播（招式幀數推進、但不做命中判定）
      // 用遊戲幀計時：跟著 GUI 的遊戲速度、暫停，演出跟招式幀數永遠對得上
      superCamera: {
        zoomIn: 20,
        hold: 20,
        zoomOut: 20,
        // 演出時場地的霧（fogColor / fogNear / fogFar）：useFog = false 改用場地變暗（darkPulse），不疊這層霧
      useFog: false,
      // 拉近：沿著目前鏡頭的方向，拉到目前距離 × zoomRate，但不比 distance（公尺）更近；命中鏡頭也用同樣的距離
        distance: 3,
        zoomRate: 0.5,
        spotFadeIn: 10, // 聚光燈亮起幀數；鏡頭開始拉回時同步淡出
        dimLevel: 0.5, // 演出時場地燈光、背景變暗到原本的幾成（跟聚光燈同步淡入淡出）；1 = 不變暗
        // 演出時場地的霧（人物不受影響）：離鏡頭 fogNear ~ fogFar 公尺漸濃，鏡頭拉回時淡掉
        fogColor: 0x15161c,
        fogNear: 2,
        fogFar: 40,
      },
      // 命中鏡頭（招式的 hitCamera）的預設值；招式填物件可個別覆蓋。距離同絕招拉近（superCamera 的 distance、zoomRate）
      hitCamera: {
        angle: 60, // 從正後方往畫面前方（鏡頭那側）偏幾度；超過 90 = 從攻擊方前方拍正面（180 = 正前方）
        height: 0, // 鏡頭比注視點（胸口）高多少公尺
        lookAhead: { x: 0.3, y: -0.3 }, // 注視點從攻擊方胸口偏多少公尺：x = 往對手方向、y = 往上
        blendIn: 20, // 拉近幀數
        blendOut: 20, // 拉回幀數
      },
      // 特寫鏡頭（招式的 closeUp、動力衝擊對撞）：攻擊方背後、往觀眾那側偏 angle 度，距離 distance、離地 height（膝蓋），看兩人中間離地 lookY
      // 時間用真實時間（不受放慢影響）：拉近 blendIn 幀、打中後（頓幀結束起算）停留 hold 秒、拉回 blendOut 幀
      closeUp: { angle: 55, distance: 2.3, height: 0.5, lookY: 1, hold: 1.2, blendIn: 8, blendOut: 25 },
      // 打中放慢（招式的 slowMo）：遊戲速度 × rate，頓幀結束後持續 time 秒（真實時間），之後 fade 秒恢復
      slowMo: { rate: 0.25, time: 1, fade: 0.3 },
      // 動力衝擊對撞（反 DI：用霸體擋下對手的 DI）的瞬間：鏡頭只往兩人中間拉近一些（距離 × rate），同時放慢（slowMo）
      // 反 DI 打中後才切到特寫（closeUp）；沒打中就收招 / 被打斷時拉回。blendIn / blendOut = 拉近 / 拉回幀數（真實時間）
      clashCamera: { rate: 0.75, blendIn: 12, blendOut: 20 },
      // 反 DI 霸體擋下的放慢：頓幀結束後遊戲速度 × rate，只持續 frames 幀（放慢後的遊戲幀），之後直接恢復正常；反 DI 打中後才換成 slowMo
      clashSlowMo: { rate: 0.75, frames: 8 },
      // 用 e.code 判斷，開著中文輸入法也能操作
      p1Keys: {
        left: 'KeyA',
        right: 'KeyD',
        jump: ['KeyW', 'Space'], // W 或空白鍵垂直跳，加 A / D 斜跳；可填一個或多個 e.code
        down: 'KeyS', // 下：下 + 後 = 站在原地防禦（不後退）；前前 / 後後中間按到下就不算衝刺
        light: 'Numpad7',
        medium: 'Numpad8',
        heavy: 'Numpad9',
        rush: 'Numpad0', // 輕 / 中 / 重攻擊打中後：發光 + 往前衝刺；預約時段內先按會在打中時觸發
        di: 'Numpad6', // 動力衝擊（自由模式另有 R）
        // 絕招（SA）= 方向指令 + 攻擊鍵（moveSets.js 的 command）
        // 除錯：主鍵盤 4 ~ 9 直接出絕招（SG 照樣消耗）
        debugSupers: { Digit4: 'dodge_step', Digit5: 'kick_ball', Digit6: 'wind_step', Digit7: 'monkey_yarn', Digit8: 'dog_bear', Digit9: 'shake_head' },
      },
      freeSupers: { KeyQ: 'dodge_step', KeyE: 'kick_ball' }, // 自由模式的絕招快捷鍵（方向指令 S → D / S → A 照常可以用）
      p2AttackKey: 'NumpadAdd', // 按著數字鍵盤 + 再按出招鍵 = P2 出招
      p2Keys: {
        left: 'ArrowLeft',
        right: 'ArrowRight',
        jump: 'ArrowUp', // ↑ 垂直跳，↑ + ← / → 斜跳
        down: 'ArrowDown', // ↓ + 後 = 站在原地防禦（不後退）
      },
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

    // 3. setup DOM cache
    this.stageEl = document.querySelector(this.el)
    this.loadingEl = document.querySelector('#loading')
    this.loadingPercentEl = this.loadingEl.querySelector('.js-loading-percent') // 載入中 XX%...
    this.loadingTaskEl = this.loadingEl.querySelector('.js-loading-task') // 正在做什麼（小字）
    this.keycapEls = document.querySelectorAll('[data-key]')
    this.helpMenuEl = document.querySelector('#helpMenu') // 操作說明（主選單 → 操作說明）
    this.helpBodyEl = this.helpMenuEl?.querySelector('.js-help-body')
    this.menuEl = document.querySelector('#mainMenu') // 主選單（Esc）
    this.tintEls = { glow: document.querySelector('.js-tint-glow'), flash: document.querySelector('.js-tint-flash') } // 第一人稱畫面四周染色
    this.isMenuOpen = false // 主選單開著：遊戲暫停、遊戲按鍵不理
    this.menuOpenedAt = 0 // 主選單打開的時間（performance.now），擋掉同一次 Esc 又關掉
    this.menuBtns = [...(this.menuEl?.querySelectorAll('[data-action]') ?? [])]
    this.menuIndex = 0 // 鍵盤選到第幾個按鈕（W / S）
    this.menuHover = null // 滑鼠移上去的按鈕（優先顯示成選中，移開回到 menuIndex）

    // 4. setup runtime state
    this.mixamo = new MixamoLoader()
    this.sourceCache = {} // url → Promise<{ scene, clips }>，同一個人物只綁定一次
    this.p1 = null
    this.p2 = null
    this.keys = new Set()
    this.motions = { p1: new MotionInput(), p2: new MotionInput() } // 方向指令（絕招）
    // GUI 勾選「AI 操作」時由 AI 按鍵；SG 不足時不放絕招
    this.ai = {
      p1: new FighterAI({
        canSuper: key => this.combat.gauges.p1.canSuper(this.p1.moves[key]?.sgCost),
        getGauges: () => ({ self: this.combat.gauges.p1, opp: this.combat.gauges.p2 }),
        getSuperStartup: (fighter, key) => this._getSuperStartup(fighter, key),
      }),
      p2: new FighterAI({
        canSuper: key => this.combat.gauges.p2.canSuper(this.p2.moves[key]?.sgCost),
        getGauges: () => ({ self: this.combat.gauges.p2, opp: this.combat.gauges.p1 }),
        getSuperStartup: (fighter, key) => this._getSuperStartup(fighter, key),
      }),
    }
    this.ai.p1.setLevel('Lv3') // AI 預設是 Lv0（什麼都不做）；P1 的 AI 操作維持以前的預設 Lv3（P2 跟著回合的 Lv）
    this.pendingDash = { p1: 0, p2: 0 } // 格鬥模式連按兩下方向鍵：衝刺方向（世界座標），下一幀遊戲邏輯取走
    this.mouseChord = null // 等另一個滑鼠鍵中：{ button, timer }（見 _onMouseButton）
    this.lastTap = { p1: { code: '', time: 0 }, p2: { code: '', time: 0 } } // 上一次按下的方向鍵，判斷連按用
    this.stageMaxHalfWidth = this.stageHalfWidth // GUI 設定的場地半寬；實際邊界 stageHalfWidth 可能被場景的牆縮小
    this.defaultHalfWidth = this.stageHalfWidth // 場景沒填 halfWidth 時用的半寬
    this.activeProp = null // P1 正在用的物件（坐著的營火、躲著的櫃子）
    this.cameraPull = 0 // 跳躍時鏡頭額外往後拉的距離
    this.returning = null // 自由 → 格鬥模式的過渡中：{ time, duration, items: [{ fighter, from, to, fromRot, toRot }], camFrom, camTo }
    this.hitCam = null // 命中鏡頭中：{ attacker, move, phase: 'in' / 'out', time, fromPos, fromTarget, base: { target, offset }, hold（特寫鏡頭才有） }
    this.slowTime = null // 打中放慢中：已經過幾秒（真實時間），null = 沒有放慢
    this.slowCfg = null // 這次放慢的設定 { rate, time, fade }（秒，真實時間）；null = slowMo
    this.shake = null // 受擊搖晃中：{ fighters, time, duration（秒）, cycles, amplitude }
    this.accumulator = 0 // 尚未消化的時間，累積滿 1/60 秒就推進 1 幀
    this.superDim = 0 // 絕招演出的變暗程度（0 = 正常、1 = 暗到 dimLevel）
    this.pulse = null // 場地變暗中（darkPulse）：{ fighter, time（幀）, from, to, frames }
    this.superFogAmount = 0 // 絕招演出的霧濃度 0 ~ 1（場地的霧：平常是地平線霧，演出時漸變成演出的霧，人物不受影響）
    // 以下在 _setupScene 建立（engine/）：
    //   sky 天空與霧、environment 場景模型與物件、cameraShaker 晃鏡頭、cameraCollision 鏡頭避開物體、
    //   cameraDrag 鎖定鏡頭時拖曳、orbiter 環繞鏡頭（H）、pointerLook 自由模式的滑鼠視角
    this.cinematic = null // 絕招演出中：{ fighter, time, frozenSteps, animStart, fromTarget, fromOffset, zoomPos, zoomTarget }
    this.combat = null // 共用的戰鬥流程（combat.js）：輸入預約、頓幀、吸附、連段等狀態都在裡面
    this.lineSpace = null // 格鬥模式的空間規則
    this.superSpot = null // 絕招聚光燈：{ light, aim, peak }
    this.frameMeter = new FrameMeter()
    this.inputHistory = new InputHistory() // P1 的按鍵紀錄
    this.moveList = new MoveList({
      getFighter: () => this.p1,
      getGauge: () => this.combat.gauges.p1,
      isFree: () => this.freeMode.isActive,
      onClose: () => this._setMoveListOpen(false),
    })
    // 回合流程：Ready → Fight → 打倒 P2（You Win → 飛回開場位置 → 電腦難度 +1）/ 被打倒（從頭開始 / 再接再勵）
    this.round = new Round({
      levels: Object.keys(AI_LEVELS),
      onFight: () => this.sound.play('roundJingle', 0, null, this.roundSounds.start),
      onLevelChange: level => this._applyP2AILevel(level),
      onWinDone: () => this._startWalkBack(),
      onLoseChoice: isRestart => this._startRound({ level: isRestart ? 1 : this.round.level }),
    })
    this.walkBack = null // 打贏後兩人回到開場位置中：{ isUp（P2 起身完了）, hop（飛回去中）}
    // 設定（主選單 → 設定）：畫質、音量；存在 localStorage，一開始就照存的值建立聲音、渲染器（_applySettings）
    this.settings = new SettingsMenu({
      onChange: (values, key) => this._applySettings(values, key),
      onClose: () => this._setSettingsOpen(false),
      onAction: action => action === 'fullscreen' && this._toggleFullscreen(),
    })
    const { master, music, sfx } = this.settings.values
    this.sound = new Sound({ files: this.sounds, volume: master, busVolumes: { music, sfx } })
    this.isLoading = false
    this.params = {
      p1: this.characters[0].name,
      p2: this.characters[1].name,
      p2Guard: false, // P2 木樁一直按著後（防禦）
      p1AI: false, // P1 由 AI 操作
      p2AI: false, // P2 由 AI 操作
      p2AILevel: 'Lv1', // P2 電腦難度（AI_LEVELS 的 key）：跟著回合的 Lv（打贏 +1），GUI 可直接改
      scene: '閥門房',
      sky: '動態天空',
      skyRotation: 16, // 天空水平轉動角度（度）
      cloudCover: 0.5, // 動態天空的雲量 0 ~ 1
      // 地平線霧：場景模型越遠越融進天空的地平線色（離鏡頭 fogNear ~ fogFar 公尺漸濃），模型邊緣和天空不會有明顯分界
      //   霧色 = 動態天空的地平線色；全景圖則取圖片地平線那一圈的平均色
      horizonFog: true,
      fogNear: 15,
      fogFar: 70,
      // 黑暗霧（取代地平線霧）：以中心點為圓心，開始 ~ 全暗（公尺）之間漸暗；天空變暗 0 ~ 1；人物不受影響
      darkFog: false,
      darkFogNear: 4,
      darkFogFar: 14,
      darkFogSky: 1,
      darkFogColor: '#000000',
      // 目前 3D 場景的擺放（切換場景時換成該場景的 transform）：水平轉動（度）、位移（公尺；y 負數 = 往下）、大小倍率
      envRotation: 0,
      envOffsetX: 0,
      envOffsetY: 0,
      envOffsetZ: 0,
      envScale: 1,
      sceneWalls: true, // 場景牆壁當邊界
      showGround: true, // 影子地板
      timeScale: 1,
      paused: false,
      moveSpeed: 2.2, // 前走速度（公尺 / 秒）；後退 = × backSpeedRate（fighter.js）
      showDebug: false, // 除錯顯示（O）：X 軸刻度尺與座標 + 判定框 + 左右邊界牆
      cameraCollision: false, // 鏡頭避開物體（B）：注視點和鏡頭之間被場景擋住時，鏡頭拉近到物體前面
      showXray: false, // 透視剪影（X，預設關閉）：鏡頭跟隨的人（自由模式跟隨的人、格鬥模式 P1）被場景擋住時，畫出剪影
      showInputs: true, // P1 按鍵紀錄顯示（P 跟著幀數表一起；GUI 可以單獨開關）
      showFrameMeter: true, // 幀數表 + 連段傷害顯示（P）
      place: '室外', // 室內 / 室外（換場景時照場景設定的 place）
      navSlot: 'p2', // AI 導航：誰走（GUI「AI 導航」）
      navPatrol: false, // AI 導航：在 A、B 之間巡邏
      showNav: false, // AI 導航：顯示可走的範圍與路徑
    }
    // AI 導航的 A、B 點（世界座標；換場景時換成場景設定的 patrol）
    this.navPoints = { a: { x: 0, y: 0, z: 0 }, b: { x: 0, y: 0, z: 0 } }

    // 5. init
    this.init()
  }

  async init() {
    this._setupScene()
    this._setupGui()
    this.bindEvents()
    this.core.start()

    this.isBgmOn = false // 背景音樂開始播了沒（按任意鍵開始後才播，_updateBgm）
    this.bgmLevels = {} // 背景音樂（bgmDay / bgmNight）最後設定的音量
    this.isWaitingStart = true //一開始載入：載入畫面留著，載完按任意鍵才開始第一局（_waitStart）
    try {
      // 兩個人物（含所有動作檔）一起下載，載入畫面的百分比才是全部檔案加起來的總進度
      this._showLoading(true)
      ;[this.params.p1, this.params.p2].forEach(name => {
        const config = this.characters.find(c => c.name === name)
        if (config) this._loadSource(config).catch(() => {}) // 失敗由下面 setCharacter 的 await 處理
      })
      await this.setCharacter('p1', this.params.p1)
      await this.setCharacter('p2', this.params.p2) // 兩人都好了：開局（見 setCharacter），先停在等開始
      this.round.hold()
      this.isStartReady = true // 人物都載完了（場景可能還在載）
      this._waitStart()
    } catch (err) {
      console.error(err)
      this._showLoading(true, '載入失敗，請看 console')
    }
  }

  /**
   * 一開始載入完：載入畫面換成「按任意鍵開始...」，按任意鍵 / 點擊才關掉、開始第一局 Ready → Fight
   * 場景還在載入時等它載完（onLoadEnd 會再呼叫一次）；那一下按鍵攔下來，不當成遊戲操作（例如 Esc 開選單）
   * 點 / 按在畫面下方的小按鈕（#helpDock）或 GUI 上不算
   */
  _waitStart() {
    if (!this.isWaitingStart || !this.isStartReady || this.sceneLoads > 0 || this.loadingEl.classList.contains('is_ready')) return
    this._showLoading(true)
    this.loadingEl.classList.add('is_ready')
    const start = e => {
      // 畫面下方的小按鈕（操作說明 ? / 除錯）、GUI 控制台照常操作，不算開始
      if (e.target instanceof Element && e.target.closest('#helpDock, .lil-gui')) return
      e.preventDefault()
      e.stopImmediatePropagation()
      if (e.type === 'keydown' && e.repeat) return
      window.removeEventListener('keydown', start, true)
      window.removeEventListener('pointerdown', start, true)
      this.sound.unlock() // 攔下了按鍵，音效的自動解鎖收不到：這裡解鎖
      this.isBgmOn = true // 背景音樂開始循環播放（_updateBgm：依時間決定白天 / 晚上的音量；解鎖 / 載入好之後才真的開始）
      this.isWaitingStart = false
      this._showLoading(false) // 「按任意鍵開始...」留著一起淡出（is_ready 等下次打開載入畫面才拿掉）
      this.round.startReady()
    }
    window.addEventListener('keydown', start, true)
    window.addEventListener('pointerdown', start, true)
  }

  bindEvents() {
    // 操作說明 (?)、除錯 (bug)：一次只開一個
    const closeOthers = (popup, isOpen) => {
      if (isOpen) this.popups.forEach(other => other !== popup && other.isOpen && other.toggle(false))
    }
    this.helpMenuEl?.querySelector('.js-help-close')?.addEventListener('click', () => this._setHelpOpen(false))
    document.addEventListener('fullscreenchange', () => this._showFullscreenState())
    this.popups = ['#debugHelp'].filter(el => document.querySelector(el)).map(el => new Popup({ el, onToggle: closeOthers }))
    // 滑鼠右鍵是重攻擊：不跳出瀏覽器的右鍵選單
    window.addEventListener('contextmenu', e => e.preventDefault())
    // 主選單的按鈕
    this.menuEl?.addEventListener('click', e => {
      const btn = e.target.closest('[data-action]')
      if (btn) this._onMenuAction(btn.dataset.action)
    })
    // 滑鼠移上去：先選它；移開：回到鍵盤選的那個
    this.menuBtns.forEach(btn => {
      btn.addEventListener('mouseenter', () => {
        this.menuHover = btn
        this._showMenuFocus()
      })
      btn.addEventListener('mouseleave', () => {
        if (this.menuHover === btn) this.menuHover = null
        this._showMenuFocus()
      })
    })

    window.addEventListener('keydown', e => {
      // Alt：放開滑鼠鎖定（自由模式），游標出現可以點 GUI；點畫面再鎖定
      if (e.code === 'AltLeft' || e.code === 'AltRight') {
        e.preventDefault()
        this.pointerLook.unlock()
      }
      // P1 被打倒的選單（從頭開始 / 再接再勵）：A / D 選、F / Enter 確定；其他遊戲按鍵都不理
      if (this.round.isMenuOpen) {
        this.round.onKey(e)
        return
      }
      // Esc：主選單開關（剛被 onLost 打開的同一次 Esc 不算，不然會馬上關掉）；主選單開著時其他遊戲按鍵都不理
      if (e.code === 'Escape') {
        e.preventDefault()
        if (e.repeat || performance.now() - this.menuOpenedAt <= 300) return
        if (this.moveList.isOpen) this._setMoveListOpen(false) // 招式表：先回到主選單
        else if (this.isHelpOpen) this._setHelpOpen(false) // 操作說明：先回到主選單
        else if (this.settings.isOpen) this.settings.close() // 設定：先回到主選單
        else this._setMenuOpen(!this.isMenuOpen)
        return
      }
      if (this.isMenuOpen) {
        this._onMenuKey(e) // W / S 選、F 確定
        return
      }
      // 出招鍵：按著數字鍵盤 + = P2 出招，否則 P1；該玩家由 AI 操作時不理會
      const isAttackKey = this._isAttackKey(e.code)
      const slot = isAttackKey && this.keys.has(this.p2AttackKey) ? 'p2' : 'p1'
      if (!e.repeat && isAttackKey && !this.params[`${slot}AI`] && this._canFightInput()) {
        if (e.code === this.p1Keys.light) this._pressAttack(slot, 'light')
        if (e.code === this.p1Keys.medium) this._pressAttack(slot, 'medium')
        if (e.code === this.p1Keys.heavy) this._pressAttack(slot, 'heavy')
        if (e.code === this.p1Keys.di) this._pressDI(slot)
        if (e.code === this.p1Keys.rush) this._pressRush(slot)
        const superKey = this.p1Keys.debugSupers[e.code]
        if (superKey) this.combat.pressAttack(slot, superKey)
      }
      // 自由模式（P1）：R = 動力衝擊；Q / E = 絕招（freeSupers）；左 Shift 在出拳碰到對手後按 = 衝刺取消（揮空不算，沒出拳時照常是快跑）
      if (!e.repeat && this.freeMode.isActive && !this.returning && !this.params.p1AI) {
        if (e.code === 'KeyR') this._pressDI('p1')
        if (this.freeSupers[e.code]) this.combat.pressAttack('p1', this.freeSupers[e.code])
        // 按下當下這一招已經碰到對手（canRush：打中或被防禦、可以取消的招）才算；揮空不預約，免得收招後變成原地衝刺
        if (e.code === 'ShiftLeft' && this.p1?.canRush) this._pressRush('p1')
      }
      // 連按兩下方向鍵 = 衝刺：只有格鬥模式（自由模式用 Shift 快跑）
      if (!e.repeat && !this.freeMode.isActive) {
        this._detectDash('p1', e.code)
        this._detectDash('p2', e.code)
      }
      if (!e.repeat && e.code === 'Digit0') this._togglePause() // 主鍵盤 0（數字鍵盤 0 是衝刺取消）
      // 介面 / 除錯 / AI / 遊戲速度快捷鍵；在 GUI 輸入框打字時不觸發
      if (!e.target.closest?.('input, textarea, select')) {
        if (!e.repeat && e.code === 'KeyP') this._setFrameMeterVisible(!this.params.showFrameMeter)
        if (!e.repeat && e.code === 'KeyO') this._setDebugVisible(!this.params.showDebug)
        if (!e.repeat && e.code === 'KeyX') this._setXrayVisible(!this.params.showXray)
        // 主鍵盤 1 ~ 0 留給除錯工具：1 = P1 AI、2 = P2 AI、3 = 重置狀態、0 = 暫停（數字鍵盤的數字是出招鍵，e.code 不同）
        if (!e.repeat && e.code === 'Digit1') this._toggleAI('p1')
        if (!e.repeat && e.code === 'Digit2') this._toggleAI('p2')
        if (!e.repeat && e.code === 'Digit3') this._resetState()
        if (!e.repeat && e.code === 'KeyN') this.freeMode.switchFollow()
        if (!e.repeat && e.code === 'KeyC' && !this.returning) this.freeMode.toggleFirstPerson()
        if (!e.repeat && e.code === 'Backslash') this._resetGui()
        if (!e.repeat && e.code === 'KeyB') this._setCameraCollision(!this.params.cameraCollision)
        if (!e.repeat && e.code === 'KeyH') this.startOrbitCamera()
        if (!e.repeat && e.code === 'KeyV' && !this.returning) this.toggleFreeMode()
        if (!e.repeat && e.code === 'KeyF') this._interact()
        // 遊戲速度：主鍵盤 Backspace 左邊的 - / =（數字鍵盤的 - + 不算，e.code 不同）；按住會連續調
        if (e.code === 'Minus') this._changeTimeScale(-this.timeScaleStep)
        if (e.code === 'Equal') this._changeTimeScale(this.timeScaleStep)
        if (!e.repeat && e.code === 'Backspace') this._changeTimeScale(1 - this.params.timeScale) // 遊戲速度回到 1x
      }
      // 方向鍵、空白鍵預設會捲動頁面（空白鍵也會按到 GUI 上有焦點的按鈕）
      if (Object.values(this.p2Keys).includes(e.code) || [this.p1Keys.jump].flat().includes(e.code)) e.preventDefault() // ↓ 也會捲動頁面
      this.keys.add(e.code)
      this._updateMotions()
      this._updateKeycaps()
    })

    window.addEventListener('keyup', e => {
      if (e.code === 'AltLeft' || e.code === 'AltRight') e.preventDefault() // 不要讓瀏覽器把焦點移到選單列
      this.keys.delete(e.code)
      this._updateMotions()
      this._updateKeycaps()
    })

    // 切換視窗時 keyup 不會觸發，避免人物一直走
    window.addEventListener('blur', () => {
      this.keys.clear()
      this._updateMotions()
      this._updateKeycaps()
    })
  }

  /** 格鬥模式還沒開打（Ready → Fight 字幕中、等開始、You Win 後）：出招鍵不理；自由模式沒有回合，照常 */
  _canFightInput() {
    return this.freeMode.isActive || this.round.isFighting
  }

  /** 出招鍵（輕 / 中 / 重 / 動力衝擊 / 衝刺取消 / 絕招）：P1 直接按、P2 按著數字鍵盤 + 按同一組鍵 */
  _isAttackKey(code) {
    const k = this.p1Keys
    return [k.light, k.medium, k.heavy, k.di, k.rush].includes(code) || !!k.debugSupers[code]
  }

  /** 方向鍵有變化：記錄雙方現在的方向（方向指令用） */
  _updateMotions() {
    const now = performance.now()
    Object.entries({ p1: this.p1Keys, p2: this.p2Keys }).forEach(([slot, keys]) => {
      const x = (this.keys.has(keys.right) ? 1 : 0) - (this.keys.has(keys.left) ? 1 : 0)
      const isDown = this.keys.has(keys.down)
      this.motions[slot].update(x, isDown, now)
      if (slot === 'p1') this.inputHistory.setDirection(x, Number([keys.jump].flat().some(code => this.keys.has(code))) - Number(isDown), now)
    })
  }

  /** 按攻擊鍵（light / medium / heavy）：前面完成方向指令、SG 夠就出絕招，否則出普通攻擊 */
  _pressAttack(slot, button) {
    this._logInput(slot, button)
    this.combat.pressAttack(slot, this._getCommandMove(slot, button) ?? button)
  }

  /** 按動力衝擊 */
  _pressDI(slot) {
    this._logInput(slot, 'DI')
    this.combat.pressAttack(slot, 'DI')
  }

  /** 按衝刺取消 */
  _pressRush(slot) {
    this._logInput(slot, 'rush')
    this.combat.input[slot].rushLife = this.rushInputFrames
  }

  /** 按鍵紀錄只記 P1 */
  _logInput(slot, key) {
    if (slot === 'p1') this.inputHistory.press(key, performance.now())
  }

  /**
   * 方向指令 + 攻擊鍵 → 絕招 key；沒完成指令、SG 不足、人在空中 = null（照常出普通攻擊）
   * 格鬥模式的前 / 後看面向（起身等還不能轉身時看對手的位置，Fighter.inputSign）；自由模式固定 D = 前、A = 後（手的動作跟格鬥模式面向右時一樣）
   */
  _getCommandMove(slot, button) {
    const fighter = this[slot]
    if (!fighter || fighter.isAirborne) return null
    const now = performance.now()
    const dir = this.motions[slot].read(this.freeMode.isActive ? 1 : fighter.inputSign, now)
    const key = dir && Object.keys(fighter.moves).find(k => fighter.moves[k].command?.dir === dir && fighter.moves[k].command.button === button)
    if (!key || !this.combat.gauges[slot].canSuper(fighter.moves[key].sgCost)) return null
    this.motions[slot].clear(now)
    return key
  }

  /** 幀數表 + 連段傷害 + 左上的按鍵紀錄顯示 / 收合（P、GUI「顯示幀數表」）；下方的除錯 (bug) 不受影響 */
  _setFrameMeterVisible(isVisible) {
    this.params.showFrameMeter = isVisible
    document.querySelectorAll('#frameMeter, #comboDebug').forEach(el => el.classList.toggle('is_uiHide', !isVisible))
    this.guiControllers?.showFrameMeter.updateDisplay()
    this._setInputsVisible(isVisible) // 按鍵紀錄跟著一起（GUI「顯示按鍵紀錄」可以單獨開關）
  }

  /** P1 按鍵紀錄顯示 / 收合（P 跟著幀數表一起、GUI 單獨開關） */
  _setInputsVisible(isVisible) {
    this.params.showInputs = isVisible
    this.inputHistory.setVisible(isVisible)
    this.guiControllers?.showInputs.updateDisplay()
  }

  /** 透視剪影開關（X、GUI「被擋住時透視角色」），見 _updateXray */
  _setXrayVisible(isVisible) {
    this.params.showXray = isVisible
    this.guiControllers?.showXray.updateDisplay()
  }

  /** 除錯顯示（O、GUI）：X 軸刻度尺與座標、判定框、左右邊界牆、骨架一起 */
  _setDebugVisible(isVisible) {
    this.params.showDebug = isVisible
    this.stage.setRulerVisible(isVisible)
    this.stage.setWallsVisible(isVisible)
    this.hud.setCoordsVisible(isVisible)
    ;[this.p1, this.p2].filter(Boolean).forEach(f => {
      f.setDebugVisible(isVisible)
      f.setSkeletonVisible(isVisible)
    })
    this.guiControllers?.showDebug.updateDisplay()
  }

  /** 自由模式滑鼠鍵（滑鼠鎖定中）：左鍵 = 輕攻擊、右鍵 = 重攻擊、左右一起按 = 中攻擊、中鍵 = 鎖定對手開關 */
  _onMouseButton(button) {
    if (button === 1) {
      this.freeMode.toggleLockOn()
      return
    }
    if (this.params.p1AI || this.returning || this.isMenuOpen) return
    if (button !== 0 && button !== 2) return
    // 第一個鍵先等 mouseChordTime 毫秒：期間按了另一個鍵 → 中攻擊，沒有就出原本的
    const prev = this.mouseChord
    if (prev && prev.button !== button) {
      this._clearMouseChord()
      this._pressMouseAttack('medium')
      return
    }
    if (prev) this._flushMouseChord() // 同一個鍵連按：前一下先出
    this.mouseChord = { button, timer: setTimeout(() => this._flushMouseChord(), this.mouseChordTime) }
  }

  /** 沒等到另一個滑鼠鍵：出原本的輕 / 重攻擊 */
  _flushMouseChord() {
    const { button } = this.mouseChord
    this._clearMouseChord()
    this._pressMouseAttack(button === 0 ? 'light' : 'heavy')
  }

  _clearMouseChord() {
    clearTimeout(this.mouseChord?.timer)
    this.mouseChord = null
  }

  _pressMouseAttack(key) {
    // 等待期間離開自由模式、打開選單等：不出招
    if (!this.freeMode.isActive || this.params.p1AI || this.returning || this.isMenuOpen) return
    this._pressAttack('p1', key)
  }

  /** 重置狀態（主鍵盤 3）：立刻取消出拳 / 招式（格鬥模式全部重置；自由模式位置、面向保留），HP / DG / SG / WL 回到初始值 */
  _resetState() {
    if (this.returning) return
    this.freeMode.isActive ? this._cancelFreeMoves() : this.resetAll()
    this.combat.resetGauges()
  }

  /**
   * 主選單開關（Esc）：開著時遊戲暫停（_update 的 gameDelta = 0）、清掉按著的鍵、放開滑鼠鎖定
   * 關掉時自由模式重新鎖定滑鼠（瀏覽器不允許的話，點畫面再鎖定）；isRelock = false 不鎖（例如要看操作說明）
   * P1 被打倒的選單開著時不開
   */
  _setMenuOpen(isOpen, { isRelock = true } = {}) {
    if (!this.menuEl || this.isMenuOpen === isOpen) return
    if (isOpen && this.round.isMenuOpen) return
    this.isMenuOpen = isOpen
    this.menuEl.hidden = !isOpen
    this.sound.setPaused(isOpen) // 主選單開著：聲音暫停，關掉後接著播
    if (isOpen) {
      this.menuOpenedAt = performance.now()
      this.menuIndex = 0 // 每次打開都從第一個（繼續）開始
      this.menuHover = null
      this._showMenuFocus()
      this.keys.clear()
      this._updateKeycaps()
      this.pointerLook.unlock()
      return
    }
    if (this.menuEl.contains(document.activeElement)) document.activeElement.blur() // 關掉後空白鍵（跳）不會按到選單按鈕
    if (isRelock && this.freeMode.isActive && !this.returning) this.pointerLook.lock()
  }

  /** 主選單開著時的按鍵：W / ↑、S / ↓ 上下選（頭尾循環）、F 確定（Enter / 空白鍵由按鈕本身的 click 處理） */
  _onMenuKey(e) {
    if (this.settings.isOpen) {
      this.settings.onKey(e) // W / S 選哪一列、A / D 調整、F 確定
      return
    }
    if (this.isHelpOpen) {
      // 操作說明：W / S（↑ / ↓）往上 / 往下捲、F 返回
      const scroll = { KeyW: -1, ArrowUp: -1, KeyS: 1, ArrowDown: 1 }[e.code]
      if (scroll) {
        e.preventDefault()
        this.helpBodyEl?.scrollBy({ top: scroll * 120, behavior: 'smooth' })
      } else if (e.code === 'KeyF' && !e.repeat) {
        this._setHelpOpen(false)
      }
      return
    }
    if (this.moveList.isOpen) {
      // 招式表：A / D（← / →）換頁、W / S（↑ / ↓）往上 / 往下捲、1 ~ 4 直接跳頁、F 返回
      const turn = { KeyA: -1, ArrowLeft: -1, KeyD: 1, ArrowRight: 1 }[e.code]
      const scroll = { KeyW: -1, ArrowUp: -1, KeyS: 1, ArrowDown: 1 }[e.code]
      const page = /^Digit[1-9]$/.test(e.code) ? Number(e.code.slice(5)) - 1 : -1
      if (turn) {
        e.preventDefault()
        if (!e.repeat) this.moveList.turn(turn)
      } else if (scroll) {
        e.preventDefault()
        this.moveList.scroll(scroll)
      } else if (page >= 0 && page < this.moveList.pageCount) {
        this.moveList.setPage(page)
      } else if (e.code === 'KeyF' && !e.repeat) {
        this._setMoveListOpen(false)
      }
      return
    }
    const count = this.menuBtns.length
    if (!count) return
    const move = { KeyW: -1, ArrowUp: -1, KeyS: 1, ArrowDown: 1 }[e.code]
    if (move) {
      e.preventDefault()
      // 從目前顯示選中的那個開始移（滑鼠停在某個按鈕上時從它開始）
      const from = this.menuHover ? this.menuBtns.indexOf(this.menuHover) : this.menuIndex
      this.menuIndex = (from + move + count) % count
      this.menuHover = null
      this._showMenuFocus()
      return
    }
    if (e.code === 'KeyF' && !e.repeat) {
      e.preventDefault()
      const btn = this.menuHover ?? this.menuBtns[this.menuIndex]
      if (btn) this._onMenuAction(btn.dataset.action)
    }
  }

  /** 主選單的選中顯示：滑鼠移上去的優先，否則鍵盤選的（is_active + focus，Enter / 空白鍵也按得到它） */
  _showMenuFocus() {
    const target = this.menuHover ?? this.menuBtns[this.menuIndex]
    this.menuBtns.forEach(btn => btn.classList.toggle('is_active', btn === target))
    if (this.isMenuOpen) target?.focus({ preventScroll: true })
  }

  /** 招式表開關：蓋在主選單上，關掉回到主選單 */
  _setMoveListOpen(isOpen) {
    if (isOpen) this.moveList.open()
    else this.moveList.close()
    this.menuEl.hidden = this.moveList.isOpen
    if (!this.moveList.isOpen) this._showMenuFocus()
  }

  /** 操作說明是否開著（蓋在主選單上） */
  get isHelpOpen() {
    return !!this.helpMenuEl && !this.helpMenuEl.hidden
  }

  /** 操作說明開關：跟招式表一樣蓋在主選單上，關掉回到主選單 */
  _setHelpOpen(isOpen) {
    if (!this.helpMenuEl) return
    this.helpMenuEl.hidden = !isOpen
    this.menuEl.hidden = isOpen
    if (isOpen) {
      this.helpBodyEl?.scrollTo({ top: 0 })
      this.helpMenuEl.querySelector('.js-help-close')?.focus({ preventScroll: true })
    } else {
      this._showMenuFocus()
    }
  }

  /** 主選單按鈕：繼續 / 重新開始 / 招式表 / 設定 / 操作說明 */
  _onMenuAction(action) {
    if (action === 'resume') {
      this._setMenuOpen(false)
    } else if (action === 'restart') {
      this._setMenuOpen(false, { isRelock: false })
      this._restartFromMenu()
    } else if (action === 'moves') {
      this._setMoveListOpen(true)
    } else if (action === 'help') {
      this._setHelpOpen(true)
    } else if (action === 'settings') {
      this._setSettingsOpen(true)
    }
  }

  /** 全螢幕切換（設定 → 全螢幕；設定視窗留著，切換後可以再按 Esc 回到遊戲） */
  _toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen?.()
    else document.documentElement.requestFullscreen?.().catch(() => {})
  }

  /** 設定裡全螢幕按鈕的文字跟著目前狀態（按 Esc 離開全螢幕也會變；瀏覽器的 F11 全螢幕不會通知網頁，不算） */
  _showFullscreenState() {
    const isOn = !!document.fullscreenElement
    this.settings.setActionState('fullscreen', { text: isOn ? '離開' : '開啟', isOn })
  }

  /** 設定開關：跟操作說明一樣蓋在主選單上，關掉回到主選單 */
  _setSettingsOpen(isOpen) {
    this.menuEl.hidden = isOpen
    if (isOpen) this.settings.open()
    else this._showMenuFocus() // settings.close 會再呼叫回來（onClose），這裡不重複關
  }

  /** 套用設定：畫質 → 渲染器；音量 → 總音量、音樂、音效（key 沒給 = 全部） */
  _applySettings(values, key) {
    if (!key || key === 'quality') this.core?.setQuality(values.quality)
    if (!key || key === 'master') this.sound.setVolume(values.master)
    if (!key || key === 'music') this.sound.setBusVolume('music', values.music)
    if (!key || key === 'sfx') this.sound.setBusVolume('sfx', values.sfx)
  }

  /**
   * 設定視窗下方顯示瀏覽器用哪張顯示卡畫圖
   * 沒用到顯示卡（硬體加速關掉、軟體繪圖）時提醒怎麼打開，沒存過畫質的話先用低畫質
   */
  _showGpuInfo() {
    const name = this.core.gpuName || '（瀏覽器不提供）'
    if (!this.core.isSoftwareGpu) {
      this.settings.setNote(`顯示卡：${name}`)
      return
    }
    this.settings.setNote(`顯示卡：${name}
瀏覽器沒有用到顯示卡，畫面會很頓：請到瀏覽器設定 → 系統，打開「使用圖形加速功能」後重新開啟瀏覽器`, true)
    this.settings.setDefault('quality', 'low')
  }

  /** 主選單「重新開始」：自由模式直接切回格鬥模式，電腦難度回到 Lv 1 重新開一局 */
  _restartFromMenu() {
    if (!this.p1 || !this.p2) return
    if (this.freeMode.isActive) this.toggleFreeMode(true)
    this._startRound({ level: 1 })
  }

  /** 單一玩家的 AI 操作開關（主鍵盤 1 / 2） */
  _toggleAI(slot) {
    this.params[`${slot}AI`] = !this.params[`${slot}AI`]
    this._resetAI(slot)
    this.hud.setAI(slot, this.params[`${slot}AI`]) // 血條旁的紅點閃爍 = AI 操作中
  }

  /** 遊戲速度加減（- / =），0 ~ 2 */
  _changeTimeScale(delta) {
    this.params.timeScale = Math.round(Math.min(2, Math.max(0, this.params.timeScale + delta)) * 100) / 100
    this.guiControllers?.timeScale.updateDisplay()
  }

  /** 操作說明裡的按鍵示意：按著的鍵亮起 */
  _updateKeycaps() {
    this.keycapEls.forEach(el => el.classList.toggle('is_down', this.keys.has(el.dataset.key)))
  }

  /** 血量 0、開始死亡動畫（Combat hooks.onDeath，倒地第 1 幀）：回合音樂的結尾（自由模式不算） */
  _onDeath() {
    if (this.freeMode.isActive) return
    this.sound.play('roundJingle', 0, null, this.roundSounds.end)
  }

  /**
   * 死亡動畫播完（Combat hooks.onKO）：P2 → You Win（之後飛回開場位置、電腦難度 +1、下一局）；P1 → 從頭開始 / 再接再勵的選單
   * 自由模式不算
   */
  _onKO(slot) {
    if (this.freeMode.isActive) return
    if (slot === 'p2') this.round.win()
    else this.round.lose()
  }

  /**
   * 開一局：中斷所有動作、雙方回到開場位置，血量與量條全部回到初始值（回滿血），套用電腦難度，再 Ready → Fight
   * @param {{ level?: number }} options level = 電腦難度（Lv；沒給 = 不變）
   */
  _startRound({ level } = {}) {
    if (!this.p1 || !this.p2) return
    this.walkBack = null
    if (level != null) this.round.setLevel(level)
    this._applyP2AILevel(this.round.levelKey)
    this.combat.resetGauges()
    this._resetStagePositions()
    this.round.startReady()
  }

  /**
   * You Win 結束：P2 起身，之後兩人跟切回格鬥模式（V）一樣，播跳躍的滯空姿勢沿小弧線飛回開場位置、轉向對方
   * 這段期間格鬥邏輯不推進，由 _updateWalkBack 直接播動作、移動位置
   */
  _startWalkBack() {
    // 不用 resetAll：它會讓 P2 先站起來（idle），再淡入躺著的姿勢起身，看起來會閃一下
    this.p1.resetToIdle()
    this.p1.faceTo(this.p2, true)
    this.p2.faceTo(this.p1, true)
    // P2：躺著，用平時被打飛後的起身動作站起來（沒有起身動作就直接飛回去）；P1 站著等
    const isP2Lying = this.p2.playPose('getUp', { isOnce: true })
    this.walkBack = { isUp: !isP2Lying, hop: null } // hop：飛回去中 { time, duration, items }（見 _makeHopItems）
  }

  /** 回到開場位置（每個畫面，真實時間）：P2 起身中只播動作；站起來後兩人一起沿弧線飛回去 → 電腦難度 +1、開下一局 */
  _updateWalkBack(delta) {
    const wb = this.walkBack
    const fighters = [this.p1, this.p2]
    if (!wb.isUp) {
      fighters.forEach(fighter => fighter.mixer.update(delta))
      wb.isUp = this.p2.isPoseDone
    } else {
      wb.hop ??= { time: 0, duration: this.freeMode.enterTime, items: this._makeHopItems() }
      wb.hop.time = Math.min(wb.hop.duration, wb.hop.time + delta)
      this._applyHop(wb.hop.items, wb.hop.time / wb.hop.duration, delta)
    }
    fighters.forEach(fighter => {
      // 渲染後的還原（restoreFrame）會回到記錄的那一幀：記錄成現在的位置與姿勢
      fighter.captureFrame()
      fighter.captureFrame()
    })
    this._followCamera(delta)
    if (!wb.hop || wb.hop.time < wb.hop.duration) return
    this.walkBack = null
    this.round.levelUp()
    this._startRound()
  }

  /**
   * 飛回開場位置的兩人（自由 → 格鬥模式的過渡、打贏後回到開場位置共用）：記下現在的位置與方向、開場位置（x = ±startGap / 2、面向對方）
   * @returns {{ fighter, from, to, fromRot, toRot }[]}
   */
  _makeHopItems() {
    const half = this.startGap / 2
    const toRot = { p1: Math.PI / 2, p2: -Math.PI / 2 } // 開場 P1 在左面向右、P2 在右面向左
    return [['p1', -half], ['p2', half]].map(([slot, x]) => {
      const fighter = this[slot]
      fighter.playLoop('jump') // 跳躍動畫的時間由 _applyHop 控制（timeScale 0）
      return { fighter, from: fighter.model.position.clone(), to: new THREE.Vector3(x, 0, 0), fromRot: fighter.model.rotation.y, toRot: toRot[slot] }
    })
  }

  /**
   * 飛回去的一個畫面：位置沿弧線（最高 fightReturn.arcHeight）、方向轉最短角度、跳躍動畫起跳 → 落地之間跟著進度播
   * @param {number} t 進度 0 ~ 1
   * @param {number} delta 這個畫面的秒數（上一個動作淡出到跳躍動作用）
   * @returns {number} 緩動後的進度（鏡頭內插用）
   */
  _applyHop(items, t, delta = 0) {
    const k = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2 // 先加速再減速
    items.forEach(({ fighter, from, to, fromRot, toRot }) => {
      const pos = fighter.model.position.lerpVectors(from, to, k)
      pos.y += Math.sin(Math.PI * k) * this.fightReturn.arcHeight
      const diff = Math.atan2(Math.sin(toRot - fromRot), Math.cos(toRot - fromRot))
      fighter.model.rotation.y = fromRot + diff * k
      const { animTakeoff, animLand, animFps } = fighter.jump
      const action = fighter.actions.jump
      if (action) action.time = (animTakeoff + (animLand - animTakeoff) * k) / animFps
      fighter.mixer.update(delta) // 跳躍動作 timeScale 0：時間停在上面設的位置，只有淡入淡出往前走
      fighter.model.updateMatrixWorld(true)
      fighter.updateBoxes() // 推擠框跟著（腳底橢圓、除錯顯示）
    })
    return k
  }

  /** P2 電腦難度（GUI「P2 電腦難度」）：Lv 跟著換（之後打贏再從這裡 +1） */
  _setP2AILevel(level) {
    const index = this.round.levels.indexOf(level)
    if (index >= 0) this.round.setLevel(index + 1)
    this._applyP2AILevel(level)
  }

  /** 套用 P2 的 AI 難度（P2 開 AI 時才有作用）與 GUI 顯示 */
  _applyP2AILevel(level) {
    this.params.p2AILevel = level
    this.ai.p2.setLevel(level)
    this.guiControllers?.p2AILevel?.updateDisplay()
  }

  /** 開新的一局：中斷所有動作，雙方回到開場位置、面向對方 */
  _resetStagePositions() {
    this.resetAll()
    this.p1.x = -this.startGap / 2
    this.p2.x = this.startGap / 2
    this.p1.faceTo(this.p2, true)
    this.p2.faceTo(this.p1, true)
    // 畫面補間的上一幀 / 這一幀都換成新位置，不會從倒地的位置滑過來
    ;[this.p1, this.p2].forEach(f => { f.captureFrame(); f.captureFrame() })
    this._updateKeycaps()
  }

  // public

  /** 換人物：保留原本的位置與面向 */
  async setCharacter(slot, name) {
    const config = this.characters.find(c => c.name === name)
    if (!config || this.isLoading) return

    this.isLoading = true
    this._showLoading(true, `正在生成人物：${name}`)

    const source = await this._loadSource(config)
    const prev = this[slot]
    const startX = (slot === 'p1' ? -1 : 1) * (this.startGap / 2)

    if (this.freeMode.isActive) this.toggleFreeMode(true) // 換人物：先離開自由模式（不播過渡）
    this.walkBack = null // 走回開場位置中換人物：舊的人物要刪掉了
    this._endHitCamera() // 換人物：命中鏡頭直接回到一般鏡頭
    this.orbiter.end()
    prev?.dispose()
    this.combat.reset()
    this.combat.resetGauges() // 換人物：血量與量條回到初始值
    this[slot] = new Fighter({
      scene: this.scene,
      source,
      name,
      x: prev ? prev.x : startX,
      faceRight: prev ? prev.faceRight : slot === 'p1',
      characterHeight: config.height || this.characterHeight,
      moveSet: config.moveSet, // 人物自己的招式表（moveSets.js extendMoveSet）；沒填用預設
      moveSpeed: this.params.moveSpeed,
      showDebug: this.params.showDebug,
      showSkeleton: this.params.showDebug, // 骨架跟著除錯顯示（O）
    })
    this.params[slot] = name
    if (slot === 'p1') {
      this.footMarker.setTarget(this.p1)
      this._updateKeycaps()
    }
    this.hud.setName(slot, name)
    if (this.p1 && this.p2) {
      this.p1.opponent = this.p2
      this.p2.opponent = this.p1
      this.combat.setFighters({ p1: this.p1, p2: this.p2 })
      this._startRound() // 換了人物（含一開始載入）：重新開一局，Ready → Fight（電腦難度不變）
    }

    this.isLoading = false
    if (!this.isWaitingStart) this._showLoading(false) // 一開始載入：載入畫面留到按任意鍵（_waitStart）
  }

  /** 切換 AI 操作：清掉 AI 的狀態與殘留的按鍵 */
  _resetAI(slot) {
    this.ai[slot].reset()
    this.combat.input[slot] = this.combat.newInputState()
  }

  /** 切換天空（skies 的名稱；見 engine/world/sky.js） */
  setSky(name) {
    if (!this.skies[name]) return
    this.params.sky = name
    this.sky.setSky(name)
    this.atmosphere?.apply() // 全景圖也跟著晝夜變暗
  }

  /**
   * AI 導航（GUI）：navSlot 的人走最短路徑到 navPoints 的 keys（依序）；isPatrol = 一直來回
   * 不在自由模式就先進去，那個人沒開 AI 就打開（導航只有 AI 操作時會走）；第一次用時生成導航網格（畫面會停一下）
   */
  async _startNav(keys, isPatrol = false) {
    if (!this.p1 || !this.p2 || this.returning) return
    const slot = this.params.navSlot
    this._stopNav()
    this.params.navPatrol = isPatrol
    if (!this.freeMode.isActive) this.toggleFreeMode()
    if (!this.params[`${slot}AI`]) this._toggleAI(slot)
    const isBuilt = await this._buildNav()
    if (!isBuilt || !this.freeMode.isActive) {
      this.params.navPatrol = false
      return
    }
    const targets = keys.map(key => new THREE.Vector3(this.navPoints[key].x, this.navPoints[key].y, this.navPoints[key].z))
    this.freeMode.navigateTo(slot, targets, { isPatrol })
  }

  /** 停止導航（兩個人都停）、取消巡邏 */
  _stopNav() {
    this.params.navPatrol = false
    this.freeMode?.stopNav('p1')
    this.freeMode?.stopNav('p2')
  }

  /** 換場景：停止導航、丟掉舊的導航網格，A、B 點換成場景設定的 patrol（沒填就保留） */
  _resetNav(patrol) {
    this._stopNav()
    this.navigation?.clear()
    if (!patrol) return
    ;['a', 'b'].forEach((key, i) => {
      const [x = 0, y = 0, z = 0] = patrol[i] ?? patrol[0]
      Object.assign(this.navPoints[key], { x, y, z })
    })
  }

  /** A / B 點設成選的人（navSlot）現在腳底的位置 */
  _setNavPointFromFighter(key) {
    const fighter = this[this.params.navSlot]
    if (!fighter) return
    const round = v => Math.round(v * 100) / 100
    const { x, y, z } = fighter.model.position
    Object.assign(this.navPoints[key], { x: round(x), y: round(y), z: round(z) })
  }

  /**
   * 生成目前場景的導航網格（場景模型 + 實心的物件，世界座標）；同一個場景、擺放已經生成過就直接用
   * 沒有場景模型：不用導航網格（直線走過去）
   */
  async _buildNav() {
    const model = this.envModel
    if (!model) {
      this.navigation.clear()
      return true
    }
    const { scene, envRotation, envOffsetX, envOffsetY, envOffsetZ, envScale } = this.params
    const key = [scene, envRotation, envOffsetX, envOffsetY, envOffsetZ, envScale].join('|') // 調整擺放後要重新生成
    const colliders = this.props.filter(prop => prop.kind === 'hide').map(prop => prop.group)
    return this.navigation.build(key, [model, ...colliders])
  }

  /** 顯示可走範圍與路徑（GUI）：還沒生成就先生成 */
  async _setNavDebugVisible(isVisible) {
    this.navigation.setDebugVisible(isVisible)
    if (isVisible) await this._buildNav()
  }

  /** 自由模式算出新的導航路徑（或導航結束 = null）：除錯顯示路徑；導航的人停了就取消巡邏勾選 */
  _onNavPath(slot, points) {
    if (slot !== this.params.navSlot) return
    this.navigation.showPath(points)
    if (!points) this.params.navPatrol = false
  }

  /** 目前的 3D 場景模型（Group；沒有 = null） */
  get envModel() {
    return this.environment?.model ?? null
  }

  /** 目前場景裡的物件（場景設定的 props，例如可以坐下的營火 SitSpot） */
  get props() {
    return this.environment?.props ?? []
  }

  /**
   * 切換 3D 場景（scenes 的名稱；載入見 engine/world/environment.js）
   * 擺放套用場景的 transform（GUI 可再調）、打鬥場地半寬換成場景的 halfWidth；模型換好後由 _onSceneModel 調整場地
   */
  setScene(name) {
    const entry = this.scenes[name]
    if (!entry) return
    this.params.scene = name
    const { x = 0, y = 0, z = 0, rotation = 0, scale = 1 } = entry.transform || {}
    Object.assign(this.params, { envOffsetX: x, envOffsetY: y, envOffsetZ: z, envRotation: rotation, envScale: scale })
    this.stageMaxHalfWidth = entry.halfWidth ?? this.defaultHalfWidth
    this._resetNav(entry.patrol)
    this._applySceneView(entry.view)
    this._applySceneCameraCollision(entry.cameraCollision)
    this.activeProp = null
    const loading = this.environment.setScene(name) // 場景模型換好（沒有模型 / 失敗 / 中途又換 = null）
    // 自由模式中換場景（GUI、營火傳送）：P2 到格鬥位置等著
    loading.then(() => {
      if (this.params.scene === name && this.freeMode?.isActive) this._placeP2AtFightSpot(entry)
    })
    return loading
  }

  /**
   * P2 站到格鬥位置等著：場景設定的第一個 fightSpots（沒設定 = 場地中心，世界原點）的 P2 開場位置（x = startGap / 2），面向場地中心
   * 剛換好場景時是預設擺放，fightSpots 的座標就是世界座標；格鬥方向照 _moveToFightSpot（場景多轉 r 度後，格鬥線是世界 x 軸）
   */
  _placeP2AtFightSpot(entry) {
    const { x = 0, y = 0, z = 0, r = 0 } = entry.fightSpots?.[0] ?? {}
    const angle = THREE.MathUtils.degToRad(-r)
    const up = new THREE.Vector3(0, 1, 0)
    const side = new THREE.Vector3(1, 0, 0).applyAxisAngle(up, angle) // 格鬥線的 +x（P2 那一邊）
    const pos = new THREE.Vector3(x, y, z).addScaledVector(side, this.startGap / 2)
    this.freeMode.teleport('p2', pos, side.negate())
  }

  /** 場景要求的鏡頭避開物體：進入時強制打開並記下原本的設定，切到不要求的場景時還原 */
  _applySceneCameraCollision(isForced) {
    if (isForced) {
      this.cameraCollisionBeforeScene ??= this.params.cameraCollision
      this._setCameraCollision(true)
    } else if (this.cameraCollisionBeforeScene != null) {
      this._setCameraCollision(this.cameraCollisionBeforeScene)
      this.cameraCollisionBeforeScene = null
    }
  }

  /** 場景看多遠：鏡頭最遠畫到哪、地平線霧的範圍（GUI 的霧也換成這個場景的值）；沒填的用預設 */
  _applySceneView(view = {}) {
    this.defaultView ??= { far: this.camera.far, fogNear: this.params.fogNear, fogFar: this.params.fogFar }
    const { far, fogNear, fogFar } = { ...this.defaultView, ...view }
    this.camera.far = far
    this.camera.updateProjectionMatrix()
    Object.assign(this.params, { fogNear, fogFar })
    this.guiControllers?.fogNear.max(Math.max(60, fogNear * 2)).updateDisplay()
    this.guiControllers?.fogFar.max(Math.max(100, fogFar * 2)).updateDisplay()
    this._applySuperFog(this.superFogAmount ?? 0)
  }

  /**
   * 場景模型換好了：場地寬度（場景的牆）、自由模式的擋牆；地面自己會接影子，影子地板先藏起來（疊在一起會有兩層影子）
   * 沒有場景模型：影子地板照 GUI 設定
   */
  _onSceneModel(model, entry) {
    this._setPlace(entry?.place ?? '室外')
    if (this.stage) {
      this._applyStageWidth()
      this.stage.setGroundVisible(!model && this.params.showGround)
    }
    if (this.freeMode?.isActive) this.freeMode.setEnv(model)
  }

  /** 室內 / 室外（場景設定的 place，GUI 也可以改）：室外影子跟著太陽，室內固定從上方照 */
  _setPlace(place) {
    this.params.place = place
    this.atmosphere.setIndoor(place === '室內')
  }

  /** 影子範圍的中心：自由模式跟著鏡頭跟隨的人，格鬥模式在場地中心 */
  _getShadowFocus() {
    const fm = this.freeMode
    const f = fm?.isActive ? this[fm.followSlot] : null
    const focus = (this.shadowFocus ??= new THREE.Vector3())
    return f ? focus.set(f.model.position.x, f.groundY, f.model.position.z) : focus.set(0, 0, 0)
  }

  /**
   * 物件每個畫面更新：營火的動畫一直播；自由模式中 P1 靠近（或坐著）時發亮、顯示 F 提示
   * @param {number} delta 遊戲時間（秒）
   */
  _updateProps(delta) {
    const fm = this.freeMode
    const isBusy = fm.isActive && (fm.isSitting('p1') || fm.isHiding('p1'))
    if (!isBusy) this.activeProp = null // 被打中等原因中斷了
    // 靠近的物件只亮最近的那一個（營火和櫃子靠在一起時不會兩個都亮）
    const near = isBusy ? null : this._getNearProp()
    // 第一人稱（P1 視角）：提示固定在準心下方
    const screen = fm.isActive && fm.isFirstPerson && fm.followSlot === 'p1' ? this.firstPersonPrompt : null
    // 營火傳送換地圖中：不能起身，提示變灰、改成「移動中…」
    const isWarpLocked = !!this.warp && this.warp.phase !== 'in'
    // 遠處提示（營火上方的光點）：自由模式中，依鏡頭跟著的人離物件多遠淡入淡出；正在用的物件不顯示
    const follower = fm.isActive && !this.returning ? this[fm.followSlot] : null
    const getFocus = (prop, isUsing, isActive) => {
      const isDisabled = isUsing && isWarpLocked
      const label = isDisabled ? prop.labels.warping ?? '' : prop.getLabel(isUsing)
      const beaconPoint = follower && !isUsing ? follower.model.position : null
      return { isActive, label, camera: this.camera, screen, isDisabled, beaconPoint }
    }
    this.props.forEach(prop => {
      const isUsing = prop === this.activeProp
      const isActive = fm.isActive && !this.returning && !this.params.p1AI && (isUsing || prop === near)
      prop.setFogged(!(isUsing && prop.kind === 'sit')) // 只有正坐著的營火不被黑暗霧蓋住
      prop.update(delta, getFocus(prop, isUsing, isActive))
    })
    // 營火傳送時留著頂替的舊營火：火照樣動、照樣亮（新營火載好就刪掉）
    const keep = this.warpKeep
    if (keep) keep.update(delta, getFocus(keep, true, true))
  }

  /** P1 互動距離內、最近的物件 */
  _getNearProp() {
    const pos = this.p1?.model.position
    if (!pos) return null
    return this.props
      .filter(prop => prop.isNear(this.p1))
      .sort((a, b) => a.worldPosition.distanceTo(pos) - b.worldPosition.distanceTo(pos))[0] ?? null
  }

  /** F：自由模式中，靠近營火坐下 / 起身，靠近櫃子躲進去 / 出來 */
  _interact() {
    const fm = this.freeMode
    if (!fm.isActive || this.params.p1AI) return
    if (fm.isSitting('p1')) {
      if (this.warp && this.warp.phase !== 'in') return // 營火傳送：新場景載入完成前不能起身
      fm.standUp('p1')
      return
    }
    if (fm.isHiding('p1')) {
      fm.leaveHide('p1')
      return
    }
    const prop = this._getNearProp()
    if (!prop) return
    const isStarted = prop.kind === 'hide' ? fm.hideIn('p1', prop) : fm.sitDown('p1', prop.worldPosition)
    if (!isStarted) return
    this.activeProp = prop
    if (prop.kind === 'sit' && prop.warpTo) this._startWarp(prop)
  }

  /**
   * 營火傳送（營火設定 warpTo）：
   * 1. out：黑暗霧近 0、遠 sceneWarp.far → 0（fadeOut 秒），四周慢慢變全黑；中途沒坐著了（被打中、離開自由模式）就不傳送，直接亮回來
   * 2. load：換場景，載入完成後把 P1 放到新場景營火前（跟原本營火的相對位置一樣，朝向不變；P2 到格鬥位置等著），坐著的營火換成新的那個
   * 3. in：黑暗霧遠 0 → far（fadeIn 秒）亮回來，結束後還原 GUI 的黑暗霧設定；從這裡開始可以按 F 起身
   */
  _startWarp(prop) {
    if (this.warp || !this.scenes[prop.warpTo]) return
    const { darkFog, darkFogNear, darkFogFar, darkFogSky } = this.params
    this.warp = { phase: 'out', dark: 0, hold: 0, isArrived: false, to: prop.warpTo, fromScene: this.params.scene, from: prop.worldPosition.clone(), saved: { darkFog, darkFogNear, darkFogFar, darkFogSky } }
    this.environment.preload(prop.warpTo) // 變暗的時候先載入，全黑時換場景比較快
    this._setWarpDark(0)
  }

  /** 每個畫面（真實時間）：黑暗程度往目標走，到了換下一段 */
  _updateWarp(realDelta) {
    const w = this.warp
    if (!w) return
    const { fadeOut, hold, fadeIn } = this.sceneWarp
    if (w.phase === 'out') {
      if (!this.freeMode.isActive || !this.freeMode.isSitting('p1')) {
        w.phase = 'in'
      } else {
        w.dark = Math.min(1, w.dark + realDelta / fadeOut)
        if (w.dark >= 1) {
          w.phase = 'load'
          this._warpScene(w)
        }
      }
    } else if (w.phase === 'load') {
      // 全黑至少 hold 秒，而且新場景到了才亮回來
      w.hold += realDelta
      if (w.isArrived && w.hold >= hold) w.phase = 'in'
    } else if (w.phase === 'in') {
      w.dark = Math.max(0, w.dark - realDelta / fadeIn)
      if (w.dark <= 0) {
        Object.assign(this.params, w.saved) // 還原 GUI 的黑暗霧設定
        this._applyDarkFog()
        this.warp = null
        return
      }
    }
    this._setWarpDark(w.dark)
  }

  /** 傳送的黑暗程度：0 = 黑暗霧最遠 sceneWarp.far 公尺、1 = 全黑（天空也一起變暗） */
  _setWarpDark(dark) {
    Object.assign(this.params, { darkFog: true, darkFogNear: 0, darkFogFar: this.sceneWarp.far * (1 - dark), darkFogSky: 1 })
    this._applyDarkFog()
  }

  /** 換場景（全黑時）：載入完成後 P1 放到新場景營火前的相對位置（P2 到格鬥位置等著，見 setScene），再亮回來 */
  async _warpScene(w) {
    const fighters = ['p1'].filter(slot => this[slot])
    const offsets = Object.fromEntries(fighters.map(slot => [slot, this[slot].model.position.clone().sub(w.from).setY(0)]))
    // 坐著的營火先留著（換場景不刪）：新營火載好之前由它頂替，畫面上的營火不會不見一下
    const keep = this.activeProp?.kind === 'sit' ? this.activeProp : null
    if (keep) {
      this.environment.detachProp(keep)
      this.warpKeep = keep
    }
    await this.setScene(w.to)
    if (this.warp !== w) {
      this._dropWarpKeep()
      return
    }
    // 到達的營火：指回原本場景的那個（互相連接），沒有就用第一個
    const fires = this.props.filter(prop => prop.kind === 'sit')
    const fire = fires.find(prop => prop.warpTo === w.fromScene) ?? fires[0]
    if (fire && this.freeMode.isActive) {
      const base = fire.worldPosition
      fighters.forEach(slot => this.freeMode.teleport(slot, base.clone().add(offsets[slot]).setY(base.y)))
      this.activeProp = fire // 坐在新的營火前：發亮、不被黑暗霧蓋住、F 起身
      if (keep) {
        // 舊營火移到新營火的位置頂替；新營火先藏著，載好了（發亮程度接著舊的）才換過去、刪掉舊的
        keep.group.position.copy(fire.group.position)
        fire.group.visible = false
        fire.glowLevel = keep.glowLevel
        fire.loading.then(() => {
          if (this.warpKeep !== keep) return
          fire.group.visible = true
          this._dropWarpKeep()
        })
      }
    } else {
      this._dropWarpKeep()
    }
    w.isArrived = true
  }

  /** 傳送時留著的舊營火：刪掉 */
  _dropWarpKeep() {
    this.warpKeep?.dispose()
    this.warpKeep = null
  }

  /** 實心的物件（櫃子）交給自由模式的地形當碰撞物件 */
  _syncPropColliders() {
    this.freeMode?.terrain.setColliders(this.props.filter(prop => prop.kind === 'hide').map(prop => prop.group))
  }

  /** 黑暗霧的設定（GUI）：開關、距離、顏色、天空變暗 */
  _applyDarkFog() {
    const { darkFog, darkFogNear, darkFogFar, darkFogSky, darkFogColor } = this.params
    this.sky.setDarkFog({ enabled: darkFog, near: darkFogNear, far: Math.max(darkFogNear + 0.1, darkFogFar), skyDarken: darkFogSky, color: darkFogColor })
  }

  /**
   * 場地變暗開始（絕招發動的第 1 幀）：黑暗霧以 fighter 為中心，from → to 公尺，frames 幀後關掉（回到 GUI 的黑暗霧設定）
   * 遊戲幀計時：跟著遊戲速度、暫停；絕招演出凍結時照樣走
   * @param {{ from: number, to: number, frames: number }} cfg 例如 darkPulse.super
   */
  _startDarkPulse(fighter, { from, to, frames }) {
    this.pulse = { fighter, time: 0, from, to, frames }
    this._applyDarkPulse()
  }

  /** 每個畫面推進場地變暗；時間到就關掉 */
  _updateDarkPulse(gameDelta) {
    const p = this.pulse
    if (!p) return
    p.time += gameDelta * FPS
    if (p.time >= p.frames) {
      this._endDarkPulse()
      return
    }
    this._applyDarkPulse()
  }

  /** 第 1 幀全暗距離 from、最後一幀拉到 to（先慢後快，一開始暗得比較久）；天空的暗度跟著淡掉，關掉時不會突然變亮 */
  _applyDarkPulse() {
    const { fighter, time, from, to, frames } = this.pulse
    const { near, color, skyDarken } = this.darkPulse
    const k = Math.min(1, time / Math.max(1, frames - 1)) ** 2
    this.sky.setDarkFog({ enabled: true, near, far: Math.max(near + 0.1, THREE.MathUtils.lerp(from, to, k)), skyDarken: skyDarken * (1 - k), color })
    this.sky.setFogCenter(fighter.model.position.clone().setY(fighter.model.position.y + 1))
  }

  _endDarkPulse() {
    if (!this.pulse) return
    this.pulse = null
    this._applyDarkFog()
  }

  /** 黑暗霧的中心：人物胸口（自由模式 = 鏡頭跟隨的人，格鬥模式 = P1）；場地變暗中 = 放招的人 */
  _updateDarkFogCenter() {
    if (this.pulse) {
      const pos = this.pulse.fighter.model.position
      this.sky.setFogCenter(pos.clone().setY(pos.y + 1))
      return
    }
    if (!this.params.darkFog) return
    // 中心在人物身上（自由模式 = 鏡頭跟隨的人，格鬥模式 = P1）；還沒有人物時用鏡頭
    const fighter = this.freeMode.isActive ? this[this.freeMode.followSlot] : this.p1
    if (fighter) this.sky.setFogCenter(fighter.model.position.clone().setY(fighter.model.position.y + 1))
    else this.sky.setFogCenter(this.camera.position)
  }

  /**
   * 人物的霧：主要視角的人物（自由模式 = 鏡頭跟隨的人，格鬥模式 = P1）一直看得見，其他人物跟場景一樣被霧蓋住（黑暗霧時遠了就看不到）
   * 只在主要視角換人、或換了人物時才真的切換（Fighter.setFogged 會略過沒變的）
   */
  _updateFighterFog() {
    const main = this.freeMode.isActive ? this[this.freeMode.followSlot] : this.p1
    // 場地變暗中：兩個人都不被霧蓋住（只有場地變暗）
    ;[this.p1, this.p2].filter(Boolean).forEach(f => f.setFogged(!this.pulse && f !== main, material => this.sky.patchMaterial(material)))
  }

  /**
   * \ 鍵：GUI 所有設定回到一開始的值；只重置跟預設值不同的設定（onChange 照常觸發，例如場景、天氣跟著換回來）
   * 沒變的不動：lil-gui 的 reset 就算值一樣也會觸發 onChange（例如角色會整個重新建立）
   * 按鈕類（例如「打一次閃電」）不會被觸發
   */
  _resetGui() {
    this.gui?.controllersRecursive().forEach(c => {
      const value = c.getValue()
      if (typeof value === 'function' || value === c.initialValue) return
      c.reset()
    })
  }

  /** 天空水平轉動 */
  _applySkyRotation() {
    this.sky.setRotation(this.params.skyRotation)
  }

  /** 3D 場景模型的水平轉動（繞場地中心）、位移與大小（GUI） */
  _applyEnvTransform() {
    const { envRotation, envOffsetX, envOffsetY, envOffsetZ, envScale } = this.params
    this.environment.setTransform({ rotation: envRotation, x: envOffsetX, y: envOffsetY, z: envOffsetZ, scale: envScale })
  }

  /**
   * GUI 轉動場景：繞場地中心（世界原點，格鬥模式人物站的地方）轉，人物在模型裡站的位置不變、只換方向
   * 模型本身繞自己的原點轉，所以位移（X / Z）也要跟著轉同樣的角度；鏡頭一直在打鬥線正前方，看到的就是轉過的場景正面
   */
  _rotateEnvAroundStage() {
    const delta = THREE.MathUtils.degToRad(this.params.envRotation - this.environment.transform.rotation)
    const { envOffsetX: x, envOffsetZ: z } = this.params
    const cos = Math.cos(delta)
    const sin = Math.sin(delta)
    // 跟 three.js 繞 y 軸轉的方向一致：x' = x·cos + z·sin、z' = -x·sin + z·cos
    // 不四捨五入：拖滑桿每一度都會轉一次，捨入誤差會累積，場地中心慢慢偏掉
    this.params.envOffsetX = x * cos + z * sin
    this.params.envOffsetZ = -x * sin + z * cos
    this._applyEnvTransform()
  }

  /**
   * 打鬥場地寬度（邊界 x = ±stageHalfWidth）：邊界牆、刻度尺、影子範圍一起更新；人物超出的話下一幀被推回邊界內
   * 寬度 = GUI 設定的半寬，開啟「場景牆壁當邊界」時取它和場景牆壁距離較小的那個
   */
  _applyStageWidth() {
    this.stageHalfWidth = Math.min(this.stageMaxHalfWidth, this._getSceneWallDistance())
    this.stage.setHalfWidth(this.stageHalfWidth)
    if (this.freeMode) this.freeMode.bounds = this.stageHalfWidth // 沒有場景時，自由模式限制在這個方框內
    const cam = this.core.lights.dirLight.shadow.camera
    cam.left = -this.stageHalfWidth - 2
    cam.right = this.stageHalfWidth + 2
    cam.updateProjectionMatrix()
  }

  /**
   * 場景牆壁距離：從場地中心 (0, h, 0) 往左右發射線，最近碰到的場景物體距離
   * 左右取較近的一邊（邊界是左右對稱的）；沒有場景、沒開、或都沒碰到時回傳 Infinity
   * 射線只在換場景 / 調整場景擺放時算一次，不影響每幀效能
   */
  _getSceneWallDistance() {
    if (!this.params.sceneWalls) return Infinity
    return this.environment.getWallDistance({ heights: this.sceneWallHeights, maxDistance: this.stageMaxHalfWidth })
  }

  /**
   * 場地霧：amount 0 = 平常的地平線霧（關掉時推到很遠）、1 = 絕招演出的霧（superCamera 的 fogColor、fogNear ~ fogFar）
   * 中間的顏色與距離線性漸變
   */
  _applySuperFog(amount) {
    if (!this.superCamera.useFog) amount = 0
    this.superFogAmount = amount
    if (!this.sky) return
    const { horizonFog, fogNear, fogFar } = this.params
    const sc = this.superCamera
    this.sky.setHorizonFog({ enabled: horizonFog, near: fogNear, far: fogFar })
    this.sky.setFogBlend(amount, { color: sc.fogColor, near: sc.fogNear, far: sc.fogFar })
  }

  /**
   * 場地亮度 = 絕招演出的變暗；環境光、主光、天空一起調整
   * 絕招聚光燈不受影響，演出時只有放絕招的人被照亮
   */
  _applyStageLight() {
    this.core?.setDim(1 + (this.superCamera.dimLevel - 1) * this.superDim)
  }

  // internal

  _setupScene() {
    // 遊戲核心（engine/core/gameCore.js）：渲染器、場景、鏡頭、天空、場景模型、時間天氣、燈光、鏡頭工具、遊戲迴圈
    // 換關卡時這一層一直存在；這裡只接上格鬥遊戲的 hooks
    const { skyRotation, cloudCover, horizonFog, fogNear, fogFar } = this.params
    this.core = new GameCore({
      el: this.stageEl,
      skies: this.skies,
      skyOptions: { rotation: skyRotation, cloudCover, horizonFog: { enabled: horizonFog, near: fogNear, far: fogFar } },
      atmosphere: { isRunning: true, speed: 5, nightBright: 1, weather: '晴天' }, // 時間預設會流動，每秒過 5 分鐘；晚上人物跟場景一樣亮；預設晴天
      scenes: this.scenes,
      // 格鬥鏡頭一開始的位置：比 GameCore 預設 [0, 1.4, 4.5] 近約滾輪 2 格（距離 × 0.95²）；鏡頭與注視點一起往上 fightCameraY - 1（人物在畫面裡往下，腳下留空少一點）
      view: { position: [0, 0.36 + this.fightCameraY, 4.06], target: [0, this.fightCameraY, 0] },
      lights: { shadowHalfWidth: this.stageHalfWidth + 2 }, // 陰影範圍涵蓋整個場地寬度
      quality: this.settings.values.quality, // 畫質（設定選單）
      cameraShake: { duration: this.cameraShake.frames / FPS, frequency: this.cameraShake.frequency },
      hooks: {
        onUpdate: realDelta => this._update(realDelta),
        onBeforeRender: realDelta => this._beforeRender(realDelta),
        onAfterRender: () => this._afterRender(),
        getGameDelta: realDelta => this._getGameDelta(realDelta),
        isCameraLocked: () => this._isCameraLocked(),
        isFisheye: () => this.freeMode?.isActive && this.freeMode.isFirstPerson, // 第一人稱的輕微魚眼
        skipCameraCollision: () => !!this.freeMode?.isFirstPerson, // 第一人稱鏡頭在眼睛，不用避開
        getShadowFocus: () => this._getShadowFocus(),
        onSceneModel: (model, entry) => this._onSceneModel(model, entry),
        onPropsChange: () => this._syncPropColliders(),
        onLoadStart: (name, model) => {
          this.sceneLoads = (this.sceneLoads ?? 0) + 1
          if (!this.isLoading && !this.warp) this._showLoading(true, this._getSceneTask(model)) // 營火傳送中畫面是全黑的，不顯示載入畫面
        },
        onProgress: (e, name, model) => this._onProgress(model, e, this._getSceneTask(model)),
        onLoadEnd: () => {
          this.sceneLoads = Math.max(0, (this.sceneLoads ?? 0) - 1)
          if (this.isWaitingStart) this._waitStart() // 一開始載入：人物載完、場景最後才好 → 換成按任意鍵開始
          else if (!this.isLoading && !this.warp) this._showLoading(false)
        },
      },
    })
    // 原本的名稱照用（main.js 其他地方不用改）
    const core = this.core
    Object.assign(this, {
      renderer: core.renderer,
      scene: core.scene,
      camera: core.camera,
      controls: core.controls,
      fisheye: core.fisheye,
      sky: core.sky,
      environment: core.environment,
      atmosphere: core.atmosphere,
      cameraShaker: core.cameraShaker,
      cameraCollision: core.cameraCollision,
      cameraDrag: core.cameraDrag,
    })
    this.cameraCollision.setEnabled(this.params.cameraCollision)
    this._showGpuInfo()
    this.setSky(this.params.sky)
    this.setScene(this.params.scene)
    this.defaultCamera = { pos: this.camera.position.clone(), target: this.controls.target.clone() } // 格鬥模式的預設鏡頭（離開自由模式時回到這裡）

    // 環繞鏡頭（H）、自由模式的滑鼠視角：注視點、按鍵都跟格鬥玩法有關，留在這裡
    const canvas = this.renderer.domElement
    this.orbiter = new OrbitCamera({
      camera: this.camera,
      controls: this.controls,
      ...this.orbitCamera,
      // 注視點：格鬥模式跟著兩人中點，自由模式跟著鏡頭跟隨的人
      getCenter: target => {
        const fm = this.freeMode
        if (fm?.isActive) {
          const f = this[fm.followSlot]
          return f ? f.model.position.clone().setY(fm.cameraGroundY + fm.followHeight) : target
        }
        if (this.p1 && this.p2) target.x = (this.p1.x + this.p2.x) / 2
        return target
      },
      onEnd: () => { this.controls.enabled = !this._isCinematicCamera() },
    })
    // 自由模式：滑鼠中鍵 = 鎖定對手（再按一次解除）；鎖定對手中按任何滑鼠鍵 = 回到一般鏡頭
    this.pointerLook = new PointerLook({
      canvas,
      controls: this.controls,
      onLook: (dx, dy) => this.freeMode.addLook(dx, dy),
      onButton: button => this._onMouseButton(button),
      isBlocked: () => !!this.returning || this.isMenuOpen,
      onLost: () => this._setMenuOpen(true), // 鎖定中按 Esc（Chrome 收不到 keydown）、切換視窗：打開主選單
    })
    this._applyStageLight()
    this._applySuperFog(0)

    // 絕招打光：從鏡頭位置往人物照的暖色聚光燈（正面打光，臉上不會有頭頂光的濃陰影），平常強度 0
    // aim 是照射點（相對人物腳底，胸口附近）；distance 0 = 照射距離不限，鏡頭拉回時人物仍照得到
    // 不投影：燈在鏡頭位置時影子都在人物背後看不到，開著反而會在人物身上出現網格狀的 shadow acne
    const spot = new THREE.SpotLight(0xffc040, 0, 0, Math.PI / 7, 0.5, 1.5)
    this.superSpot = { light: spot, aim: new THREE.Vector3(0, 1.3, 0), peak: 60 }
    this.scene.add(spot, spot.target)

    this.stage = new Stage({ scene: this.scene, halfWidth: this.stageHalfWidth, showRuler: this.params.showDebug, showWalls: this.params.showDebug, showGround: this.params.showGround })
    this.hitEffect = new HitEffect({ scene: this.scene })
    // P1 腳底的淡藍色橢圓（範圍同推擠框）
    this.footMarker = new FootMarker({ scene: this.scene })
    // 戰鬥流程兩種模式共用，只換空間規則：格鬥模式 LineSpace、自由模式 FreeMode 的 PlaneSpace
    // pushGap：格鬥模式兩人在地上時中心最近幾公尺（推擠、吸附、穿越後停下）；自由模式的在 FreeMode 的 pushGap
    this.lineSpace = new LineSpace({ getHalfWidth: () => this.stageHalfWidth, maxDistance: this.maxDistance, overheadHeight: this.characterHeight * 0.8, pushGap: 0.6 })
    this.combat = new Combat({
      space: this.lineSpace,
      sound: this.sound,
      hitEffect: this.hitEffect,
      frameMeter: this.frameMeter,
      hitstopFrames: this.hitstopFrames,
      bufferFrames: this.bufferFrames,
      dashBufferFrames: this.dashBufferFrames,
      rushInputFrames: this.rushInputFrames,
      knockdownSoundFrame: this.knockdownSoundFrame,
      hooks: {
        onHit: (attacker, target, info) => this._onHit(attacker, target, info),
        onCombo: (slot, count) => this.hud?.setCombo(slot, count),
        onDeath: () => this._onDeath(),
        onKO: slot => this._onKO(slot),
        onGrab: attacker => this._onGrab(attacker),
        onSuperStart: (fighter, key) => this._onSuperStart(fighter, key),
        isWaiting: fighter => this._isWaitingSuperStart(fighter),
      },
    })
    this.freeMode = new FreeMode({
      camera: this.camera,
      controls: this.controls,
      combat: this.combat,
      // 離對手近時用格鬥模式的 AI（對手已換算到自己的方向上，沒有邊界牆）
      aiThink: (slot, self, opponent) => this.ai[slot].think(self, opponent, Infinity),
      isStandGuard: slot => slot === 'p2' && this.params.p2Guard,
      isCameraHeld: () => this.orbiter.isActive, // 環繞鏡頭（H）中：自由模式不動鏡頭
      // AI 導航的最短路徑：有導航網格（場景模型）就查，沒有場景直線走過去
      findPath: (from, to) => (this.navigation.isReady ? this.navigation.findPath(from, to) : { points: [from.clone(), to.clone()], isComplete: true }),
      onNavPath: (slot, points) => this._onNavPath(slot, points),
    })
    this.navigation = new Navigation({ scene: this.scene })
    this._syncPropColliders() // 場景的物件比自由模式先建好：補交碰撞物件
    this.hud = new Hud({ camera: this.camera, canvas: this.renderer.domElement, showCoords: this.params.showDebug })
    this._applyP2AILevel(this.round.levelKey) // Lv1：只走位、跳
  }

  /** 連按兩下同一個方向鍵（間隔 dashTapWindow 內）= 衝刺；中間按到下（或按著下）不算 */
  _detectDash(player, code) {
    const { left, right, down } = player === 'p1' ? this.p1Keys : this.p2Keys
    if (code === down || this.keys.has(down)) {
      this.lastTap[player] = { code: '', time: 0 }
      return
    }
    if (code !== left && code !== right) return

    const now = performance.now()
    const last = this.lastTap[player]
    if (last.code === code && now - last.time < this.dashTapWindow) {
      this.pendingDash[player] = code === right ? 1 : -1
      this.lastTap[player] = { code: '', time: 0 } // 第三下不再觸發，要重新連按兩下
      return
    }
    this.lastTap[player] = { code, time: now }
  }

  /** 載入人物與所有共用動作並綁定；回傳的 scene 會由 Fighter clone，不直接放進場景 */
  _loadSource(config) {
    if (!this.sourceCache[config.url]) this.sourceCache[config.url] = this._buildSource(config)
    return this.sourceCache[config.url]
  }

  async _buildSource(config) {
    const keys = Object.keys(this.anims)
    const [character, ...anims] = await Promise.all([
      this.mixamo.loadCharacter(config.url, e => this._onProgress(config.url, e, `正在生成人物：${config.name}`)),
      ...keys.map(key => this.mixamo.loadAnimation(this.anims[key], e => this._onProgress(this.anims[key], e, `正在生成人物動作：${key}`))),
    ])

    if (config.brightness) brightenScene(character.scene, config.brightness)
    if (config.smile) addSmileMorph(character.scene, config.smile)

    const clips = {}
    // 有 alignHipsAnims 的動作最後才處理：要先知道對齊目標（例如 fly）固定後的臀部位置
    const order = [...keys.keys()].sort((a, b) => Number(keys[a] in this.alignHipsAnims) - Number(keys[b] in this.alignHipsAnims))
    order.forEach(i => {
      const key = keys[i]
      let clip = this.mixamo.bindAnimation(character, anims[i], key)
      const trim = this.trimAnims[key]
      if (trim) clip = trimClip(clip, trim.start ?? 0, trim.end ?? 0, FPS)
      const speed = this.speedAnims[key]
      if (speed) clip = speedUpClip(clip, speed.to, speed.rate, FPS)
      if (trim?.padStart || trim?.padEnd) clip = padClip(clip, trim.padStart, trim.padEnd, FPS)
      clips[key] = makeInPlace(clip, {
        isRootMotion: this.rootMotionAnims.includes(key),
        isFlattenRise: this.flattenRiseAnims.includes(key),
        isAxisX: this.rootMotionAxisX.includes(key),
        isCenterHips: this.centerHipsAnims.includes(key),
        pinTo: getHipsPin(clips[this.alignHipsAnims[key]]),
      })
      const turn = this.turnAnims[key]
      if (turn) clips[key] = turnClip(clips[key], turn, FPS)
    })
    return { scene: character.scene, clips }
  }

  _setupGui() {
    // 最多兩層：控制台 → 群組 → 子群組
    const gui = new GUI({ title: 'Fighter 控制台' })
    this.gui = gui // \ 鍵重置所有設定（_resetGui）
    const names = this.characters.map(c => c.name)
    this.guiControllers = {} // 快捷鍵改了數值時要更新顯示的控制項

    gui.add({ reset: () => this._resetGui() }, 'reset').name('全部回到預設（\\）')

    // 角色：選角、P2 設定、戰鬥數值（初始值、回復、傷害、補正各一個子群組）
    // 預設只展開「場景」群組，其餘收起
    const fighterFolder = gui.addFolder('角色').close()
    fighterFolder.add(this.params, 'p1', names).name('P1 角色').listen().onChange(v => this.setCharacter('p1', v))
    fighterFolder.add(this.params, 'p2', names).name('P2 角色').listen().onChange(v => this.setCharacter('p2', v))
    fighterFolder.add(this.params, 'p2Guard').name('P2 木樁防禦')
    // P2 電腦難度：Lv1 ~ Lv5（打贏一局 +1；這裡改了 Lv 也跟著換）
    const levelOptions = Object.fromEntries(Object.entries(AI_LEVELS).map(([key, { name }]) => [name, key]))
    this.guiControllers.p2AILevel = fighterFolder.add(this.params, 'p2AILevel', levelOptions).name('P2 電腦難度').onChange(v => this._setP2AILevel(v))
    this._setupGaugeGui(fighterFolder)

    const skyFolder = gui.addFolder('背景（天空盒）').close()
    skyFolder.add(this.params, 'sky', Object.keys(this.skies)).name('天空').listen().onChange(v => this.setSky(v))
    skyFolder.add(this.params, 'skyRotation', 0, 360, 1).name('轉動（度）').onChange(() => this._applySkyRotation())
    skyFolder.add(this.params, 'cloudCover', 0, 1, 0.05).name('雲量（動態天空）').onChange(v => {
      this.atmosphere.cloudCover = v // 晴天的雲量（陰天、雨天會蓋滿）
      this.atmosphere.apply()
    })
    skyFolder.add(this.params, 'horizonFog').name('地平線霧').onChange(() => this._applySuperFog(this.superFogAmount))
    this.guiControllers.fogNear = skyFolder.add(this.params, 'fogNear', 0, 60, 1).name('霧開始（m）').onChange(() => this._applySuperFog(this.superFogAmount))
    this.guiControllers.fogFar = skyFolder.add(this.params, 'fogFar', 10, 100, 1).name('霧最濃（m）').onChange(() => this._applySuperFog(this.superFogAmount))
    // 時間與天氣：時間 0 ~ 24 點（可以讓它自己流動）、天氣切換時平滑過渡
    const atmo = this.atmosphere
    const timeFolder = gui.addFolder('天氣與時間').close()
    timeFolder.add(atmo, 'time', 0, 24, 0.1).name('時間（點）').listen().onChange(v => atmo.setTime(v))
    timeFolder.add(atmo, 'isRunning').name('時間流動')
    timeFolder.add(atmo, 'speed', 0, 240, 1).name('流速（分鐘 / 秒）')
    timeFolder.add(atmo, 'weather', Object.keys(WEATHERS)).name('天氣').onChange(v => atmo.setWeather(v))
    timeFolder.add(atmo, 'transition', 0, 10, 0.5).name('天氣過渡（秒）')
    timeFolder.add(atmo, 'nightBright', 0, 1, 0.05).name('夜晚人物亮度').onChange(() => atmo.apply())
    timeFolder.add(atmo, 'sceneNight', 0, 1, 0.05).name('夜晚場景亮度（室外）').onChange(() => atmo.apply())
    timeFolder.add(atmo.lightning, 'enabled').name('閃電（雨天）')
    timeFolder.add(atmo, 'triggerLightning').name('打一次閃電')
    // 黑暗霧：離中心點越遠越暗，最後看不到
    const darkFolder = gui.addFolder('黑暗霧').close()
    const applyDark = () => this._applyDarkFog()
    darkFolder.add(this.params, 'darkFog').name('開啟').onChange(applyDark)
    darkFolder.add(this.params, 'darkFogNear', 0, 40, 0.5).name('開始變暗（m）').onChange(applyDark)
    darkFolder.add(this.params, 'darkFogFar', 1, 80, 0.5).name('全暗（m）').onChange(applyDark)
    darkFolder.add(this.params, 'darkFogSky', 0, 1, 0.05).name('天空變暗').onChange(applyDark)
    darkFolder.addColor(this.params, 'darkFogColor').name('顏色').onChange(applyDark)

    const sceneFolder = gui.addFolder('場景（3D 模組）')
    sceneFolder.add(this.params, 'scene', Object.keys(this.scenes)).name('3D 場景').listen().onChange(v => this.setScene(v))
    sceneFolder.add(this.params, 'place', ['室外', '室內']).name('室內 / 室外（影子）').listen().onChange(v => this._setPlace(v))
    sceneFolder.add(this.params, 'envRotation', 0, 360, 1).name('轉動（度）').listen().onChange(() => this._rotateEnvAroundStage()).onFinishChange(() => this._applyStageWidth())
    sceneFolder.add(this.params, 'envOffsetX', -20, 20, 0.1).name('左右 X（m）').listen().onChange(() => this._applyEnvTransform()).onFinishChange(() => this._applyStageWidth())
    sceneFolder.add(this.params, 'envOffsetY', -0.5, 0.5, 0.01).name('高度 Y（m）').listen().onChange(() => this._applyEnvTransform()).onFinishChange(() => this._applyStageWidth())
    sceneFolder.add(this.params, 'envOffsetZ', -20, 20, 0.1).name('前後 Z（m）').listen().onChange(() => this._applyEnvTransform()).onFinishChange(() => this._applyStageWidth())
    sceneFolder.add(this.params, 'envScale', 0.2, 3, 0.05).name('大小').listen().onChange(() => this._applyEnvTransform()).onFinishChange(() => this._applyStageWidth())
    sceneFolder.add(this, 'stageMaxHalfWidth', 2, 15, 0.5).name('打鬥場地半寬（m）').listen().onChange(() => this._applyStageWidth())
    sceneFolder.add(this.params, 'sceneWalls').name('場景牆壁當邊界').onChange(() => this._applyStageWidth())
    sceneFolder.add(this.params, 'showGround').name('顯示影子地板').onChange(v => this.stage.setGroundVisible(v && !this.envModel))

    sceneFolder.add(this.superCamera, 'dimLevel', 0, 1, 0.05).name('絕招時變暗到')

    // AI 導航：選的人走最短路徑到 A / B，或在 A、B 之間巡邏（自由模式、AI 操作；沒開會自動打開）
    const navFolder = gui.addFolder('AI 導航').close()
    navFolder.add(this.params, 'navSlot', { P1: 'p1', P2: 'p2' }).name('誰走').onChange(() => this._stopNav())
    ;['a', 'b'].forEach(key => {
      const label = key.toUpperCase()
      const pointFolder = navFolder.addFolder(`點 ${label}`)
      ;['x', 'y', 'z'].forEach(axis => pointFolder.add(this.navPoints[key], axis).step(0.1).name(`${axis.toUpperCase()}（m）`).listen())
      pointFolder.add({ fn: () => this._setNavPointFromFighter(key) }, 'fn').name('設為目前位置')
      pointFolder.add({ fn: () => this._startNav([key]) }, 'fn').name(`走到 ${label}`)
    })
    navFolder.add(this.params, 'navPatrol').name('巡邏（A ↔ B）').listen().onChange(v => (v ? this._startNav(['a', 'b'], true) : this._stopNav()))
    navFolder.add({ fn: () => this._stopNav() }, 'fn').name('停止')
    navFolder.add(this.params, 'showNav').name('顯示可走範圍與路徑').onChange(v => this._setNavDebugVisible(v))

    const viewFolder = gui.addFolder('顯示 / 播放').close()
    this.guiControllers.timeScale = viewFolder.add(this.params, 'timeScale', 0, 2, 0.05).name('遊戲速度（- / =，Backspace 回 1x）')
    this.pauseController = viewFolder.add(this.params, 'paused').name('暫停（主鍵盤 0）')
    this.guiControllers.showInputs = viewFolder.add(this.params, 'showInputs').name('顯示按鍵紀錄').onChange(v => this._setInputsVisible(v))
    this.guiControllers.showFrameMeter = viewFolder.add(this.params, 'showFrameMeter').name('顯示幀數表 + 連段傷害 + 按鍵紀錄（P）').onChange(v => this._setFrameMeterVisible(v))
    this.guiControllers.showXray = viewFolder.add(this.params, 'showXray').name('被擋住時透視角色（X）')
    this.guiControllers.cameraCollision = viewFolder.add(this.params, 'cameraCollision').name('鏡頭避開物體（B）').onChange(v => this._setCameraCollision(v))
    this.guiControllers.showDebug = viewFolder.add(this.params, 'showDebug').name('座標、判定框、邊界牆、骨架（O）').onChange(v => this._setDebugVisible(v))
    // 第一人稱（自由模式 C）：鏡頭位置、防晃、移動速度倍率與魚眼（freeMode.firstPerson 直接改，下一個畫面就生效）
    const fp = this.freeMode.firstPerson
    const fpFolder = viewFolder.addFolder('第一人稱').close()
    fpFolder.add(fp, 'stableEye').name('防晃（鏡頭不黏頭骨）')
    fpFolder.add(fp, 'eyeSmooth', 0, 1, 0.01).name('防晃：高度平滑（秒）')
    fpFolder.add(fp, 'eyeUp', -0.2, 0.3, 0.01).name('眼睛：頭骨往上（m）')
    fpFolder.add(fp, 'eyeForward', -0.2, 0.5, 0.01).name('眼睛：往前（m）')
    fpFolder.add(fp, 'eyeRate', 0.5, 1, 0.01).name('眼睛：無頭骨時身高比例')
    fpFolder.add(fp, 'startPitch', -60, 30, 1).name('進入時視角（度，負 = 往下）')
    fpFolder.add(fp, 'maxPitch', 0.3, 1.55, 0.05).name('上下最多看（弧度）')
    fpFolder.add(fp, 'transition', 0.05, 2, 0.05).name('切換秒數')
    fpFolder.add(fp, 'headHideLead', 0, 0.3, 0.01).name('切換：提早藏頭（秒）')
    fpFolder.add(fp, 'back', 0, 1, 0.05).name('後走速度倍率')
    fpFolder.add(fp, 'side', 0, 1, 0.05).name('側走速度倍率')
    fpFolder.add(fp.deathRise, 'frames', 0, 120, 1).name('倒地視角上抬：最後幾幀')
    fpFolder.add(fp.deathRise, 'deg', 0, 60, 1).name('倒地視角上抬：角度（度）')
    fpFolder.add(this.fisheye, 'fov', 45, 140, 1).name('魚眼：視角（度）').onChange(() => this.fisheye.refresh())
    fpFolder.add(this.fisheye, 'strength', 0, 0.6, 0.01).name('魚眼：扭曲強度')
  }

  /**
   * GUI「角色」裡的戰鬥數值：血量 / 量條的初始值與回復速度、命中 / 被防禦時的增減（點）
   * 量條設定改 P1 的 Gauge 並同步到 P2；命中數值直接改 Combat.gaugeRules（雙方共用）
   * 初始值（血量上限、初始格數）按「重置血量與量條」或換人物後才生效
   */
  _setupGaugeGui(folder) {
    const { p1, p2 } = this.combat.gauges
    const rules = this.combat.gaugeRules
    const addGauge = (target, key, name, min, max, step) => {
      target.add(p1, key, min, max, step).name(name).onChange(v => { p2[key] = v })
    }

    const baseFolder = folder.addFolder('初始值').close()
    addGauge(baseFolder, 'maxHp', '血量上限', 1000, 30000, 500)
    addGauge(baseFolder, 'barSize', 'DG / SG 每格點數', 1000, 12000, 500)
    addGauge(baseFolder, 'startDgBars', 'DG 初始格數', 0, p1.dgMaxBars, 1)
    addGauge(baseFolder, 'startSgBars', 'SG 初始格數', 0, p1.maxBars, 1)
    baseFolder.add({ reset: () => this.combat.resetGauges() }, 'reset').name('重置血量與量條')

    const regenFolder = folder.addFolder('回復 / 消耗（每 60 幀)').close()
    addGauge(regenFolder, 'rushBars', '衝刺取消消耗 DG 格', 0, p1.dgMaxBars, 1)
    addGauge(regenFolder, 'dgRegen', 'DG 回復', 0, 12000, 100)
    addGauge(regenFolder, 'sgRegen', 'SG 回復', 0, 3000, 50)
    addGauge(regenFolder, 'wlDecay', 'WL 回復', 0, 2000, 50)
    addGauge(regenFolder, 'emptyRushWL', 'WL 增加: 取消溢出', 0, 5000, 100)
    addGauge(regenFolder, 'overflowPerWL', 'WL 增加: 防禦溢出', 1, 100, 1)
    addGauge(regenFolder, 'overdrawHpRate', 'DG 透支: 被攻擊扣WL%血', 0, 1, 0.05)
    addGauge(regenFolder, 'superOverdrawHpRate', 'DG 透支: 被SA扣WL%血', 0, 1, 0.05)
    addGauge(regenFolder, 'dgEmptyDelay', 'DG透支後，DG 回復CD', 0, 600, 10)
    addGauge(regenFolder, 'blockDgDelay', '防禦成功後，DG 回復CD', 0, 300, 5)
    addGauge(regenFolder, 'rushDgDelay', '衝刺取消後，DG 回復CD', 0, 300, 5)
    addGauge(regenFolder, 'wlDgDelay', '扣白血時，DG 回復CD', 0, 300, 5)
    addGauge(regenFolder, 'wlDecayDelay', '扣白血時，WL 回復CD', 0, 600, 10)
    addGauge(regenFolder, 'burnoutSuperDgDelay', '虛格中被SA打/防，虛格DG 回復CD', 0, 300, 5)

    // 招式傷害：擊中時敵血量減少（空中重攻擊跟著重拳）
    const damageFolder = folder.addFolder('招式傷害').close()
    const damageNames = { light: '輕拳', medium: '中拳', heavy: '重拳（含空中重攻擊、重連擊）', DI: '動力衝擊' }
    Object.entries(damageNames).forEach(([key, name]) => damageFolder.add(rules.damage, key, 0, 3000, 10).name(name))
    damageFolder.add(rules, 'diCounterRate', 1, 3, 0.1).name('反 DI 傷害倍率')

    // SA：消耗 SG 格數 → 整招總共削 DG 格數（平均分到每一下）；招式沒寫總傷害 / 最低補正時的預設值
    const superFolder = folder.addFolder('SA（整招總量）').close()
    Object.keys(rules.superDgBreak).forEach(cost => superFolder.add(rules.superDgBreak, cost, 0, 6, 0.25).name(`${cost}SG 削 DG 格數`))
    superFolder.add(rules, 'superDgDelay', 0, 600, 10).name('SA 削 DG 後，DG 回復CD')
    superFolder.add(rules, 'superDamage', 0, 10000, 100).name('預設總傷害（招式沒寫）')
    superFolder.add(rules, 'superMinScaling', 0, 1, 0.05).name('預設最低補正（招式沒寫）')
  }

  /**
   * 格鬥模式一個玩家這一幀的原始輸入（交給 Combat 做預約 / 衝刺取消）：AI 操作時由 AI 決定，否則讀鍵盤
   * 「P2 木樁防禦」打開時 P2 一直防禦
   */
  _getRawInput(slot) {
    const fighter = this[slot]
    const dash = this.pendingDash[slot]
    this.pendingDash[slot] = 0
    // 還沒開打（Ready → Fight）、打倒對手後：兩邊都不能動（AI 也不想）
    if (!this.round.isFighting) return { move: 0, attack: null, rush: false, dash: 0, jump: false, guard: false }
    if (this.params[`${slot}AI`]) return this.ai[slot].think(fighter, this._getOpponent(fighter), this.stageHalfWidth)

    const keys = slot === 'p1' ? this.p1Keys : this.p2Keys
    let move = (this.keys.has(keys.right) ? 1 : 0) - (this.keys.has(keys.left) ? 1 : 0)
    const jumpKeys = [keys.jump].flat()
    // 下 + 後：站在原地防禦（不後退）；只按後是一邊後退一邊防禦
    const isStandGuard = this.keys.has(keys.down) && move !== 0 && move === -fighter.inputSign
    if (isStandGuard) move = 0
    const isPostGuard = slot === 'p2' && this.params.p2Guard
    return { move, dash, jump: jumpKeys.some(code => this.keys.has(code)), guard: isStandGuard || isPostGuard, standGuard: isStandGuard }
  }

  _getOpponent(fighter) {
    return fighter === this.p1 ? this.p2 : this.p1
  }

  /**
   * 命中（Combat 呼叫）：鏡頭晃動；格鬥模式另有命中鏡頭（第 1 段打中拉近、打飛那一下拉回）與受擊搖晃
   * 自由模式沒有命中鏡頭；受擊搖晃是沿 z 軸搖，自由模式會跟走位衝突，不做
   */
  _onHit(attacker, target, { move, isLaunch, isBlock, isAbsorb, isWallSplat, isClash, clash, hitstop }) {
    // 相殺（雙方攻擊判定互碰）：晃一下鏡頭、雙方一起震一下
    if (isClash) {
      this.cameraShaker.start(0.04, hitstop / FPS)
      if (!this.freeMode.isActive) this._startShake([attacker, target], hitstop, 1)
      return
    }
    this.freeMode.faceAttacker(attacker, target) // 自由模式：鏡頭跟隨的人被攻擊（含被防禦）→ 鏡頭平滑轉向攻擊方
    if (clash) {
      // 動力衝擊對撞：整段頓幀劇烈搖晃（雙方一起搖 + 晃鏡頭）
      this.cameraShaker.start(clash.camera, hitstop / FPS)
      // 反 DI 的瞬間放慢（頓幀的劇烈搖晃結束後開始）：× clashSlowMo.rate 只持續 frames 幀，之後正常速度
      const { rate, frames } = this.clashSlowMo
      this.slowTime = -hitstop / FPS
      this.slowCfg = { rate, time: frames / FPS / rate, fade: 0 }
      if (this.freeMode.isActive) return
      this._startShake([attacker, target], hitstop, clash.shakes, clash.amplitude)
      this._startPushIn(target) // 用霸體接住的那一方是反制的人：鏡頭先拉近一些，他打中了才切到特寫（見下面 move.closeUp）
      return
    }
    if (isAbsorb && !this.freeMode.isActive) this._startShake(target, hitstop, 1) // 霸體擋下：輕輕震一下
    if (isBlock) return
    this.cameraShaker.start(this._getCameraShake(attacker))
    const freeze = hitstop / FPS // 頓幀照原速，頓完才開始放慢；特寫也多停留這段
    const isFlying = target.state === 'down' // 打飛（站著、跳躍中被打中）：不放慢、不特寫
    if (move.slowMo && !isFlying && !isWallSplat) { // 撞牆受擊（動力衝擊被防禦後撞牆）不放慢、不特寫
      this.slowTime = -freeze
      this.slowCfg = null // 用一般的 slowMo（反 DI 打中後 × 0.25）
    }
    if (this.freeMode.isActive) return
    if (move.closeUp && !isFlying && !isWallSplat) this._startCloseUp(attacker, freeze + this.closeUp.hold)
    if (move.hitShake) this._startShake(target, hitstop, move.hitShake === true ? this.hitShake.cycles : move.hitShake)
    if (attacker.getCurrentMove()?.hitCamera) {
      if (isLaunch) this._releaseHitCamera(attacker)
      else if (attacker.hitWindow === 0 && !this.hitCam) this._startHitCamera(attacker)
    }
  }

  /** 抓技抓到對手（格鬥模式）：招式有 hitCamera 就拉近命中鏡頭（同第 1 下打中），打飛那一下拉回 */
  _onGrab(attacker) {
    if (this.freeMode.isActive || this.hitCam) return
    if (attacker.getCurrentMove()?.hitCamera) this._startHitCamera(attacker)
  }

  /**
   * 絕招開始（Combat 呼叫，招式已停在第 0 幀、第 1 幀音效已播）
   * 格鬥模式：開始鏡頭演出（演出凍結期間由 _updateCinematic 推進），回傳 0
   * 自由模式：不演出、從動畫開頭直接播；回傳對手要凍結的幀數 = 格鬥模式演出凍結（拉近 + 停留）期間放招的人推進的幀數
   */
  _onSuperStart(fighter, key) {
    this.slowTime = null
    this._startDarkPulse(fighter, this.darkPulse.super) // 場地突然變暗，只剩放招的人周圍
    if (!this.freeMode.isActive) {
      if (this.hitCam?.hold != null) this._endHitCamera() // 特寫中放絕招：先回到一般鏡頭，演出結束才回得去
      this._startCinematic(fighter, key)
      return 0
    }
    const { zoomIn, hold } = this.superCamera
    return Math.max(0, zoomIn + hold - this._getSuperAnimStart(fighter.moves[key]))
  }

  /**
   * 鏡頭中心跟著兩人中點左右平移，保留滑鼠旋轉 / 縮放
   * 有人跳起來時：注視點往上一點、鏡頭往後拉一點，地面和跳到最高點的人都留在畫面內
   */
  _followCamera(delta) {
    const rate = Math.min(1, delta * 5)
    const airY = Math.max(this.p1.y, this.p2.y)
    const mid = (this.p1.x + this.p2.x) / 2
    const dx = (mid - this.controls.target.x) * rate
    const dy = (this.fightCameraY + airY * 0.45 - this.controls.target.y) * rate
    this.controls.target.x += dx
    this.controls.target.y += dy
    this.camera.position.x += dx
    this.camera.position.y += dy

    // 沿著視線方向往後拉
    const pull = (airY * 0.5 - this.cameraPull) * rate
    const back = this.camera.position.clone().sub(this.controls.target).normalize()
    this.camera.position.addScaledVector(back, pull)
    this.cameraPull += pull
  }

  /**
   * 命中鏡頭開始：從目前鏡頭位置拉近到攻擊方後方斜角
   * 記住一般鏡頭（注視點與相對位置），拉回時回到這裡；絕招演出還沒結束時用演出開始前的一般鏡頭
   */
  _startHitCamera(attacker) {
    this.orbiter.end() // 環繞中打中：先回到一般鏡頭，命中鏡頭才記得到正確的一般鏡頭
    const c = this.cinematic
    const base = c
      ? { target: c.fromTarget.clone(), offset: c.fromOffset.clone() }
      : { target: this.controls.target.clone(), offset: this.camera.position.clone().sub(this.controls.target) }
    this.hitCam = {
      attacker,
      move: attacker.currentMove,
      cfg: this._getHitCameraConfig(attacker.getCurrentMove()),
      phase: 'in',
      time: 0,
      fromPos: this.camera.position.clone(),
      fromTarget: this.controls.target.clone(),
      base,
      distance: this._getZoomDistance(base.offset.length()), // 同絕招拉近：一般鏡頭的距離按比例拉近
    }
    this.controls.enabled = false
  }

  /**
   * 特寫鏡頭（格鬥模式）：拉近到 fighter 後下方看兩人中間；已經在命中 / 特寫鏡頭中就從目前位置接過去
   * @param {number} hold 停留幾秒（真實時間）後拉回；Infinity = 到這招收招、結束或被打斷為止
   */
  _startCloseUp(fighter, hold) {
    const prev = this.hitCam
    if (this._isCinematicCamera()) return
    if (!prev) this._startHitCamera(fighter)
    else if (prev.attacker !== fighter || prev.phase === 'out' || prev.push != null) {
      // 從別的鏡頭（另一個人的、拉回中、對撞的拉近）接過來：從目前的位置重新拉近
      prev.time = 0
      prev.fromPos = this.camera.position.clone()
      prev.fromTarget = this.controls.target.clone()
    }
    Object.assign(this.hitCam, { attacker: fighter, move: fighter.currentMove, phase: 'in', cfg: this.closeUp, hold, push: null })
  }

  /**
   * 動力衝擊對撞（反 DI）的拉近：沿著目前一般鏡頭的方向往兩人中間拉近（距離 × clashCamera.rate），不是特寫
   * 這招收招 / 被打斷就拉回；這招打中時由 _startCloseUp 接手（從目前位置拉到特寫）
   */
  _startPushIn(fighter) {
    if (this._isCinematicCamera() || this.hitCam) return
    this._startHitCamera(fighter)
    Object.assign(this.hitCam, { cfg: this.clashCamera, push: this.clashCamera.rate })
  }

  /** 對撞拉近的位置：一般鏡頭的方向不變，注視點跟著兩人中點，距離 × push */
  _getPushInPose(h) {
    const target = h.base.target.clone()
    target.x = (this.p1.x + this.p2.x) / 2
    return { pos: target.clone().addScaledVector(h.base.offset, h.push), target }
  }

  /** 特寫鏡頭的位置：fighter 背後、往觀眾那側偏 angle 度，離地 height，看兩人中間 */
  _getCloseUpPose(fighter) {
    const { angle, distance, height, lookY } = this.closeUp
    const a = THREE.MathUtils.degToRad(angle)
    const target = new THREE.Vector3((this.p1.x + this.p2.x) / 2, lookY, 0)
    const pos = new THREE.Vector3(fighter.x - fighter.facingSign * Math.cos(a) * distance, height, Math.sin(a) * distance)
    return { pos, target }
  }

  /** 命中鏡頭開始拉回一般鏡頭（打飛、或招式被中斷 / 結束）；attacker 有給時只拉回這個人的命中鏡頭 */
  _releaseHitCamera(attacker) {
    const h = this.hitCam
    if (!h || h.phase === 'out' || (attacker && h.attacker !== attacker)) return
    h.phase = 'out'
    h.time = 0
    h.fromPos = this.camera.position.clone()
    h.fromTarget = this.controls.target.clone()
  }

  /** 鏡頭由程式控制中（OrbitControls 停用）：絕招演出、命中鏡頭、環繞鏡頭 */
  _isCameraLocked() {
    return !!(this._isCinematicCamera() || this.hitCam || this.orbiter.isActive || this.returning)
  }

  /** 絕招演出控制鏡頭中（演出中按 H 環繞後，演出就不再控制鏡頭，只管燈光與凍結） */
  _isCinematicCamera() {
    return !!this.cinematic && !this.cinematic.isCameraFree
  }

  /** 透視剪影只開給鏡頭跟隨的人：自由模式 = 跟隨的人（N 切換），格鬥模式 = P1 */
  _updateXray() {
    if (!this.p1 || !this.p2) return
    const target = this.params.showXray ? (this.freeMode.isActive ? this[this.freeMode.followSlot] : this.p1) : null
    ;[this.p1, this.p2].forEach(f => f.setXray(f === target))
  }

  /** 鏡頭避開物體開關（B、GUI） */
  _setCameraCollision(isOn) {
    this.params.cameraCollision = isOn
    this.cameraCollision.setEnabled(isOn)
    this.guiControllers?.cameraCollision.updateDisplay()
  }

  /**
   * 自由模式切換（V）：進入時中斷招式與演出，人物在場景裡自由走動（見 freeMode.js），鏡頭平滑轉成俯角看 P1
   * 離開時兩人飛回開場的格鬥位置（x = ±startGap / 2、面向對方），鏡頭移回格鬥模式的預設位置（見 _startFightReturn）
   * @param {boolean} isInstant 直接切回格鬥模式、不播過渡（換人物時）
   */
  toggleFreeMode(isInstant = false) {
    if (!this.p1 || !this.p2) return
    const fm = this.freeMode
    if (!fm.isActive) {
      // 自由模式沒有回合：字幕、走回開場位置都取消
      this.walkBack = null
      this.round.reset()
      this.resetAll()
      this.combat.space = fm.space
      fm.enter({ p1: this.p1, p2: this.p2 }, this.envModel)
      this._setMouseLook(true)
      this._setHelpMode(true)
      return
    }
    if (isInstant) {
      this._moveToFightSpot()
      this._finishFightReturn()
    } else {
      this._startFightReturn()
    }
  }

  /**
   * 格鬥位置（場景設定的 fightSpots）：挑離 P1 最近的點，改場景擺放讓那個點變成場地中心（世界原點、y = 0），場景再轉 r 度
   * 整個世界一起換座標：兩人、鏡頭、AI 導航的 A、B 點都套同一個變換，畫面看起來不動（之後的飛回去過渡才是真的移動）
   */
  _moveToFightSpot() {
    const entry = this.scenes[this.params.scene]
    const model = this.envModel
    if (!entry?.fightSpots?.length || !model) return
    const spot = this._findFightSpot(entry, model)
    const scale = this.params.envScale
    const rotation = (entry.transform?.rotation ?? 0) + (spot.r ?? 0)
    // 新的位移：模型裡的那個點（spot.local）轉、縮放後剛好落在原點
    const offset = spot.local.clone().multiplyScalar(scale).applyAxisAngle(new THREE.Vector3(0, 1, 0), THREE.MathUtils.degToRad(rotation)).negate()

    model.updateMatrixWorld(true)
    const before = model.matrixWorld.clone()
    const fromRotation = this.params.envRotation
    Object.assign(this.params, { envRotation: ((rotation % 360) + 360) % 360, envOffsetX: offset.x, envOffsetY: offset.y, envOffsetZ: offset.z })
    this._applyEnvTransform()
    model.updateMatrixWorld(true)
    const change = model.matrixWorld.clone().multiply(before.invert()) // 舊世界座標 → 新世界座標
    const turn = THREE.MathUtils.degToRad(this.params.envRotation - fromRotation)

    ;[this.p1, this.p2].forEach(fighter => {
      fighter.model.position.applyMatrix4(change)
      fighter.model.rotation.y += turn
      fighter.model.updateMatrixWorld(true)
    })
    this.camera.position.applyMatrix4(change)
    this.controls.target.applyMatrix4(change)
    this.camera.lookAt(this.controls.target)
    this._stopNav()
    Object.values(this.navPoints).forEach(point => {
      const v = new THREE.Vector3(point.x, point.y, point.z).applyMatrix4(change)
      const round = n => Math.round(n * 100) / 100
      Object.assign(point, { x: round(v.x), y: round(v.y), z: round(v.z) })
    })
    this.stageMaxHalfWidth = spot.halfWidth ?? entry.halfWidth ?? this.defaultHalfWidth
    this._applyStageWidth()
  }

  /**
   * 世界座標 → 場景座標（照這個場景預設 transform 擺放時的世界座標，跟 fightSpots、patrol 同一套）
   * 移到格鬥位置、GUI 調擺放後世界座標會變，場景座標不變（偵錯 O 的腳底座標用這個）；沒有場景模型 = 世界座標
   */
  _toSceneCoords(pos, target = new THREE.Vector3()) {
    const model = this.envModel
    const entry = this.scenes[this.params.scene]
    if (!model || !entry) return target.copy(pos)
    model.updateMatrixWorld()
    return model.worldToLocal(target.copy(pos)).applyMatrix4(this._getSceneDefaultMatrix(entry))
  }

  /** 場景預設 transform 的矩陣（模型座標 → 預設擺放的世界座標）；每個場景算一次 */
  _getSceneDefaultMatrix(entry) {
    this.sceneDefaultMatrices ??= new Map()
    if (!this.sceneDefaultMatrices.has(entry)) {
      const { x = 0, y = 0, z = 0, rotation = 0, scale = 1 } = entry.transform || {}
      this.sceneDefaultMatrices.set(entry, new THREE.Matrix4().compose(
        new THREE.Vector3(x, y, z),
        new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), THREE.MathUtils.degToRad(rotation)),
        new THREE.Vector3(scale, scale, scale),
      ))
    }
    return this.sceneDefaultMatrices.get(entry)
  }

  /**
   * 離 P1 最近的格鬥位置：場景設定的座標（預設 transform 的世界座標）先換回模型自己的座標（local），
   * 再用目前的擺放算出現在的世界座標來比距離（GUI 調過擺放、或已經移過格鬥位置也對得上）
   * @returns {{ local: THREE.Vector3, r, halfWidth }}
   */
  _findFightSpot(entry, model) {
    const defaultMatrix = this._getSceneDefaultMatrix(entry).clone().invert()
    model.updateMatrixWorld(true)
    const p1Pos = this.p1.model.position
    let best = null
    entry.fightSpots.forEach(({ x = 0, y = 0, z = 0, r = 0, halfWidth }) => {
      const local = new THREE.Vector3(x, y, z).applyMatrix4(defaultMatrix)
      const distance = model.localToWorld(local.clone()).distanceTo(p1Pos)
      if (!best || distance < best.distance) best = { local, r, halfWidth, distance }
    })
    return best
  }

  /**
   * 自由 → 格鬥模式的過渡開始：先取消所有動作，記下兩人與鏡頭現在的位置、開場位置
   * 過渡期間（_updateFightReturn）遊戲不推進，兩人播跳躍的滯空姿勢沿弧線飛回去、轉向對方，鏡頭同時移回預設位置
   */
  _startFightReturn() {
    this._cancelFreeMoves()
    if (this.freeMode.isFirstPerson) this.freeMode.toggleFirstPerson() // 先回到第三人稱（模型顯示），再飛回去
    this._setMouseLook(false)
    this._moveToFightSpot() // 有格鬥位置：先把場景換到最近的那個點（畫面不動），兩人再飛過去
    this.returning = {
      time: 0,
      duration: this.freeMode.enterTime,
      items: this._makeHopItems(),
      camFrom: { pos: this.camera.position.clone(), target: this.controls.target.clone() },
      camTo: { pos: this.defaultCamera.pos.clone(), target: this.defaultCamera.target.clone() },
    }
  }

  /** 過渡每個畫面：兩人沿弧線飛回去（_applyHop），鏡頭位置與注視點一起內插；跑完才真的切回格鬥模式 */
  _updateFightReturn(realDelta) {
    const r = this.returning
    r.time = Math.min(r.duration, r.time + realDelta)
    const t = r.time / r.duration
    const k = this._applyHop(r.items, t)
    this.camera.position.lerpVectors(r.camFrom.pos, r.camTo.pos, k)
    this.controls.target.lerpVectors(r.camFrom.target, r.camTo.target, k)
    this.camera.lookAt(this.controls.target)
    if (t >= 1) this._finishFightReturn()
  }

  /** 真的切回格鬥模式：兩人站回開場位置、面向對方，鏡頭回到預設位置 */
  _finishFightReturn() {
    this.returning = null
    this.freeMode.exit()
    this._setMouseLook(false)
    this.combat.space = this.lineSpace
    this.p1.x = -this.startGap / 2
    this.p2.x = this.startGap / 2
    this.resetAll() // 回到站立：y、z 歸零、面向左右
    this.p1.faceTo(this.p2, true)
    this.p2.faceTo(this.p1, true)
    this.controls.target.copy(this.defaultCamera.target)
    this.camera.position.copy(this.defaultCamera.pos)
    this.cameraPull = 0
    this.hud.setCoordsVisible(this.params.showDebug)
    this._setHelpMode(false)
  }

  /** 自由模式的滑鼠操作：打開時鎖定滑鼠（游標隱藏），移動滑鼠轉鏡頭（engine/input/pointerLook.js）；關閉時還原 */
  _setMouseLook(isOn) {
    this.pointerLook.setEnabled(isOn)
    if (!isOn) this.controls.enableZoom = true // 第一人稱時關掉的縮放還原
  }

  /** 操作說明 / 除錯視窗切換成自由 / 格鬥模式的內容（data-mode，見 index.css） */
  _setHelpMode(isFree) {
    document.body.classList.toggle('is_freeMode', isFree)
  }

  /** 自由模式的 Esc：立刻取消所有出拳、招式（位置、面向保留），停掉音效、特效、晃鏡頭與輸入預約 */
  _cancelFreeMoves() {
    this.freeMode.cancelAll() // 也會清掉 combat 的頓幀、吸附、輸入預約
    this.ai.p1.reset()
    this.ai.p2.reset()
    this.sound.stopAll()
    this.hitEffect.clear()
    this.cameraShaker.stop()
    this.slowTime = null
  }

  /** 拉近後的鏡頭距離：目前距離 × zoomRate，但不比 superCamera.distance 更近（也不比目前更遠） */
  _getZoomDistance(currentDistance) {
    const { distance, zoomRate } = this.superCamera
    return Math.min(currentDistance, Math.max(distance, currentDistance * zoomRate))
  }

  /**
   * 環繞鏡頭開始（H）：環繞中不理會；自由模式繞著鏡頭跟隨的人（第三人稱才可以），環繞中滑鼠不轉鏡頭
   * 絕招演出、命中鏡頭中也可以按：解除它們的鏡頭鎖定，繞的是它們開始前的一般鏡頭；演出本身（燈光、凍結）照常
   * 從目前畫面的鏡頭（含滑鼠拖曳的角度）開始，前 pullTime 秒過渡到環繞的路線，不會跳一下
   */
  startOrbitCamera() {
    // 自由模式：第一人稱、切換第一 / 第三人稱途中不能環繞
    const fm = this.freeMode
    if (!this.p1 || !this.p2 || this.orbiter.isActive || this.returning) return
    if (fm.isActive && (fm.isFirstPerson || fm.fpBlend)) return
    const c = this.cinematic
    const h = this.hitCam
    let base
    if (h) base = { target: h.base.target.clone(), offset: h.base.offset.clone() }
    else if (c) base = { target: c.fromTarget.clone(), offset: c.fromOffset.clone() }
    else base = { target: this.controls.target.clone(), offset: this.camera.position.clone().sub(this.controls.target) }
    if (c) c.isCameraFree = true
    this.hitCam = null

    // 起點 = 畫面上看到的鏡頭：拖曳角度併進來後歸零
    const from = { pos: this.cameraDrag.takeRotatedPosition(), target: this.controls.target.clone() }
    this.orbiter.start(base, from)
  }

  /** 命中鏡頭直接回到一般鏡頭（Esc 重置、換人物） */
  _endHitCamera() {
    const h = this.hitCam
    if (!h) return
    const target = h.base.target.clone()
    if (this.p1 && this.p2) target.x = (this.p1.x + this.p2.x) / 2
    this.camera.position.copy(target).add(h.base.offset)
    this.controls.target.copy(target)
    this.controls.enabled = !this._isCinematicCamera()
    this.cameraPull = 0
    this.hitCam = null
  }

  /** 招式的命中鏡頭設定：預設值（main.js hitCamera）+ 招式的 hitCamera 物件（true = 全用預設） */
  _getHitCameraConfig(move) {
    const own = typeof move?.hitCamera === 'object' ? move.hitCamera : {}
    return { ...this.hitCamera, ...own, lookAhead: { ...this.hitCamera.lookAhead, ...own.lookAhead } }
  }

  /** 命中鏡頭的位置：攻擊方背後、往鏡頭那側偏 angle 度，距離 distance，看著攻擊方胸口（再偏 lookAhead：x 往對手、y 往上） */
  _getHitCameraPose(fighter, cfg, distance) {
    const { angle, height, lookAhead } = cfg
    const a = THREE.MathUtils.degToRad(angle)
    const target = new THREE.Vector3(fighter.x + fighter.facingSign * lookAhead.x, this.characterHeight * 0.7 + lookAhead.y, 0)
    const back = new THREE.Vector3(-fighter.facingSign * Math.cos(a), 0, Math.sin(a))
    const pos = target.clone().addScaledVector(back, distance)
    pos.y += height
    return { pos, target }
  }

  /** 命中鏡頭每個畫面更新：拉近後跟著攻擊方；拉回時終點是跟著兩人中點的一般鏡頭 */
  _updateHitCamera(realDelta) {
    const h = this.hitCam
    const { blendIn, blendOut } = h.cfg
    const f = h.attacker
    const isCloseUp = h.hold != null
    const isPush = h.push != null
    const isAttacking = f.state === 'attack' && f.currentMove === h.move
    if (isPush) {
      // 對撞拉近：用真實時間（放慢中鏡頭照常拉近）；這招收招、被打斷就拉回
      h.time += (this._getGameDelta(1) > 0 ? realDelta : 0) * FPS
      if (h.phase === 'in' && !isAttacking) this._releaseHitCamera()
    } else if (isCloseUp) {
      // 特寫：用真實時間（暫停、選單時不動）；時間到、或等打中的途中收招 / 被打斷就拉回
      const dt = this._getGameDelta(1) > 0 ? realDelta : 0
      h.time += dt * FPS
      h.hold -= dt
      if (h.phase === 'in' && (h.hold <= 0 || (h.hold === Infinity && !(isAttacking && f.getFrameType() !== 'recovery')))) this._releaseHitCamera()
    } else {
      h.time += this._getGameDelta(realDelta) * FPS
      // 招式被中斷（受擊、換招）或沒打飛就結束：一樣拉回
      if (h.phase === 'in' && !isAttacking) this._releaseHitCamera()
    }

    const easeOut = t => 1 - (1 - t) ** 3
    const easeInOut = t => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2)
    let toPos
    let toTarget
    let k
    if (h.phase === 'in') {
      ;({ pos: toPos, target: toTarget } = isPush ? this._getPushInPose(h) : isCloseUp ? this._getCloseUpPose(f) : this._getHitCameraPose(f, h.cfg, h.distance))
      k = easeOut(Math.min(1, h.time / blendIn))
    } else {
      toTarget = h.base.target.clone()
      toTarget.x = (this.p1.x + this.p2.x) / 2
      toPos = toTarget.clone().add(h.base.offset)
      k = easeInOut(Math.min(1, h.time / blendOut))
    }
    this.camera.position.lerpVectors(h.fromPos, toPos, k)
    this.controls.target.lerpVectors(h.fromTarget, toTarget, k)
    this.camera.lookAt(this.controls.target)

    if (h.phase === 'out' && k >= 1) {
      this.controls.enabled = !this._isCinematicCamera()
      this.cameraPull = 0
      this.hitCam = null
    }
  }

  /** 絕招演出開始：人物停在招式第 0 幀，鏡頭從目前位置拉近到人物胸口 */
  _startCinematic(fighter, key) {
    this.orbiter.end() // 環繞中放絕招：先回到一般鏡頭，演出結束才回得去
    fighter.snapToCurrentAction() // 演出停頓期間顯示絕招的第 1 幀（不從之前的動作淡入）
    // 畫面補間的「上一幀」也記成絕招第 1 幀：之後 _update 會再記一次，前後兩幀都是絕招第 1 幀
    // 不然 animStart 是 zoomOut / after 的絕招（凍結期間不推進），凍結結束的第一個畫面會內插回出招前的姿勢（看起來像閃回閒置）
    fighter.captureFrame()

    const fromTarget = this.controls.target.clone()
    const fromOffset = this.camera.position.clone().sub(fromTarget) // 一般鏡頭相對注視點的位置
    const zoomTarget = new THREE.Vector3(fighter.x, this.characterHeight * 0.7, 0)
    // 沿著目前鏡頭的方向按比例拉近（不比 superCamera.distance 更近）
    const zoomPos = zoomTarget.clone().addScaledVector(fromOffset.clone().normalize(), this._getZoomDistance(fromOffset.length()))

    this.cinematic = { fighter, time: 0, frozenSteps: 0, animStart: this._getSuperAnimStart(fighter.moves[key]), fromTarget, fromOffset, zoomPos, zoomTarget }
    this.controls.enabled = false
  }

  /**
   * 招式這一段命中要不要晃鏡頭：cameraShake 是數字 = 每段都晃這個幅度；陣列 = 依段數（hits 的順序）個別設定，0 / 沒填 = 不晃
   * 沒填 cameraShake 的絕招：每段都晃 superAmplitude
   */
  _getCameraShake(attacker) {
    const move = attacker.getCurrentMove()
    const shake = move?.cameraShake ?? (move?.isSuper ? this.cameraShake.superAmplitude : 0)
    if (Array.isArray(shake)) return shake[attacker.hitWindow] || 0
    return shake || 0
  }

  /** 受擊搖晃：頓幀 frames 幀內沿 z 軸搖完 cycles 次（fighters 可以是一個人或陣列） */
  _startShake(fighters, frames, cycles = this.hitShake.cycles, amplitude = this.hitShake.amplitude) {
    this._stopShake()
    this.shake = { fighters: [fighters].flat(), time: 0, duration: frames / FPS, cycles, amplitude }
  }

  _stopShake() {
    this.shake?.fighters.forEach(f => { f.model.position.z = 0 })
    this.shake = null
  }

  /**
   * 跟著畫面更新（頓幀期間遊戲邏輯不推進）
   * 相位多加半幀：60Hz 下每幀剛好取到波峰 / 波谷，頓幀只有 4 幀也看得出左右各兩次
   */
  _updateShake(delta) {
    const s = this.shake
    if (!s) return
    s.time += delta
    if (s.time >= s.duration) {
      this._stopShake()
      return
    }
    const { cycles, amplitude } = s
    const phase = (s.time + 0.5 / FPS) / s.duration
    const z = amplitude * Math.sin(Math.PI * 2 * cycles * phase)
    s.fighters.forEach(f => { f.model.position.z = z })
  }

  _togglePause() {
    this.params.paused = !this.params.paused
    this.pauseController?.updateDisplay()
  }

  /** Esc：中斷所有招式、演出、頓幀、吸附、輸入預約與音效，雙方回到站立（位置保留） */
  resetAll() {
    if (!this.p1 || !this.p2) return
    this._endHitCamera()
    this.slowTime = null
    this.orbiter.end()
    if (this.cinematic) {
      // 鏡頭直接回到一般位置
      const c = this.cinematic
      const target = c.fromTarget.clone()
      target.x = (this.p1.x + this.p2.x) / 2
      this.camera.position.copy(target).add(c.fromOffset)
      this.controls.target.copy(target)
      this.controls.enabled = true
      this.cinematic = null
    }
    if (this.superSpot) this.superSpot.light.intensity = 0
    this.superDim = 0
    this._applyStageLight()
    this._applySuperFog(0)
    this._endDarkPulse()
    this.hitEffect.clear()
    this._stopShake()
    this.cameraShaker.stop()
    this.accumulator = 0
    this.combat.reset()
    this.pendingDash = { p1: 0, p2: 0 }
    this.ai.p1.reset()
    this.ai.p2.reset()
    this.sound.stopAll()
    this.p1.resetToIdle()
    this.p2.resetToIdle()
  }

  /** 絕招從演出第幾幀開始播：animStart（拉近時 / 停留時 / 拉遠時 / 拉遠後）換算成演出的幀數 */
  _getSuperAnimStart(move) {
    const { zoomIn, hold, zoomOut } = this.superCamera
    const starts = { zoomIn: 0, hold: zoomIn, zoomOut: zoomIn + hold, after: zoomIn + hold + zoomOut }
    return starts[move.animStart] ?? 0
  }

  /**
   * 絕招從按下到出攻擊判定，對手實際經過幾幀（AI 算能不能抓破綻 / 搶在對手出判定前用）
   * 演出凍結（zoomIn + hold）期間對手不動：凍結中絕招推進的幀不算；animStart 在凍結之後則要多等
   * = 第一次攻擊判定的 stateFrame（含 firstPassDelay）- 凍結幀數 + animStart
   */
  _getSuperStartup(fighter, key) {
    const move = fighter.moves[key]
    if (!move) return Infinity
    const { zoomIn, hold } = this.superCamera
    const firstActive = fighter.getFirstActiveFrame(move) - 1 + (move.firstPassDelay ?? 0)
    return Math.max(0, firstActive - (zoomIn + hold) + this._getSuperAnimStart(move))
  }

  /** 放招的人還在等 animStart（遊戲已恢復、但招式還沒開始播）：這幀不推進 */
  _isWaitingSuperStart(fighter) {
    const c = this.cinematic
    return !!c && c.fighter === fighter && c.time < c.animStart
  }

  /** 演出中是否暫停遊戲：只有拉近 + 停留期間暫停，拉回時遊戲已經繼續 */
  _isFrozen() {
    const { zoomIn, hold } = this.superCamera
    return !!this.cinematic && this.cinematic.time < zoomIn + hold
  }

  /**
   * 絕招演出：拉近 → 停留 → 拉回，同時打光；拉回的終點是跟著人物移動的一般鏡頭位置
   * 時間以遊戲幀計算（c.time 單位是幀），乘上遊戲速度、暫停時不前進
   */
  _updateCinematic(realDelta) {
    const c = this.cinematic
    const { zoomIn, hold, zoomOut, spotFadeIn } = this.superCamera
    const easeOut = t => 1 - (1 - t) ** 3
    const easeInOut = t => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2)
    c.time += this._getGameDelta(realDelta) * FPS
    const t = c.time

    // 拉近 + 停留期間：從 animStart 起，放招的人每過 1 幀推進 1 幀（animStart 在凍結結束之後的招式不推進）
    const frozenSteps = Math.min(zoomIn + hold - c.animStart, Math.max(0, Math.floor(t) - c.animStart))
    while (c.frozenSteps < frozenSteps) {
      c.frozenSteps++
      this.combat.stepFrozen(c.fighter)
    }

    // 一般鏡頭：注視點 x 跟著兩人中點
    const baseTarget = c.fromTarget.clone()
    if (t > zoomIn + hold) baseTarget.x = (this.p1.x + this.p2.x) / 2
    const basePos = baseTarget.clone().add(c.fromOffset)

    // k：0 = 一般鏡頭，1 = 拉近
    let k = 1
    if (t < zoomIn) k = easeOut(t / zoomIn)
    else if (t > zoomIn + hold) k = 1 - easeInOut(Math.min(1, (t - zoomIn - hold) / zoomOut))

    // 命中鏡頭接手時（演出拉回中就打中）：鏡頭交給 _updateHitCamera，演出只管燈光
    // 按 H 解除後（isCameraFree）鏡頭也不歸演出管
    if (!this.hitCam && !c.isCameraFree) {
      this.camera.position.lerpVectors(basePos, c.zoomPos, k)
      this.controls.target.lerpVectors(baseTarget, c.zoomTarget, k)
      this.camera.lookAt(this.controls.target)
    }

    // 聚光燈：spotFadeIn 幀亮起，鏡頭開始拉回時同步淡出；燈在鏡頭位置，照向人物
    const backT = t - zoomIn - hold
    const amount = backT > 0 ? Math.max(0, 1 - backT / zoomOut) : Math.min(1, t / spotFadeIn)
    const { light: spot, aim, peak } = this.superSpot
    spot.intensity = peak * amount
    spot.position.copy(this.camera.position)
    spot.target.position.set(c.fighter.x + aim.x, aim.y, aim.z)
    // 場地跟聚光燈同步變暗 / 恢復
    this.superDim = amount
    this._applyStageLight()
    // 場地霧：發動瞬間就最濃，鏡頭拉回時跟著淡掉
    this._applySuperFog(backT > 0 ? Math.max(0, 1 - backT / zoomOut) : 1)

    if (t >= zoomIn + hold + zoomOut) {
      spot.intensity = 0
      this.superDim = 0
      this._applyStageLight()
      this._applySuperFog(0)
      if (!this.hitCam && !c.isCameraFree) {
        this.camera.position.copy(basePos)
        this.controls.target.copy(baseTarget)
        this.controls.enabled = true
      }
      this.cinematic = null
    }
  }

  /**
   * 載入畫面開關；task = 第二行小字「正在做什麼」
   * 從關著變成打開 = 新的一次載入：總進度重新從 0 算
   */
  _showLoading(isShow, task = '') {
    const wasHidden = this.loadingEl.classList.contains('is_hide')
    this.loadingEl.classList.toggle('is_hide', !isShow)
    if (!isShow) return
    if (!this.isWaitingStart) this.loadingEl.classList.remove('is_ready') // 開始後再出現的載入畫面：顯示進度，不是按任意鍵
    if (wasHidden || !this.loadItems) {
      this.loadItems = new Map() // 這次載入的每個檔案（網址）→ { loaded, total }（位元組）
      this.loadPercent = 0
      this.loadingPercentEl.textContent = 0
    }
    if (task) this.loadingTaskEl.textContent = task
  }

  /**
   * 載入進度（id = 檔案網址）：這次載入所有檔案的位元組加總 = 載入中 XX%...，小字寫最近在載的是什麼
   * 還沒回報大小的檔案晚一點才加進總數，百分比只往上不往下（不會倒退）
   */
  _onProgress(id, e, task) {
    if (!e.total || !this.loadItems) return
    this.loadItems.set(id, { loaded: e.loaded, total: e.total })
    let loaded = 0
    let total = 0
    this.loadItems.forEach(item => {
      loaded += item.loaded
      total += item.total
    })
    this.loadPercent = Math.max(this.loadPercent, Math.floor((loaded / total) * 100))
    this.loadingPercentEl.textContent = this.loadPercent
    this.loadingTaskEl.textContent = task
  }

  /** 場景載入的小字：正在生成場景：檔案名稱（網址最後一段） */
  _getSceneTask(model) {
    return `正在生成場景：${decodeURIComponent(String(model).split('/').pop())}`
  }

  /**
   * 每個畫面的遊戲更新（GameCore hooks.onUpdate）：絕招演出、格鬥 / 自由模式的邏輯、角色補間、鏡頭跟隨
   * 之後 GameCore 會更新 OrbitControls（鏡頭沒被鎖住時）、天空、時間天氣
   */
  _update(realDelta) {
    this._updateSlowMo(realDelta)
    this._updateWarp(realDelta)
    if (this.cinematic && !this.isMenuOpen) this._updateCinematic(realDelta)

    const fighters = this.p1 && this.p2 ? [this.p1, this.p2] : []
    const gameDelta = this._getGameDelta(realDelta)
    // 自由模式：不跑格鬥邏輯與畫面補間，人物由 FreeMode 直接移動
    const isFree = this.freeMode.isActive
    this.isFreeFrame = isFree // 渲染後還原姿勢時要知道這個畫面是哪種模式（_afterRender）
    // 回合流程（Ready → Fight、You Win 倒數）：主選單 / 暫停時不走
    if (fighters.length && !isFree && !this.returning && !this.isMenuOpen && !this.isGamePaused) this.round.update(realDelta)
    if (fighters.length && this.returning) {
      this._updateFightReturn(realDelta) // 自由 → 格鬥模式的過渡：遊戲不推進
      this.footMarker.update()
    } else if (fighters.length && isFree) {
      this.freeMode.update(gameDelta, this.keys, { p1: this.params.p1AI, p2: this.params.p2AI }, realDelta)
      if (this.orbiter.isActive) this.orbiter.update(realDelta) // 環繞鏡頭（H）：繞著鏡頭跟隨的人
      this.freeMode.applyInterpolation(this.isGamePaused)
      this.hitEffect.update(gameDelta)
      this.footMarker.update() // 推擠框跟著人物走，腳底橢圓也跟著
      this.hud.updateCoords(fighters) // 除錯顯示的座標（含 z）
    } else if (fighters.length && this.walkBack) {
      // 打贏後飛回開場位置：格鬥邏輯不推進（主選單 / 暫停時停住）
      if (!this.isMenuOpen && !this.isGamePaused) this._updateWalkBack(realDelta)
      this.hud.updateCoords(fighters, (pos, target) => this._toSceneCoords(pos, target))
      this.footMarker.update()
    } else if (fighters.length) {
      const step = 1 / FPS
      // P1 被打倒的選單開著：遊戲停住
      if (!this._isFrozen() && !this.round.isMenuOpen) {
        this.accumulator += gameDelta
        // 絕招演出開始後剩下的時間不再補幀
        while (this.accumulator >= step && !this._isFrozen()) {
          this.accumulator -= step
          // 還沒開打：Ready → Fight 期間留下的預約（出招、衝刺取消）全部丟掉，開打的第一幀不會突然出招
          if (!this.round.isFighting) Object.keys(this.combat.input).forEach(slot => { this.combat.input[slot] = this.combat.newInputState() })
          this.combat.step({ p1: this._getRawInput('p1'), p2: this._getRawInput('p2') })
          fighters.forEach(f => f.captureFrame())
        }
        if (this._isFrozen()) this.accumulator = 0
      }

      // 畫面補間：在上一幀與這一幀之間內插（凍結 / 暫停時直接顯示這一幀）
      const alpha = this._isFrozen() || this.isGamePaused || this.round.isMenuOpen ? 1 : this.accumulator / step
      fighters.forEach(f => f.applyInterpolation(alpha))
      this._updateShake(gameDelta)
      this.hitEffect.update(gameDelta)

      // 演出中由 _updateCinematic 控制鏡頭、命中鏡頭中由 _updateHitCamera 控制、環繞中由 orbiter 控制
      if (this.hitCam) this._updateHitCamera(realDelta)
      else if (this.orbiter.isActive) this.orbiter.update(realDelta)
      else if (!this._isCinematicCamera()) this._followCamera(realDelta)
      this.hud.updateCoords(fighters, (pos, target) => this._toSceneCoords(pos, target))
      // 人物位置更新完才對齊腳底橢圓
      this.footMarker.update()
    }
  }

  /**
   * 第一人稱的畫面四周染色：鏡頭跟隨的人衝刺取消發光 → 綠（rush.aura.color）、受擊紅光 → 紅（FLASH_COLOR）
   * 強度跟人物身上的顏色一樣（Fighter.effectLevels），不是第一人稱時全部清掉
   */
  _updateScreenTint() {
    const fm = this.freeMode
    const fighter = fm.isActive && fm.isFirstPerson ? this[fm.followSlot] : null
    const levels = fighter ? fighter.effectLevels : { glow: 0, flash: 0 }
    const colors = { glow: fighter?.rush.aura.color, flash: FLASH_COLOR }
    Object.entries(this.tintEls).forEach(([key, el]) => {
      if (!el) return
      const opacity = String(Math.round(levels[key] * 1000) / 1000) // 跟 style.opacity 讀回來的格式一樣，沒變就不寫
      if (el.style.opacity !== opacity) el.style.opacity = opacity
      if (colors[key] != null && levels[key] > 0) el.style.setProperty('--clr', `#${new THREE.Color(colors[key]).getHexString()}`)
    })
  }

  /** 遊戲停住中：暫停（主鍵盤 0），或一開始載入完、還在等按任意鍵開始（_waitStart） */
  get isGamePaused() {
    return this.params.paused || this.isWaitingStart
  }

  /** 遊戲時間（秒）：暫停、等按任意鍵開始、主選單開著 = 0，否則真實時間 × 遊戲速度 × 打中放慢 */
  _getGameDelta(realDelta) {
    return this.isGamePaused || this.isMenuOpen ? 0 : realDelta * this.params.timeScale * this._getSlowRate()
  }

  /** 打中放慢的速度倍率：time 秒內 = rate，之後 fade 秒內恢復到 1 */
  _getSlowRate() {
    if (this.slowTime == null || this.slowTime < 0) return 1 // 負數 = 還在頓幀
    const { rate, time, fade } = this.slowCfg ?? this.slowMo
    const k = fade > 0 ? Math.min(1, Math.max(0, (this.slowTime - time) / fade)) : Number(this.slowTime >= time)
    return rate + (1 - rate) * k
  }

  /** 打中放慢的計時（真實時間，暫停、主選單開著時不動） */
  _updateSlowMo(realDelta) {
    if (this.slowTime == null || this.isGamePaused || this.isMenuOpen) return
    this.slowTime += realDelta
    const { time, fade } = this.slowCfg ?? this.slowMo
    if (this.slowTime >= time + fade) this.slowTime = null
  }

  /** 渲染前（GameCore hooks.onBeforeRender）：HUD、霧的中心、人物的霧、互動物件、透視剪影 */
  _beforeRender(realDelta) {
    const gameDelta = this._getGameDelta(realDelta)
    // 鏡頭這個畫面已經移動 / 轉動完，但 matrixWorldInverse 要到 render 才會更新；
    // 先更新，HTML 提示（F 坐下、座標）換算螢幕位置時才不會用到上一個畫面的鏡頭，快速轉視角時跟不上
    this.camera.updateMatrixWorld()
    this.hud.update(realDelta)
    this.hud.updateGauges(this.combat.gauges, this.combat.comboHp)
    this.hud.updateComboDebug(this.combat.comboStats)
    this.hud.updateGameSpeed(this.params.timeScale, this.params.paused)
    // 人物已經擺好這個畫面的姿勢，火花從骨頭位置噴出
    ;[this.p1, this.p2].forEach(f => f?.updateAura(gameDelta))
    this._updateDarkPulse(gameDelta)
    this._updateDarkFogCenter()
    this._updateFighterFog()
    this._updateProps(gameDelta)
    this._updateScreenTint()
    this._updateXray()
    this._updateAmbientSound()
    this._updateBgm()
  }

  /**
   * 背景音樂：白天（bgmDay）/ 晚上（bgmNight）跟著天色（atmosphere.daylight）交叉淡入淡出
   * 用等功率曲線（sin / cos），交叉的中間聽起來不會突然變小聲；一開始（按任意鍵開始前）不播；下雨時淡出
   */
  _updateBgm() {
    if (!this.isBgmOn) return
    const d = THREE.MathUtils.clamp(this.atmosphere.daylight, 0, 1)
    const dry = 1 - THREE.MathUtils.clamp(this.atmosphere.rainAmount, 0, 1) // 下雨時不放音樂：雨量跟著天氣慢慢變，音樂也跟著慢慢淡出 / 淡入
    const levels = { bgmDay: Math.sin(d * Math.PI / 2) * dry, bgmNight: Math.cos(d * Math.PI / 2) * dry }
    Object.entries(levels).forEach(([name, level]) => {
      const last = this.bgmLevels[name]
      // 只在音量變了一點以上才更新（setLoop 每次會重新開始淡入淡出）；第一次一定要設
      if (last != null && Math.abs(level - last) < 0.02 && !(level < 0.001 && last !== 0)) return
      const value = level < 0.001 ? 0 : level
      this.bgmLevels[name] = value
      this.sound.setLoop(name, value, this.bgmFade)
    })
  }

  /**
   * 環境循環聲：
   * - 雨聲的音量 = 雨量（雨量依天氣過渡慢慢變，所以開始下雨漸大聲、雨停漸小聲）
   * - 物件的聲音（例如營火）：離人物越近越大聲（自由模式 = 鏡頭跟隨的人，格鬥模式 = P1）；同名的取最大聲的那個
   */
  _updateAmbientSound() {
    const levels = { raining: this.atmosphere.rainAmount }
    const fm = this.freeMode
    const listener = fm.isActive ? this[fm.followSlot] : this.p1
    // 營火傳送換場景中（舊營火拿掉、人還沒放到新營火前）：物件聲維持原本的音量，聲音不會斷
    const isWarping = this.warp?.phase === 'load'
    this.props.forEach(prop => {
      const { name } = prop.sound
      if (!name || isWarping) return
      const level = listener ? prop.getSoundLevel(listener.model.position) : 0
      levels[name] = Math.max(levels[name] ?? 0, level)
    })
    // 這次沒出現的（換場景後營火不在了）降到 0；傳送換場景中維持原本的音量
    this.ambientLevels ??= {}
    Object.keys(this.ambientLevels).forEach(name => { levels[name] ??= isWarping ? this.ambientLevels[name] : 0 })
    Object.entries(levels).forEach(([name, level]) => this._setAmbientLevel(name, level))
  }

  /** 只在音量變了一點以上才更新（Sound.setLoop 每次會重新開始淡入淡出） */
  _setAmbientLevel(name, level) {
    const last = this.ambientLevels[name] ?? 0
    if (Math.abs(level - last) < 0.02 && !(level === 0 && last !== 0)) return
    this.ambientLevels[name] = level
    this.sound.setLoop(name, level, name === 'raining' ? this.weatherSoundFade : this.propSoundFade)
  }

  /** 渲染後（GameCore hooks.onAfterRender）：還原成邏輯幀的姿勢，下一次推進從正確的狀態繼續 */
  _afterRender() {
    if (this.isFreeFrame) this.freeMode.restoreFrames()
    else [this.p1, this.p2].filter(Boolean).forEach(f => f.restoreFrame())
  }
}

// 掛到 window 方便在 DevTools console 裡直接查看，例如 viewer.p1、viewer.p2
window.viewer = new FighterViewer()
