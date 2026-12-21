/* ==========================================================================
   F1 2026 · 数据层
   车队 / 车手 / 赛车涂装 / 2026 技术规则常量
   数据来源：2026 赛季正式成绩名单与 FIA 2026 技术规则（ Sporting B / Technical C ）
   ========================================================================== */

const F1 = (() => {

  /* ---------- 2026 赛季 11 支车队 / 22 名正式车手 ---------- */
  const TEAMS = [
    {
      id: 'mclaren', name: '迈凯伦', nameEn: 'McLaren Mastercard F1 Team', short: 'McLaren', shortCn: '迈凯伦',
      engine: 'Mercedes', engineCn: '梅赛德斯',
      color: '#FF8000', color2: '#0A1E2E', accent: '#FFFFFF',
      drivers: [
        { num: 1,  name: '兰多·诺里斯',       nameEn: 'Lando Norris',        abbr: 'NOR', nat: '英国',   skill: 0.997 },
        { num: 81, name: '奥斯卡·皮亚斯特里', nameEn: 'Oscar Piastri',       abbr: 'PIA', nat: '澳大利亚', skill: 0.996 }
      ]
    },
    {
      id: 'mercedes', name: '梅赛德斯', nameEn: 'Mercedes-AMG Petronas F1 Team', short: 'Mercedes', shortCn: '梅赛德斯',
      engine: 'Mercedes', engineCn: '梅赛德斯',
      color: '#00D2BE', color2: '#1E1E1E', accent: '#C8C8C8',
      drivers: [
        { num: 12, name: '基米·安东内利',   nameEn: 'Kimi Antonelli',      abbr: 'ANT', nat: '意大利', skill: 0.998 },
        { num: 63, name: '乔治·拉塞尔',     nameEn: 'George Russell',      abbr: 'RUS', nat: '英国',   skill: 0.995 }
      ]
    },
    {
      id: 'ferrari', name: '法拉利', nameEn: 'Scuderia Ferrari HP', short: 'Ferrari', shortCn: '法拉利',
      engine: 'Ferrari', engineCn: '法拉利',
      color: '#FF2800', color2: '#151515', accent: '#F5F5F5',
      drivers: [
        { num: 16, name: '夏尔·勒克莱尔', nameEn: 'Charles Leclerc', abbr: 'LEC', nat: '摩纳哥', skill: 0.995 },
        { num: 44, name: '刘易斯·汉密尔顿', nameEn: 'Lewis Hamilton',  abbr: 'HAM', nat: '英国',   skill: 0.994 }
      ]
    },
    {
      id: 'redbull', name: '红牛', nameEn: 'Oracle Red Bull Racing', short: 'Red Bull', shortCn: '红牛',
      engine: 'RedBull-Ford', engineCn: '红牛-福特',
      color: '#1E41FF', color2: '#0B1E3D', accent: '#FFEB00',
      drivers: [
        { num: 3, name: '马克斯·维斯塔潘', nameEn: 'Max Verstappen', abbr: 'VER', nat: '荷兰',   skill: 0.999 },
        { num: 6, name: '伊萨克·哈贾尔',   nameEn: 'Isack Hadjar',    abbr: 'HAD', nat: '法国',   skill: 0.981 }
      ]
    },
    {
      id: 'williams', name: '威廉姆斯', nameEn: 'Atlassian Williams Racing', short: 'Williams', shortCn: '威廉姆斯',
      engine: 'Mercedes', engineCn: '梅赛德斯',
      color: '#005AFF', color2: '#001E4D', accent: '#FFFFFF',
      drivers: [
        { num: 23, name: '亚历山大·阿尔本', nameEn: 'Alexander Albon', abbr: 'ALB', nat: '泰国',   skill: 0.968 },
        { num: 55, name: '卡洛斯·塞恩斯',   nameEn: 'Carlos Sainz',    abbr: 'SAI', nat: '西班牙', skill: 0.972 }
      ]
    },
    {
      id: 'aston', name: '阿斯顿·马丁', nameEn: 'Aston Martin Aramco F1 Team', short: 'Aston Martin', shortCn: '阿斯顿马丁',
      engine: 'Honda', engineCn: '本田',
      color: '#006F62', color2: '#0C1B18', accent: '#B7FDFF',
      drivers: [
        { num: 14, name: '费尔南多·阿隆索', nameEn: 'Fernando Alonso', abbr: 'ALO', nat: '西班牙', skill: 0.972 },
        { num: 18, name: '兰斯·斯托尔',     nameEn: 'Lance Stroll',    abbr: 'STR', nat: '加拿大', skill: 0.955 }
      ]
    },
    {
      id: 'alpine', name: '阿尔派', nameEn: 'BWT Alpine F1 Team', short: 'Alpine', shortCn: '阿尔派',
      engine: 'Mercedes', engineCn: '梅赛德斯',
      color: '#FF87BC', color2: '#0090FF', accent: '#FFFFFF',
      drivers: [
        { num: 10, name: '皮埃尔·加斯利',   nameEn: 'Pierre Gasly',      abbr: 'GAS', nat: '法国',   skill: 0.966 },
        { num: 43, name: '弗兰科·科拉平托', nameEn: 'Franco Colapinto',  abbr: 'COL', nat: '阿根廷', skill: 0.960 }
      ]
    },
    {
      id: 'racingbulls', name: 'Racing Bulls', nameEn: 'Visa Cash App Racing Bulls', short: 'Racing Bulls', shortCn: 'Racing Bulls',
      engine: 'RedBull-Ford', engineCn: '红牛-福特',
      color: '#F2F2F2', color2: '#1E41FF', accent: '#E10600',
      drivers: [
        { num: 30, name: '利亚姆·劳森',     nameEn: 'Liam Lawson',     abbr: 'LAW', nat: '新西兰', skill: 0.958 },
        { num: 41, name: '阿维德·林德布拉德', nameEn: 'Arvid Lindblad', abbr: 'LIN', nat: '英国',   skill: 0.957 }
      ]
    },
    {
      id: 'haas', name: '哈斯', nameEn: 'TGR Haas F1 Team', short: 'Haas', shortCn: '哈斯',
      engine: 'Ferrari', engineCn: '法拉利',
      color: '#B6BABD', color2: '#1E1E1E', accent: '#E10600',
      drivers: [
        { num: 31, name: '埃斯特班·奥康',   nameEn: 'Esteban Ocon',     abbr: 'OCO', nat: '法国',   skill: 0.951 },
        { num: 87, name: '奥利弗·贝尔曼',   nameEn: 'Oliver Bearman',  abbr: 'BEA', nat: '英国',   skill: 0.959 }
      ]
    },
    {
      id: 'audi', name: '奥迪', nameEn: 'Revolut Audi F1 Team', short: 'Audi', shortCn: '奥迪',
      engine: 'Audi', engineCn: '奥迪',
      color: '#F50537', color2: '#101010', accent: '#B0B0B0',
      drivers: [
        { num: 27, name: '尼科·许尔肯柏格', nameEn: 'Nico Hülkenberg', abbr: 'HUL', nat: '德国',   skill: 0.956 },
        { num: 5,  name: '加布里埃尔·博托莱托', nameEn: 'Gabriel Bortoleto', abbr: 'BOR', nat: '巴西', skill: 0.950 }
      ]
    },
    {
      id: 'cadillac', name: '凯迪拉克', nameEn: 'Cadillac Formula 1 Team', short: 'Cadillac', shortCn: '凯迪拉克',
      engine: 'Ferrari', engineCn: '法拉利',
      color: '#1B2A4A', color2: '#0A0F1C', accent: '#3B82F6',
      drivers: [
        { num: 11, name: '塞尔希奥·佩雷斯', nameEn: 'Sergio Pérez',  abbr: 'PER', nat: '墨西哥', skill: 0.949 },
        { num: 77, name: '瓦尔特里·博塔斯', nameEn: 'Valtteri Bottas', abbr: 'BOT', nat: '芬兰',   skill: 0.947 }
      ]
    }
  ];

  /* ---------- 轮胎配方（2026：倍耐力 C1–C5，每站选 3 种） ---------- */
  /* km = 该配方的设计寿命里程（公里）。轮胎寿命本质是里程概念：
     在约 5.5 km 的典型赛道上，软胎 ≈ 12 圈、中性胎 ≈ 20 圈、硬胎 ≈ 30 圈，
     再乘以赛道自身的退化系数 deg（低退化赛道胎更耐用，高退化赛道磨损更快）。 */
  const COMPOUNDS = {
    soft:   { id: 'soft',   cn: '软胎', en: 'Soft',   code: 'C5', band: '#E01B24', grip: 1.900, life: 0.62, km: 65,  temp: 104 },
    medium: { id: 'medium', cn: '中性胎', en: 'Medium', code: 'C3', band: '#F2C300', grip: 1.850, life: 1.00, km: 109, temp: 92 },
    hard:   { id: 'hard',   cn: '硬胎', en: 'Hard',   code: 'C1', band: '#EDEDED', grip: 1.790, life: 1.55, km: 164, temp: 78 },
    inter:  { id: 'inter',  cn: '半湿地胎', en: 'Inter', code: 'I', band: '#43B02A', grip: 1.680, life: 0.85, km: 95,  temp: 62 },
    wet:    { id: 'wet',    cn: '全湿地胎', en: 'Wet',  code: 'W', band: '#2F6FD0', grip: 1.520, life: 1.20, km: 130, temp: 48 }
  };

  /* ---------- 2026 技术规则常量（Technical C / Sporting B） ---------- */
  const RULES = {
    minWeightKg: 768,          // 含标称轮胎质量的最低车重（726 + 轮胎 46，规则 C4.1）
    carWeightKg: 798,          // 实际模拟车重（含车手）
    wheelbase: 3.40,           // m，轴距上限 3400mm
    carWidth: 1.90,            // m，车宽上限 1900mm
    powerICE: 400e3,           // W，内燃机约 400 kW
    powerMUK: 350e3,           // W，MGU-K 350 kW
    batteryWindow: 4.0,        // MJ，赛道上电量窗口 ±4MJ
    harvestPerLap: 8.5,        // MJ，每圈最大回收
    overtakeBonus: 0.5,        // MJ，超车模式额外电量
    detectGap: 1.0,            // s，Detection Gap（官方通俗口径 1 秒）
    overtakeFullPowerKmh: 337.5, // 超车模式下 350kW 可维持到 337.5 km/h
    overtakeZeroKmh: 355,      // 355 km/h 归零
    normalFullPowerKmh: 290,   // 常规 350kW 维持到 290 km/h
    normalZeroKmh: 345,        // 345 km/h 归零
    revLimit: 15000,           // rpm
    gears: 8,
    points: [25, 18, 15, 12, 10, 8, 6, 4, 2, 1],   // 正赛
    sprintPoints: [8, 7, 6, 5, 4, 3, 2, 1],        // 冲刺赛
    // 排位赛：22 → 16 → 10
    q1Elim: 6, q2Elim: 6, q1Min: 18, q2Min: 15, q3Min: 13,
    twoCompoundRule: true,     // 干地正赛必须使用至少两种不同干胎配方
    twoCompoundPenalty: 5,     // 违规罚时 5 秒
    // 2026 补充规则
    maxCompoundTypes: 3,       // 每站最多使用 3 种轮胎配方（倍耐力 C1-C5 中选三）
    fuelMaxKg: 110,            // 最大燃油重量 kg（起跑上限）
    fuelPerLapKg: 2.6,         // 每圈燃油消耗基准 kg（随圈数递减）
    fuelRefuelRate: 8.0,       // 进站加油速率 kg/s（受 FIA 流量限制）
    jumpStartPenalty: 10,      // 抢跑罚时 10 秒
    pitUnderFlagBlock: true,   // 红旗/黄旗期间禁止进站（2026 FIA 规则）
    scPitSpeed: 80,            // 安全车下进站限速 km/h
    stopGoMin: 1.2             // 停站最短时长（秒，规则允许最快换胎约 2.4s，含加油）
  };

  /* ---------- 赛道元数据（真实长度 / 圈数） ----------
     几何数据由 f1tenth 真实赛道地图解析（tracks/*.yaml），此处为官方公布数据 */
  const CIRCUITS = {
    melbourne:   { id:'melbourne',   name:'墨尔本·阿尔伯特公园', nameEn:'Albert Park Grand Prix Circuit', country:'澳大利亚', flag:'🇦🇺', length:5278, laps:58, city:'墨尔本',  year:2026 , deg:1.0 },
    sakhir:     { id:'sakhir',     name:'巴林国际赛道',       nameEn:'Bahrain International Circuit', country:'巴林', flag:'🇧🇭', length:5412, laps:57, city:'萨基尔', year:2026 , deg:1.25 },
    shanghai:   { id:'shanghai',   name:'上海国际赛车场',     nameEn:'Shanghai International Circuit', country:'中国', flag:'🇨🇳', length:5451, laps:56, city:'上海',  year:2026 , deg:1.0 },
    silverstone:{ id:'silverstone',name:'银石赛道',           nameEn:'Silverstone Circuit', country:'英国', flag:'🇬🇧', length:5891, laps:52, city:'银石',  year:2026 , deg:0.85 },
    spa:        { id:'spa',        name:'斯帕-弗朗科尔尚',    nameEn:'Circuit de Spa-Francorchamps', country:'比利时', flag:'🇧🇪', length:7004, laps:44, city:'斯帕', year:2026 , deg:0.8 },
    monza:      { id:'monza',      name:'蒙扎',               nameEn:'Autodromo Nazionale Monza', country:'意大利', flag:'🇮🇹', length:5793, laps:53, city:'蒙扎', year:2026 , deg:0.8 },
    budapest:   { id:'budapest',   name:'匈牙利赛道',         nameEn:'Hungaroring', country:'匈牙利', flag:'🇭🇺', length:4381, laps:70, city:'布达佩斯', year:2026 , deg:1.0 },
    catalunya:  { id:'catalunya',  name:'加泰罗尼亚',         nameEn:'Circuit de Barcelona-Catalunya', country:'西班牙', flag:'🇪🇸', length:4657, laps:66, city:'巴塞罗那', year:2026 , deg:1.25 },
    zandvoort:  { id:'zandvoort',  name:'赞德沃特',           nameEn:'Circuit Zandvoort', country:'荷兰', flag:'🇳🇱', length:4259, laps:72, city:'赞德沃特', year:2026 , deg:1.05 },
    montreal:   { id:'montreal',   name:'蒙特利尔',           nameEn:'Circuit Gilles-Villeneuve', country:'加拿大', flag:'🇨🇦', length:4361, laps:70, city:'蒙特利尔', year:2026 , deg:1.15 },
    saopaulo:   { id:'saopaulo',   name:'圣保罗·因特拉多斯', nameEn:'Autodromo Jose Carlos Pace', country:'巴西', flag:'🇧🇷', length:4309, laps:71, city:'圣保罗', year:2026 , deg:1.0 },
    yasmarina:  { id:'yasmarina',  name:'亚斯码头',           nameEn:'Yas Marina Circuit', country:'阿联酋', flag:'🇦🇪', length:5281, laps:58, city:'阿布扎比', year:2026 , deg:1.25 },
    austin:     { id:'austin',     name:'奥斯汀',             nameEn:'Circuit of the Americas', country:'美国', flag:'🇺🇸', length:5513, laps:56, city:'奥斯汀', year:2026 , deg:1.2 },
    mexicocity: { id:'mexicocity', name:'墨西哥城',           nameEn:'Autodromo Hermanos Rodriguez', country:'墨西哥', flag:'🇲🇽', length:4304, laps:71, city:'墨西哥城', year:2026 , deg:0.95 },
    nuerburgring:{id:'nuerburgring',name:'纽博格林',         nameEn:'Nürburgring', country:'德国', flag:'🇩🇪', length:4308, laps:73, city:'纽博格林', year:2026 , deg:0.9 },
    spielberg:  { id:'spielberg',  name:'施皮尔贝格',         nameEn:'Red Bull Ring', country:'奥地利', flag:'🇦🇹', length:4318, laps:71, city:'施皮尔贝格', year:2026 , deg:1.0 },
    hockenheim: { id:'hockenheim', name:'霍肯海姆',           nameEn:'Hockenheimring', country:'德国', flag:'🇩🇪', length:4574, laps:66, city:'霍肯海姆', year:2026 , deg:1.0 },
    sepang:     { id:'sepang',     name:'雪邦',               nameEn:'Sepang International Circuit', country:'马来西亚', flag:'🇲🇾', length:5543, laps:55, city:'雪邦', year:2026 , deg:1.05 },
    brandshatch:{ id:'brandshatch',name:'布兰兹哈奇',         nameEn:'Brands Hatch', country:'英国', flag:'🇬🇧', length:4207, laps:71, city:'肯特', year:2026 , deg:1.05 },
    sochi:      { id:'sochi',      name:'索契',               nameEn:'Sochi Autodrom', country:'俄罗斯', flag:'🇷🇺', length:5418, laps:55, city:'索契', year:2026 , deg:1.0 },
    oschersleben:{id:'oschersleben',name:'奥斯切尔斯莱本',  nameEn:'Oschersleben', country:'德国', flag:'🇩🇪', length:3794, laps:78, city:'奥斯切尔斯莱本', year:2026 , deg:1.05 },
    moscow:     { id:'moscow',     name:'莫斯科赛道',         nameEn:'Moscow Raceway', country:'俄罗斯', flag:'🇷🇺', length:4163, laps:72, city:'莫斯科', year:2026 , deg:1.0 },
    ims:        { id:'ims',        name:'印第安纳波利斯',     nameEn:'Indianapolis Motor Speedway', country:'美国', flag:'🇺🇸', length:4016, laps:80, city:'印第安纳波利斯', year:2026 , deg:0.95 }
  };

  /* ---------- 天气预报（各站真实气候倾向，用于随机天气） ----------
     w: [干地权重, 小雨权重, 大雨权重] —— 沙漠站几乎不下雨，雨林站雨季概率高 */
  const WEATHER_BIAS = {
    sakhir:      { w: [0.97, 0.03, 0.00], label: '高温干燥' },
    yasmarina:   { w: [0.99, 0.01, 0.00], label: '沙漠晴朗' },
    shanghai:    { w: [0.55, 0.30, 0.15], label: '梅雨季' },
    monza:       { w: [0.72, 0.22, 0.06], label: '夏季阵雨' },
    spa:         { w: [0.45, 0.33, 0.22], label: '阿登森林多雨' },
    silverstone: { w: [0.55, 0.28, 0.17], label: '英伦多雨' },
    catalunya:   { w: [0.88, 0.10, 0.02], label: '地中海晴热' },
    montreal:    { w: [0.70, 0.22, 0.08], label: '秋季多变' },
    saopaulo:    { w: [0.72, 0.24, 0.04], label: '圣保罗夏季' },
    austin:      { w: [0.60, 0.26, 0.14], label: '得州雷暴' }
  };

  /* 玩家可选赛道（按 2026 赛历 + 经典赛道） */
  const TRACK_ORDER = ['shanghai','melbourne','sakhir','monza','spa','silverstone','budapest','catalunya','zandvoort','montreal','saopaulo','yasmarina','austin','mexicocity','nuerburgring','spielberg','hockenheim','sepang','brandshatch','sochi','oschersleben','moscow','ims'];

  /* ---------- 圈速参考（AI 基准，km/h） ---------- */
  const AVERAGE_SPEED = 190;

  return { TEAMS, COMPOUNDS, RULES, CIRCUITS, TRACK_ORDER, AVERAGE_SPEED, WEATHER_BIAS };
})();
