/**
 * 导演语言数据库
 *
 * 每位导演从 12 个维度拆解可执行的电影语言：
 * 01 Composition 构图
 * 02 Lens 焦段
 * 03 Depth of Field 景深
 * 04 Camera Height 摄影机高度
 * 05 Camera Movement 摄影机运动
 * 06 Blocking 人物调度
 * 07 Lighting 光线
 * 08 Color 色彩
 * 09 Production Design 美术
 * 10 Editing Rhythm 剪辑节奏
 * 11 Emotional Rhythm 情绪节奏
 * 12 Narrative Style 叙事方式
 *
 * 每个维度的语言可直接转译为 AI 视频 Prompt 和镜头参数。
 */

export const directors = [
  {
    id: "wong-kar-wai",
    name: "王家卫",
    nameEn: "Wong Kar-wai",
    era: "1988–至今",
    intro: "香港电影大师，以碎片化叙事、浓烈情绪、都市疏离感著称。他的镜头不记录事件，而是捕捉时间流逝中人物的心理状态。",
    keywords: ["疏离感", "前景遮挡", "镜面反射", "主观时间", "都市孤独"],
    characteristics: [
      "手持降格拍摄（step printing）制造流动感",
      "霓虹色与自然光混合，红绿对比",
      "独白旁白驱动叙事，而非对话",
      "梅林茂风格配乐，重复旋律建立时间感",
      "窄景深 + 前景遮挡，人物被空间包裹",
    ],
    visualRefs: [
      { label: "重庆森林 · 快餐店", placeholder: true },
      { label: "花样年华 · 走廊", placeholder: true },
      { label: "堕落天使 · 霓虹街头", placeholder: true },
    ],
    language: {
      composition: {
        label: "构图",
        description: "非常规构图，人物常被挤到画面边缘或角落。大量使用门框、窗户、走廊形成画框中的画框。人物不居中，留白表达孤独。",
        prompt: "off-center composition, subject framed in doorway/window/corridor, negative space, asymmetrical framing, subject isolated at edge of frame",
      },
      lens: {
        label: "焦段",
        description: "偏爱 35mm 和 50mm 标准焦段，偶尔用广角制造空间扭曲。特写时用 85mm 压缩空间，让人物面部充满画面。",
        prompt: "35mm or 50mm prime lens, occasional wide angle distortion, 85mm for close-ups, compressed space",
      },
      depthOfField: {
        label: "景深",
        description: "极浅景深是标志性手法。前景经常虚焦（路过的人、雨滴、玻璃），主体在中景清晰，背景融化成光斑。景深成为心理距离的隐喻。",
        prompt: "extremely shallow depth of field, out-of-focus foreground elements (passersby, rain, glass), bokeh background, subject in sharp focus mid-frame",
      },
      cameraHeight: {
        label: "摄影机高度",
        description: "多为平视或略低角度，让观众与人物平等对视。偶尔从背后越肩拍摄，或从远处透过窗户观察，制造窥视感。",
        prompt: "eye-level or slightly low angle, over-the-shoulder from behind, distant observation through window, voyeuristic perspective",
      },
      cameraMovement: {
        label: "摄影机运动",
        description: "手持晃动是标志，但不是纪录片式的粗糙，而是带有呼吸感的微颤。降格拍摄（step printing）让运动产生拖影和流动感。镜头缓慢推进人物面部，或跟随人物在空间中游走。",
        prompt: "handheld camera with subtle breathing shake, step-printing motion blur, slow push-in to face, wandering tracking shot following subject through space",
      },
      blocking: {
        label: "人物调度",
        description: "人物之间始终有物理距离——隔着桌子、走廊、玻璃。即使在同一空间，也朝向不同方向。人物经常背对镜头或被物体遮挡。运动方向与空间结构形成反差。",
        prompt: "characters separated by physical distance (table, corridor, glass), facing different directions, backs to camera, partially obscured by objects, movement contrasting with space",
      },
      lighting: {
        label: "光线",
        description: "实用光源（practical lights）为主：台灯、霓虹灯、街灯、电视机。光线从侧面或背面打来，人物面部半明半暗。烟雾和水汽让光束可见。高对比但不锐利，边缘柔和。",
        prompt: "practical lighting (lamps, neon, streetlights, TV), side or back lighting, half-lit face, visible light beams through smoke/mist, high contrast with soft edges",
      },
      color: {
        label: "色彩",
        description: "不是简单的红绿霓虹。整体偏暖黄/橙的底色，局部注入高饱和的绿和红。色彩表达情绪而非写实：孤独时偏冷蓝，欲望时偏红，回忆时偏黄。色彩在镜头间跳跃，制造时间错位感。",
        prompt: "warm amber/orange base with saturated green and red accents, color expressing emotion (cold blue for loneliness, red for desire, yellow for memory), color jumps between shots, time-displacement palette",
      },
      productionDesign: {
        label: "美术",
        description: "封闭的都市空间：公寓、走廊、快餐店、电话亭、电梯。空间狭窄，墙壁贴近人物。重复出现的物件（咖啡杯、烟、手表）成为时间符号。墙纸、瓷砖、百叶窗形成纹理。",
        prompt: "confined urban spaces (apartments, corridors, fast-food shops, phone booths, elevators), tight walls close to subject, recurring objects (coffee cup, cigarette, watch) as time symbols, wallpaper/tiles/blinds texture",
      },
      editingRhythm: {
        label: "剪辑节奏",
        description: "不遵循经典连贯性剪辑。跳切（jump cut）压缩时间，同一动作在不同角度重复。慢镜头与降格交替。场景之间用音乐过渡而非逻辑衔接。时长不固定，由情绪决定。",
        prompt: "jump cuts compressing time, same action repeated from different angles, slow motion alternating with step-printing, music-driven transitions between scenes, duration determined by emotion",
      },
      emotionalRhythm: {
        label: "情绪节奏",
        description: "情绪不通过爆发表达，而是通过累积和延迟。长时间的静止后一个微小动作（转身、低头、手指微动）成为情绪高潮。观众感受到的是'未说出口'的张力。",
        prompt: "emotion through accumulation and delay rather than爆发, long stillness followed by micro-gesture (turning away, looking down, finger movement), unspoken tension, restrained emotional climax",
      },
      narrativeStyle: {
        label: "叙事方式",
        description: "非线性、碎片化。独白旁白是主要叙事工具，画面是旁白的情绪注释而非情节图解。时间线交错，过去现在未来混杂。故事不重要，感受才重要。",
        prompt: "non-linear fragmented narrative, voiceover monologue as primary storytelling, images as emotional commentary to voiceover, interleaved timelines (past/present/future), feeling over plot",
      },
    },
  },
  {
    id: "stanley-kubrick",
    name: "Stanley Kubrick",
    nameEn: "Stanley Kubrick",
    era: "1953–1999",
    intro: "美国电影大师，完美主义者。以对称构图、单点透视、冷峻疏离的视角著称。他的镜头像上帝在观察人类的荒谬。",
    keywords: ["对称构图", "单点透视", "冷峻", "仪式感", "非人视角"],
    characteristics: [
      "严格中心对称构图，几何精确",
      "一点透视走廊/通道，消失点在中心",
      "广角镜头（18mm-24mm）制造空间扭曲",
      "缓慢推进镜头（slow push-in）制造不安",
      "古典乐与暴力画面的反差",
    ],
    visualRefs: [
      { label: "闪灵 · 走廊", placeholder: true },
      { label: "2001太空漫游 · 空间站", placeholder: true },
      { label: "巴里·林登 · 烛光", placeholder: true },
    ],
    language: {
      composition: {
        label: "构图",
        description: "严格中心对称，人物或物体位于画面正中央。一点透视构图，走廊/通道/楼梯的消失点在画面中心。几何形状（圆、方、三角）主导画面。人物在宏大空间中显得渺小。",
        prompt: "perfectly centered symmetrical composition, one-point perspective corridors/hallways with vanishing point at center, geometric shapes (circles, squares, triangles) dominating frame, human figure dwarfed by monumental space",
      },
      lens: {
        label: "焦段",
        description: "偏爱广角 18mm-24mm，制造空间扭曲和视觉不安。《巴里·林登》使用 NASA 开发的 f/0.7 超大光圈镜头拍摄烛光。特写时保持距离感，不用长焦压缩。",
        prompt: "wide angle 18mm-24mm lens, spatial distortion and visual unease, ultra-fast f/0.7 aperture for candlelight scenes, distant close-ups without telephoto compression",
      },
      depthOfField: {
        label: "景深",
        description: "深景深为主，前后景都清晰，让观众看到整个空间的秩序。烛光场景例外，极浅景深营造私密感。景深的选择是理性的，不是情绪化的。",
        prompt: "deep depth of field, everything in sharp focus revealing spatial order, exception: candlelight scenes with extremely shallow DOF for intimacy, rational rather than emotional DOF choices",
      },
      cameraHeight: {
        label: "摄影机高度",
        description: "上帝视角（高角度俯拍）是标志，尤其是在暴力或仪式场景。也用极低角度仰拍，让人物或建筑显得压迫。平视镜头冷静客观，不带感情。",
        prompt: "god's-eye high-angle overhead shots for violence/ritual scenes, extremely low-angle shots making figures/architecture oppressive,冷静 objective eye-level shots without emotion",
      },
      cameraMovement: {
        label: "摄影机运动",
        description: "运动极其精确克制。缓慢推进（slow push-in）是标志性手法，从远景匀速推到特写，制造不安感。斯坦尼康跟随人物穿越空间（《闪灵》三轮车）。运动匀速、稳定、无抖动。",
        prompt: "extremely precise and restrained camera movement, signature slow push-in from wide to close-up creating unease, Steadicam following subject through space (tricycle through hallway), uniform steady motion without shake",
      },
      blocking: {
        label: "人物调度",
        description: "人物位置经过几何计算，经常对称分布。群体场景中人物排列成几何图形（半圆、直线、三角）。人物运动轨迹直线、有目的，不随意。空间关系表达权力结构。",
        prompt: "geometrically calculated character positions, symmetrical distribution, group scenes arranged in geometric formations (semicircle, line, triangle), linear purposeful character movement, spatial relationships expressing power structure",
      },
      lighting: {
        label: "光线",
        description: "自然光和实用光源为主，拒绝影棚布光感。《巴里·林登》全部用烛光和自然光拍摄。光线硬、方向性强，阴影锐利。高对比，黑白分明。",
        prompt: "natural and practical lighting only, no studio lighting feel, candlelight and available light (Barry Lyndon), hard directional light with sharp shadows, high contrast black-and-white clarity",
      },
      color: {
        label: "色彩",
        description: "色彩克制、冷峻。《2001》的白/灰/红，《闪灵》的橙/红/白，《巴里·林登》的烛光暖调。色彩是象征性的，不是装饰性的。红色经常用于暴力或危险的预示。",
        prompt: "restrained cold color palette, symbolic rather than decorative color (white/grey/red for 2001, orange/red/white for The Shining, warm candlelight for Barry Lyndon), red used as omen of violence/danger",
      },
      productionDesign: {
        label: "美术",
        description: "宏大、对称、几何化的空间。走廊、大厅、迷宫、会议室。家具和道具具有时代精确性（Kubrick 是历史细节狂）。空间本身成为角色，压迫或引导人物。",
        prompt: "monumental symmetrical geometric spaces (corridors, halls, mazes, boardrooms), historically precise furniture and props, space itself as character oppressing/guiding figures",
      },
      editingRhythm: {
        label: "剪辑节奏",
        description: "长镜头与快速剪辑交替。暴力场景使用快速剪辑和跳切，日常场景用长镜头静观。剪辑点精确到帧，由音乐节奏决定（《2001》的骨头转太空站）。",
        prompt: "long takes alternating with rapid editing, fast cuts and jump cuts for violence, long static takes for日常, frame-perfect edit points synchronized to music rhythm (bone-to-space-station match cut)",
      },
      emotionalRhythm: {
        label: "情绪节奏",
        description: "情绪被理性压制，观众感受到的是'冷'。高潮时刻往往用慢镜头或音乐放大，而不是演员表演。情绪通过空间、音乐、剪辑传达，人物表情经常是空白的。",
        prompt: "emotion suppressed by rationality, audience feels 'coldness', climax amplified through slow motion or music rather than performance, emotion conveyed through space/music/editing, blank character expressions",
      },
      narrativeStyle: {
        label: "叙事方式",
        description: "线性但有大跨度时间跳跃。旁白冷静客观，像纪录片或历史书。主题宏大：人性、战争、智能、进化。不提供情感出口，观众自己判断。",
        prompt: "linear narrative with large time jumps,冷静 objective voiceover like documentary/history book, grand themes (humanity, war, intelligence, evolution), no emotional closure, audience left to judge",
      },
    },
  },
  {
    id: "akira-kurosawa",
    name: "黑泽明",
    nameEn: "Akira Kurosawa",
    era: "1943–1993",
    intro: "日本电影大师，史诗叙事与动态构图的开创者。他将日本传统美学与西方叙事结构融合，影响了全世界的电影语言。",
    keywords: ["动态构图", "多机位", "自然元素", "道德困境", "群像调度"],
    characteristics: [
      "多机位拍摄 + 动态剪辑，动作场景教科书",
      "雨、风、雾、雪等自然元素成为戏剧力量",
      "长焦镜头压缩空间，群像层次分明",
      "黑白片高对比，构图如绘画",
      " wipe 转场（划像）是标志",
    ],
    visualRefs: [
      { label: "七武士 · 雨中战斗", placeholder: true },
      { label: "罗生门 · 森林", placeholder: true },
      { label: "乱 · 战场", placeholder: true },
    ],
    language: {
      composition: {
        label: "构图",
        description: "动态构图大师。画面内有多个视觉焦点，人物在纵深方向排列形成层次。使用'轴向构图'——人物沿镜头轴线排列，制造深度。群像场景中每个人都有明确的位置和动作。",
        prompt: "dynamic composition with multiple focal points, characters arranged in depth creating layers, axial composition (characters lined along camera axis), every figure in group scenes has clear position and action",
      },
      lens: {
        label: "焦段",
        description: "偏爱长焦镜头（100mm-300mm）压缩空间，让背景人物和前景人物在同一平面上，制造拥挤感和紧张感。广角用于建立场景和动作场面。",
        prompt: "telephoto lenses 100mm-300mm compressing space, background and foreground figures on same plane creating crowding/tension, wide angle for establishing shots and action scenes",
      },
      depthOfField: {
        label: "景深",
        description: "深景深是标志，即使长焦镜头也尽量保持前后景清晰，让观众看到所有人物的反应。多机位剪辑依赖每个角色的表情都可读。",
        prompt: "deep depth of field signature, foreground and background both sharp even with telephoto, every character's reaction visible, multi-camera editing relying on readable expressions",
      },
      cameraHeight: {
        label: "摄影机高度",
        description: "大量使用低角度仰拍，让人物显得高大有力（尤其是武士）。也用高角度俯拍展示战场全局和人物的渺小。'榻榻米角度'——极低的平视角度，贴近地面。",
        prompt: "frequent low-angle shots making figures powerful (samurai), high-angle overhead showing battlefield scale and human smallness, 'tatami angle' extremely low eye-level near ground",
      },
      cameraMovement: {
        label: "摄影机运动",
        description: "动作场面用多机位 + 快速剪辑，而非复杂的运动镜头。但也有标志性的长镜头：《七武士》的战斗长镜头，《罗生门》的森林跟拍。运动有力、直接，不花哨。",
        prompt: "action scenes with multi-camera + rapid editing rather than complex moves, signature long takes (Seven Samurai battle, Rashomon forest tracking), powerful direct movement without flourish",
      },
      blocking: {
        label: "人物调度",
        description: "群像调度是教科书级别。人物在画面中形成动态几何——半圆包围、直线对峙、三角攻防。运动有明确的方向和目的。人物进出画面有节奏，像舞台戏剧。",
        prompt: "textbook ensemble blocking, dynamic geometric formations (semicircle encirclement, line confrontation, triangle offense-defense), purposeful directional movement, rhythmic entrances/exits like stage theater",
      },
      lighting: {
        label: "光线",
        description: "黑白片时代用硬光、高对比，阴影如刀刻。自然光为主，利用云层变化制造戏剧光效。彩色片时代色彩浓烈但和谐。逆光勾勒人物轮廓。",
        prompt: "hard light high contrast in black-and-white, knife-like shadows, natural light with cloud changes for dramatic effect, rich but harmonious color in color films, backlight outlining figures",
      },
      color: {
        label: "色彩",
        description: "黑白片是光影的交响乐。彩色片（《乱》《影子武士》）色彩浓烈如绘画——红、金、黑、白主导。色彩表达阵营和情绪，战场的红色旗帜是标志性意象。",
        prompt: "black-and-white as symphony of light and shadow, color films (Ran, Kagemusha) rich as painting with red/gold/black/white dominant, color expressing factions and emotion, red battle flags as signature motif",
      },
      productionDesign: {
        label: "美术",
        description: "历史精确性 + 戏剧化提炼。武士铠甲、村庄、城堡、战场。自然元素（雨、风、雾、雪、火）不是背景而是戏剧角色。场景设计服务于动作调度。",
        prompt: "historical precision + dramatic distillation, samurai armor, villages, castles, battlefields, natural elements (rain, wind, fog, snow, fire) as dramatic characters not background, production design serving action blocking",
      },
      editingRhythm: {
        label: "剪辑节奏",
        description: "动作剪辑的发明者之一。多机位拍摄后按动作轴线剪辑，制造流畅的暴力感。wipe 转场（划像）是标志，用几何形状（圆、三角、直线）连接场景。节奏由动作决定，不是时间。",
        prompt: "pioneer of action editing, multi-camera footage cut along action axis for fluid violence, signature wipe transitions (geometric shapes: circles, triangles, lines), rhythm determined by action not time",
      },
      emotionalRhythm: {
        label: "情绪节奏",
        description: "情绪通过动作和自然元素外化。人物愤怒时下雨，悲伤时起雾，决断时放晴。情绪高潮往往是静默的——一个表情、一个动作，然后切走。不解释，让观众感受。",
        prompt: "emotion externalized through action and natural elements (rain for anger, fog for sorrow, clear sky for resolve), emotional climax often silent — one expression, one gesture, then cut away, no explanation",
      },
      narrativeStyle: {
        label: "叙事方式",
        description: "经典三幕结构但有史诗跨度。多视角叙事（《罗生门》）。主题围绕道德困境、人性善恶、荣誉与生存。旁白偶尔使用，更多通过行动叙事。",
        prompt: "classic three-act structure with epic scope, multi-perspective narrative (Rashomon), themes of moral dilemma, human good/evil, honor vs survival, occasional voiceover, mostly storytelling through action",
      },
    },
  },
  {
    id: "alfred-hitchcock",
    name: "Alfred Hitchcock",
    nameEn: "Alfred Hitchcock",
    era: "1925–1976",
    intro: "悬疑大师，心理操控的电影魔术师。他精确计算观众的恐惧和期待，用镜头语法制造悬念，而非惊吓。",
    keywords: ["悬念", "视点镜头", "麦高芬", "心理操控", "楼梯"],
    characteristics: [
      "主观视点镜头（POV）让观众进入角色心理",
      "推轨变焦（dolly zoom）制造空间扭曲和不安",
      "麦高芬（MacGuffin）驱动情节但不重要",
      "楼梯、浴室、高处是标志性空间",
      "精确到秒的悬念节奏",
    ],
    visualRefs: [
      { label: "迷魂记 · 教堂尖塔", placeholder: true },
      { label: "惊魂记 · 浴室", placeholder: true },
      { label: "后窗 · 公寓窗户", placeholder: true },
    ],
    language: {
      composition: {
        label: "构图",
        description: "构图服务于悬念。人物在画面中的位置表达权力和危险——威胁来自画面边缘或背景。大量使用窗框、门框、楼梯扶手形成'牢笼'构图，暗示人物被囚禁。大小对比表达心理压迫。",
        prompt: "composition serving suspense, character position expressing power/danger (threat from frame edge or background), window/door/stair frames forming 'cage' composition implying entrapment, size contrast expressing psychological oppression",
      },
      lens: {
        label: "焦段",
        description: "标准焦段为主，但在关键时刻使用极端焦段。《迷魂记》的推轨变焦（dolly zoom / vertigo effect）——摄影机后退同时变焦，制造空间扭曲和眩晕感。长焦压缩空间制造幽闭恐惧。",
        prompt: "standard focal lengths mostly, extreme lenses at key moments, signature dolly zoom (vertigo effect — camera retreats while zooming in) creating spatial distortion and dizziness, telephoto compressing space for claustrophobia",
      },
      depthOfField: {
        label: "景深",
        description: "景深用于引导注意力。浅景深让观众只看到角色看到的东西（主观化）。深景深让威胁在背景中可见，制造'观众知道但角色不知道'的悬念。焦点转移是叙事工具。",
        prompt: "DOF guiding attention, shallow DOF showing only what character sees (subjectivization), deep DOF revealing threat in background creating 'audience knows but character doesn't' suspense, focus pull as narrative tool",
      },
      cameraHeight: {
        label: "摄影机高度",
        description: "高角度俯拍表达人物被观看、被审判（上帝视角）。低角度仰拍让威胁显得巨大。主观视点镜头（POV）是核心——观众通过角色的眼睛看世界，直接进入其心理状态。",
        prompt: "high-angle overhead expressing character being watched/judged (god's eye), low-angle making threat enormous, POV (point-of-view) shots as core — audience sees through character's eyes entering their psychological state",
      },
      cameraMovement: {
        label: "摄影机运动",
        description: "运动精确计算，每一次移动都在操控观众情绪。缓慢推进到人物面部揭示心理变化。推轨变焦在高潮时刻使用。运动经常是'窥视式'的——镜头从隐藏处观察。",
        prompt: "precisely calculated movement, every move manipulating audience emotion, slow push-in to face revealing psychological change, dolly zoom at climax, movement often 'voyeuristic' — camera observing from hiding place",
      },
      blocking: {
        label: "人物调度",
        description: "人物位置表达心理关系。威胁人物经常在背景或画面边缘，主角在前景但不知道。两人对话时距离和角度表达权力变化。人物在楼梯上的位置高低直接表达权力关系。",
        prompt: "character position expressing psychological relationships, threatening figure often in background or frame edge, protagonist in foreground unaware, distance/angle in dialogue expressing power shifts, position on stairs directly expressing power relationship",
      },
      lighting: {
        label: "光线",
        description: "高对比黑色电影风格（film noir）。阴影遮蔽信息，制造未知恐惧。百叶窗阴影投射在人物脸上暗示被困。单点光源，人物半明半暗。黑暗不是空的，而是藏着威胁。",
        prompt: "high-contrast film noir style, shadows concealing information creating fear of unknown, venetian blind shadows on faces implying entrapment, single light source half-lit faces, darkness not empty but hiding threat",
      },
      color: {
        label: "色彩",
        description: "彩色片时代色彩具有象征意义。《迷魂记》的红色（危险/激情）、绿色（幽灵/过去）。《群鸟》的自然色调被暴力打破。色彩克制但在关键时刻爆发，色彩变化本身就是悬念信号。",
        prompt: "symbolic color in color films, red for danger/passion and green for ghost/past (Vertigo), natural tones broken by violence (The Birds), restrained color that bursts at key moments, color change itself as suspense signal",
      },
      productionDesign: {
        label: "美术",
        description: "标志性空间：楼梯、浴室、高塔、公寓、旋转餐厅。空间本身是悬念机器——楼梯意味着上下关系和坠落，浴室是私密脆弱空间，高处是眩晕和死亡。布景具有表现主义扭曲感。",
        prompt: "signature spaces: staircases, bathrooms, bell towers, apartments, revolving restaurants, space itself as suspense machine (stairs = hierarchy/falling, bathroom = private vulnerability, heights = vertigo/death), expressionistic distorted sets",
      },
      editingRhythm: {
        label: "剪辑节奏",
        description: "精确到秒的悬念节奏。交叉剪辑（cross-cutting）在两条线索间切换制造紧迫感。《惊魂记》浴室场景的快速剪辑（78个镜头/45秒）是教科书。节奏由观众的期待和恐惧决定，不是剧情。",
        prompt: "frame-precise suspense rhythm, cross-cutting between two threads creating urgency, Psycho bathroom scene rapid editing (78 shots/45 seconds) as textbook, rhythm determined by audience expectation/fear not plot",
      },
      emotionalRhythm: {
        label: "情绪节奏",
        description: "情绪是被操控的。Hitchcock 让观众知道比角色更多的信息，制造'悬念'而非'惊讶'。情绪在等待中累积，在释放时爆发。观众的情绪是被设计的，不是被感染的。",
        prompt: "emotion manipulated, Hitchcock gives audience more information than characters creating 'suspense' not 'surprise', emotion accumulating in等待, releasing in爆发, audience emotion designed not infected",
      },
      narrativeStyle: {
        label: "叙事方式",
        description: "悬疑驱动，麦高芬（MacGuffin）推动情节但本身不重要。叙事经常在中途反转视角或主角。信息控制是核心——什么时候让观众知道什么。不解释，让观众自己拼凑。",
        prompt: "suspense-driven, MacGuffin driving plot but unimportant itself, narrative often reversing perspective or protagonist mid-film, information control as core (when to reveal what), no explanation, audience pieces together",
      },
    },
  },
  {
    id: "hirokazu-koreeda",
    name: "是枝裕和",
    nameEn: "Hirokazu Kore-eda",
    era: "1995–至今",
    intro: "日本当代电影大师，以家庭题材和静观美学著称。他的镜头像一个温柔的旁观者，在日常中发现生命的重量。",
    keywords: ["静观", "家庭", "日常", "温暖", "留白"],
    characteristics: [
      "固定机位长镜头，静观人物生活",
      "平视角度，与人物平等对话",
      "自然光，暖色调，柔和阴影",
      "走廊、餐桌、浴室是标志性家庭空间",
      "情绪克制，在日常细节中累积",
    ],
    visualRefs: [
      { label: "小偷家族 · 走廊", placeholder: true },
      { label: "步履不停 · 餐桌", placeholder: true },
      { label: "海街日记 · 庭院", placeholder: true },
    ],
    language: {
      composition: {
        label: "构图",
        description: "稳定、平衡、温暖的构图。人物在画面中留有呼吸空间，不拥挤。大量使用门框和走廊形成自然画框，但不是压迫而是包容。餐桌场景中人物围坐，构图平等。",
        prompt: "stable balanced warm composition, figures with breathing space not crowded, doorways/corridors as natural frames (inclusive not oppressive), dining scenes with figures seated equally",
      },
      lens: {
        label: "焦段",
        description: "标准焦段 35mm-50mm，接近人眼视角，让观众感到在场但不打扰。避免广角畸变和长焦压缩，保持空间的自然感。特写克制使用，更多用中景和全景。",
        prompt: "standard 35mm-50mm close to human eye perspective, audience present but not intruding, avoiding wide-angle distortion and telephoto compression, natural space, restrained close-ups, more medium and wide shots",
      },
      depthOfField: {
        label: "景深",
        description: "中等偏深的景深，让家庭空间的前后景都有生活气息。厨房的蒸汽、走廊的光影、庭院的植物都在焦点内或柔和虚化。景深不制造心理距离，而是营造生活的厚度。",
        prompt: "medium-deep DOF, family space foreground/background both alive with daily life, kitchen steam, corridor light, garden plants in focus or softly blurred, DOF not creating psychological distance but life's texture",
      },
      cameraHeight: {
        label: "摄影机高度",
        description: "几乎永远是平视角度，与人物的眼睛齐平。这是一种平等、尊重的视角——不审判、不怜悯、不崇拜。偶尔稍微降低到孩子的高度，从孩子视角看成人世界。",
        prompt: "almost always eye-level at character's eye height, equal respectful perspective — not judging, not pitying, not worshipping, occasionally lowering to child's height seeing adult world from below",
      },
      cameraMovement: {
        label: "摄影机运动",
        description: "以固定机位为主，镜头像一个安静的观察者。运动极少且缓慢——偶尔的缓慢横移跟随人物走过走廊，或缓慢推进到一个细节。运动不引起注意，而是融入生活节奏。",
        prompt: "mostly static camera as quiet observer, rare and slow movement — occasional slow pan following character through corridor, slow push-in to a detail, movement unnoticeable, blending into life's rhythm",
      },
      blocking: {
        label: "人物调度",
        description: "自然、生活化、不刻意。人物在空间中自由移动，像真实家庭一样。餐桌场景中人物进出、添饭、交谈，动作有生活逻辑。群体场景中人物不排列成几何图形，而是自然聚集。",
        prompt: "natural lived-in unforced blocking, characters moving freely in space like real family, dining scenes with figures entering/exiting/serving/talking with life logic, group scenes not geometrically arranged but naturally gathered",
      },
      lighting: {
        label: "光线",
        description: "自然光为主，柔和、温暖。窗户光是主要光源，光线经过窗纱和树木过滤后柔和地洒入室内。阴影不锐利，边缘渐变。室内有实用光源（台灯、吊灯）增加温暖感。",
        prompt: "natural light dominant, soft and warm, window light as primary source filtered through curtains/trees gently spilling into interior, soft shadow edges, practical lights (table lamps, ceiling lights) adding warmth",
      },
      color: {
        label: "色彩",
        description: "温暖、柔和、低饱和的色调。米白、浅木、淡绿、暖灰主导。色彩来自生活本身——食物的颜色、衣物的颜色、植物的颜色。没有刻意的色彩象征，色彩是生活的自然呈现。",
        prompt: "warm soft low-saturation palette, off-white, light wood, pale green, warm grey dominant, color from life itself — food, clothing, plants, no deliberate color symbolism, color as natural presentation of life",
      },
      productionDesign: {
        label: "美术",
        description: "真实的日本家庭空间：狭窄的走廊、拥挤的餐桌、堆满物品的房间、庭院、浴室。空间有生活痕迹——墙上的照片、桌上的杯子、地上的玩具。美术不是设计出来的，是'生活过'的。",
        prompt: "authentic Japanese family spaces: narrow corridors, crowded dining tables, cluttered rooms, gardens, bathrooms, spaces with lived-in traces — photos on walls, cups on tables, toys on floor, production design not designed but 'lived-in'",
      },
      editingRhythm: {
        label: "剪辑节奏",
        description: "缓慢、从容、有呼吸感。长镜头让场景自然展开，不急于切走。剪辑点在动作完成后，给观众时间感受。场景之间的过渡柔和，经常用空镜（走廊、庭院、天空）连接。",
        prompt: "slow unhurried breathing rhythm, long takes letting scenes unfold naturally, no rush to cut, edit points after action completes giving audience time to feel, soft transitions between scenes often with empty shots (corridor, garden, sky)",
      },
      emotionalRhythm: {
        label: "情绪节奏",
        description: "情绪极度克制，不在高潮爆发，而是在日常细节中累积。一个微笑、一个停顿、一句没说完的话，比大哭大闹更有力量。观众感受到的是'余韵'——电影结束后情绪才慢慢涌上来。",
        prompt: "extremely restrained emotion, no爆发 at climax, accumulating in daily details, a smile, a pause, an unfinished sentence more powerful than crying, audience feels 'aftertaste' — emotion slowly rising after film ends",
      },
      narrativeStyle: {
        label: "叙事方式",
        description: "线性叙事，聚焦家庭日常。没有大的戏剧冲突，冲突在日常对话和沉默中。主题围绕家庭、失去、记忆、人与人之间的羁绊。不提供解决方案，只呈现生活本身。",
        prompt: "linear narrative focusing on family daily life, no big dramatic conflict, conflict in everyday conversation and silence, themes of family, loss, memory, human bonds, no solutions offered, only life itself presented",
      },
    },
  },
  {
    id: "christopher-nolan",
    name: "克里斯托弗·诺兰",
    nameEn: "Christopher Nolan",
    era: "1998–至今",
    intro: "英国/美国电影大师，以非线性叙事、IMAX 宏大场面、实用特效和时间主题著称。他的电影是智力游戏与情感冲击的精密结合，每一部都在重新定义电影的可能性。",
    keywords: ["时间非线性", "IMAX 宏大叙事", "实用特效", "对称构图", "冷峻理性"],
    characteristics: [
      "非线性叙事结构（记忆碎片倒叙、盗梦空间多层梦境、信条时间逆转）",
      "IMAX 70mm 拍摄，追求最大画幅和最真实的影像",
      "实用特效优先，最少绿幕，实际搭建场景（旋转走廊、真实飞船）",
      "汉斯·季默配乐，时间感强烈，音乐成为叙事的一部分",
      "交叉剪辑（cross-cutting）多条时间线并行制造张力",
      "低饱和度冷色调，蓝灰为主，情感时刻注入暖色",
    ],
    visualRefs: [
      { label: "盗梦空间 · 旋转走廊", placeholder: true },
      { label: "星际穿越 · 黑洞与玉米地", placeholder: true },
      { label: "奥本海默 · 演讲厅", placeholder: true },
    ],
    language: {
      composition: {
        label: "构图",
        description: "严格对称构图，中心透视，几何形状（圆、直线、三角）主导画面。IMAX 画幅充分利用垂直空间，人物在宏大建筑或自然空间中显得渺小。低角度仰拍让人物和建筑显得有压迫感。构图是理性的、精确的，像建筑图纸。",
        prompt: "strictly symmetrical composition, central perspective, geometric shapes (circles, lines, triangles) dominating frame, IMAX aspect ratio utilizing vertical space, human figure dwarfed by monumental architecture or nature, low-angle shots making figures and architecture oppressive, rational precise composition like architectural blueprint",
      },
      lens: {
        label: "焦段",
        description: "IMAX 70mm 摄影机是核心工具。广角 24mm-35mm 用于建立宏大场面和空间感。长焦压缩用于人物对话和情感特写。手持摄影用于紧张混乱场景（敦刻尔克海滩）。大光圈镜头用于暗光场景和夜景。焦段选择服务于空间感和真实感。",
        prompt: "IMAX 70mm camera as core tool, wide angle 24mm-35mm for monumental scenes and spatial sense, telephoto compression for dialogue and emotional close-ups, handheld for tense chaotic scenes (Dunkirk beach), fast lenses for low-light and night scenes, focal length serving spatial realism",
      },
      depthOfField: {
        label: "景深",
        description: "深景深为主，前后景都清晰，让观众看到整个空间的秩序和结构——这是诺兰理性视角的体现。IMAX 的大景深让环境和人物同样重要。关键情感时刻才用浅景深聚焦人物面部，制造情感冲击。焦点转移是精确的叙事工具。",
        prompt: "deep depth of field dominant, foreground and background both sharp revealing spatial order and structure — embodiment of Nolan's rational perspective, IMAX deep DOF making environment and character equally important, shallow DOF only at key emotional moments focusing on face for impact, precise focus pull as narrative tool",
      },
      cameraHeight: {
        label: "摄影机高度",
        description: "大量低角度仰拍，让人物、建筑和机械显得宏大、有力量、有压迫感——这是诺兰表达'崇高感'的核心手法。上帝视角俯拍展示空间结构、动作场面和人类的渺小。平视用于对话和理性思考场景。IMAX 垂直构图利用高度表达权力和命运。",
        prompt: "frequent low-angle shots making figures, architecture and machinery monumental, powerful, oppressive — core technique for expressing 'sublime', god's-eye overhead showing spatial structure, action and human smallness, eye-level for dialogue and rational thought, IMAX vertical composition using height to express power and fate",
      },
      cameraMovement: {
        label: "摄影机运动",
        description: "推轨镜头（dolly）为主，运动平稳、精确、有目的——像精密仪器。缓慢推进是标志性手法，从远景匀速推到特写，制造紧张和压迫感。手持摄影用于混乱和战斗场景，与平稳镜头形成对比。旋转镜头表现迷失和眩晕（盗梦空间）。运动从不随意，每一次移动都在推进叙事或情绪。",
        prompt: "dolly shots dominant, movement steady, precise, purposeful — like precision instrument, signature slow push-in from wide to close-up creating tension and oppression, handheld for chaos and battle contrasting with steady shots, rotating shots for disorientation and vertigo (Inception), movement never arbitrary, every move advancing narrative or emotion",
      },
      blocking: {
        label: "人物调度",
        description: "人物位置经过几何计算，经常对称分布。两人对话时面对面或并排，距离表达权力关系。群体场景排列成几何图形（半圆、直线、三角），像仪式或会议。人物运动轨迹直线、有目的，不随意。空间关系表达权力结构和命运——人物在空间中的位置就是他们在故事中的位置。",
        prompt: "geometrically calculated character positions, often symmetrical distribution, two characters face-to-face or side-by-side in dialogue, distance expressing power relationship, group scenes arranged in geometric formations (semicircle, line, triangle) like ritual or meeting, linear purposeful character movement never arbitrary, spatial relationships expressing power structure and fate — character's position in space is their position in story",
      },
      lighting: {
        label: "光线",
        description: "自然光和实用光源为主，拒绝影棚布光感。硬光、高对比、阴影锐利——这是诺兰冷峻理性的视觉基础。逆光勾勒人物和建筑轮廓。暗光场景用大光圈和实用光源（台灯、烛光、火光）。火焰和爆炸的暖光与整体冷调形成强烈对比。光线是戏剧性的，不是装饰性的。",
        prompt: "natural and practical lighting dominant, rejecting studio lighting feel, hard light, high contrast, sharp shadows — foundation of Nolan's cold rational visual base, backlight outlining figures and architecture, low-light scenes using fast lenses and practical sources (lamps, candlelight, firelight), warm light of flame and explosion contrasting strongly with overall cold tone, light dramatic not decorative",
      },
      color: {
        label: "色彩",
        description: "整体低饱和、冷峻，蓝灰为主色调——这是诺兰的标志性色彩（蝙蝠侠的哥谭、盗梦空间的梦境、信条的未来）。暖色调用于回忆、情感和希望时刻（星际穿越的玉米地和书房、奥本海默的火焰）。黑白用于历史和客观视角（奥本海默的听证场景）。色彩是象征性的，不是装饰性的——色彩变化本身就是叙事信号。IMAX 色彩还原精确但克制。",
        prompt: "overall low-saturation cold palette, blue-grey dominant — Nolan's signature color (Gotham in Batman, dreams in Inception, future in Tenet), warm tones for memory, emotion and hope (cornfield and study in Interstellar, fire in Oppenheimer), black-and-white for history and objective perspective (hearing scenes in Oppenheimer), color symbolic not decorative — color change itself as narrative signal, IMAX color reproduction precise but restrained",
      },
      productionDesign: {
        label: "美术",
        description: "宏大、对称、几何化的建筑空间——走廊、大厅、迷宫、会议室、飞船。实际搭建的场景是诺兰的标志：盗梦空间的旋转走廊、星际穿越的真实飞船内部、信条的真实飞机炸毁。历史精确性（奥本海默的时代细节）。空间本身成为角色，压迫或引导人物。最少绿幕，最多实景和真实特效。美术是理性的、功能性的，同时具有崇高感。",
        prompt: "monumental symmetrical geometric architectural spaces — corridors, halls, mazes, boardrooms, spacecraft, practically built sets as Nolan signature: rotating corridor in Inception, real spacecraft interior in Interstellar, real plane blown up in Tenet, historical precision (Oppenheimer period details), space itself as character oppressing or guiding figures, minimal green screen, maximum practical locations and real effects, production design rational, functional, yet sublime",
      },
      editingRhythm: {
        label: "剪辑节奏",
        description: "交叉剪辑（cross-cutting）是诺兰的标志——多条时间线并行剪辑，在高潮处汇合，制造累积的张力（盗梦空间的多层梦境同步、敦刻尔克的陆海空三线、星际穿越的地球与太空）。剪辑点精确到帧，由音乐节奏决定。长镜头与快速剪辑交替。非线性时间线的拼接是叙事的核心。动作场面快速剪辑但空间清晰。情感场景用长镜头让情绪沉淀。",
        prompt: "cross-cutting as Nolan's signature — multiple timelines edited in parallel, converging at climax creating cumulative tension (multi-layer dream sync in Inception, land-sea-air three lines in Dunkirk, Earth and space in Interstellar), edit points frame-precise determined by music rhythm, long takes alternating with rapid editing, non-linear timeline assembly as core of narrative, action scenes rapid editing but spatially clear, emotional scenes using long takes letting emotion settle",
      },
      emotionalRhythm: {
        label: "情绪节奏",
        description: "情绪被理性压制，通过音乐、画面和时间结构累积——诺兰的人物经常是克制的，表情不多，但观众能感受到巨大的情感暗流。高潮时刻用宏大场面和音乐放大，而不是演员的爆发表演（星际穿越的书架场景、奥本海默的演讲场景）。时间感是情绪的核心——等待、失去、逆转、循环。观众的情绪是被'设计'的，不是被简单感染的——诺兰让你在理解结构的同时感受到情感冲击。",
        prompt: "emotion suppressed by rationality, accumulating through music, imagery and temporal structure — Nolan's characters often restrained, minimal expression, but audience feels immense emotional undercurrent, climax amplified through monumental scenes and music rather than actor's explosive performance (bookshelf scene in Interstellar, speech scene in Oppenheimer), sense of time as core of emotion — waiting, loss, reversal, loop, audience emotion 'designed' not simply infected — Nolan makes you feel emotional impact while understanding structure",
      },
      narrativeStyle: {
        label: "叙事方式",
        description: "非线性叙事是诺兰的核心——时间线交错、倒叙、多层梦境、时间逆转。智力谜题式结构（记忆碎片的倒叙拼图、盗梦空间的梦境层级、信条的时间逆转）。主题宏大：时间、记忆、身份、牺牲、人类命运、爱与理性的冲突。信息控制精确，观众逐步拼凑真相。旁白偶尔使用（盗梦空间的规则解释），更多通过画面和结构叙事。不提供简单的情感出口，留下思考空间——诺兰的电影需要观众主动参与解谜。",
        prompt: "non-linear narrative as Nolan's core — interleaved timelines, reverse chronology, multi-layer dreams, time inversion, intellectual puzzle structure (reverse puzzle in Memento, dream hierarchy in Inception, time reversal in Tenet), grand themes: time, memory, identity, sacrifice, human destiny, conflict between love and rationality, precise information control, audience gradually piecing together truth, occasional voiceover (rule explanation in Inception), mostly storytelling through imagery and structure, no simple emotional closure, leaving space for thought — Nolan's films require audience active participation in solving the puzzle",
      },
    },
  },
];

/**
 * 根据 ID 获取导演
 */
export function getDirectorById(id) {
  return directors.find((d) => d.id === id);
}

/**
 * 搜索导演（名称中英文）
 */
export function searchDirectors(query) {
  if (!query || !query.trim()) return directors;
  const q = query.toLowerCase().trim();
  return directors.filter(
    (d) =>
      d.name.toLowerCase().includes(q) ||
      d.nameEn.toLowerCase().includes(q) ||
      d.keywords.some((k) => k.toLowerCase().includes(q)),
  );
}

/**
 * 创建自定义导演（用户手动输入名字）
 * 基于通用电影语言模板，后续可由 AI 补充
 */
export function createCustomDirector(name) {
  return {
    id: `custom-${Date.now()}`,
    name,
    nameEn: name,
    era: "自定义",
    intro: `自定义导演模式：${name}。AI 将基于该导演的公开作品风格进行语言分析和重译。`,
    keywords: ["自定义", "AI 分析", name],
    characteristics: [
      "AI 将基于公开可获取的作品信息分析风格",
      "构图、镜头、调度等维度由 AI 实时推断",
      "建议配合具体作品参考使用",
    ],
    visualRefs: [{ label: "等待上传参考图", placeholder: true }],
    isCustom: true,
    language: generateGenericLanguage(name),
  };
}

function generateGenericLanguage(name) {
  const dimensions = [
    ["composition", "构图", "AI 将分析该导演的构图偏好：对称性、景别选择、画面分割方式、人物在画面中的位置关系。"],
    ["lens", "焦段", "AI 将推断该导演偏爱的焦段范围：广角/标准/长焦，以及焦段选择与叙事的关系。"],
    ["depthOfField", "景深", "AI 将分析景深使用习惯：深景深/浅景深，焦点选择如何引导注意力和表达心理距离。"],
    ["cameraHeight", "摄影机高度", "AI 将推断摄影机高度偏好：平视/仰拍/俯拍，高度如何表达权力关系和观众视角。"],
    ["cameraMovement", "摄影机运动", "AI 将分析运动风格：固定/手持/推轨/斯坦尼康，运动的速度、方向和目的性。"],
    ["blocking", "人物调度", "AI 将分析人物在空间中的调度方式：运动轨迹、群体排列、人物间距离和方向。"],
    ["lighting", "光线", "AI 将分析光线风格：光源类型、光质软硬、明暗对比、光线方向和戏剧性。"],
    ["color", "色彩", "AI 将分析色彩 palette：主色调、饱和度、色彩象征、色彩与情绪的关系。"],
    ["productionDesign", "美术", "AI 将分析美术风格：空间选择、道具、布景细节、时代感和空间叙事。"],
    ["editingRhythm", "剪辑节奏", "AI 将分析剪辑节奏：镜头时长、剪辑频率、转场方式、节奏与情绪的关系。"],
    ["emotionalRhythm", "情绪节奏", "AI 将分析情绪表达：情绪累积方式、高潮处理、克制与爆发、余韵和留白。"],
    ["narrativeStyle", "叙事方式", "AI 将分析叙事结构：线性/非线性、视角选择、信息控制、主题和叙事策略。"],
  ];
  const lang = {};
  dimensions.forEach(([id, label, description]) => {
    lang[id] = {
      label,
      description,
      prompt: `[${name} style] AI-analyzed ${label}: ${description}`,
    };
  });
  return lang;
}

/**
 * 12 个维度的元数据（用于 UI 渲染）
 */
export const directorDimensions = [
  { id: "composition", label: "构图", labelEn: "Composition", num: "01" },
  { id: "lens", label: "焦段", labelEn: "Lens", num: "02" },
  { id: "depthOfField", label: "景深", labelEn: "Depth of Field", num: "03" },
  { id: "cameraHeight", label: "摄影机高度", labelEn: "Camera Height", num: "04" },
  { id: "cameraMovement", label: "摄影机运动", labelEn: "Camera Movement", num: "05" },
  { id: "blocking", label: "人物调度", labelEn: "Blocking", num: "06" },
  { id: "lighting", label: "光线", labelEn: "Lighting", num: "07" },
  { id: "color", label: "色彩", labelEn: "Color", num: "08" },
  { id: "productionDesign", label: "美术", labelEn: "Production Design", num: "09" },
  { id: "editingRhythm", label: "剪辑节奏", labelEn: "Editing Rhythm", num: "10" },
  { id: "emotionalRhythm", label: "情绪节奏", labelEn: "Emotional Rhythm", num: "11" },
  { id: "narrativeStyle", label: "叙事方式", labelEn: "Narrative Style", num: "12" },
];
