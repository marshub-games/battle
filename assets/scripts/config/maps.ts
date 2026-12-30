type CoverKind = 'tree' | 'pine' | 'rock' | 'wall';
export type Cover = readonly [kind: CoverKind, x: number, width: number, height: number];
export type MapPosition = readonly [name: string, x: number];

interface MapDefinition {
    id: string;
    name: string;
    subtitle: string;
    points: readonly (readonly [number, number])[];
    caves: readonly (readonly [number, number, number, number])[];
    cover: readonly Cover[];
    masonry?: readonly (readonly [x: number, width: number, depth: number])[];
    /** Authored landing shelves, kept stable when the surrounding terrain varies. */
    positions: readonly MapPosition[];
    layouts: readonly { name: string; spawns: readonly [number, number] }[];
    roughness: number;
    palette: readonly [number, number, number, number, number, number];
    backdrop: readonly [string, string, string, string, string];
    sky: string;
}

export const MAPS = [
    {
        id: 'valley', name: 'Mint Valley', subtitle: 'Ridge shots · Hillside cover · Valley skirmishes',
        points: [[0,390],[300,440],[660,440],[760,560],[940,560],[1040,720],[1200,720],[1450,800],[1750,800],[2000,720],[2160,720],[2260,560],[2440,560],[2540,440],[2900,440],[3200,390]],
        caves: [[1320,980,170,68],[1880,980,170,68]],
        cover: [['tree',210,112,150],['tree',710,76,106],['rock',980,68,58],['rock',1450,90,64],['rock',2220,68,58],['tree',2490,76,106],['tree',2990,112,150]],
        positions: [['West Ridge',520],['West Slope',840],['West Pass',1120],['Valley Floor',1600],['East Pass',2080],['East Slope',2360],['East Ridge',2680]],
        layouts: [{ name: 'Ridge Snipers', spawns: [520,2680] },{ name: 'Hillside Clash', spawns: [840,2360] },{ name: 'Close Quarters', spawns: [1120,2080] }],
        roughness: 18,
        palette: [121,213,92,155,135,190], backdrop: ['#65d5ee','#d8f3dd','#a8cdef','#83b8e8','#68acd5'], sky: '#ffffff',
    },
    {
        id: 'mesa', name: 'Sunset Mesa', subtitle: 'Three tiers · High ground · Isolated mesa',
        points: [[0,820],[240,820],[300,340],[650,340],[710,500],[950,500],[1010,660],[1200,660],[1290,1120],[1450,1120],[1510,500],[1690,500],[1750,1120],[1910,1120],[2000,660],[2190,660],[2250,500],[2490,500],[2550,340],[2900,340],[2960,820],[3200,820]],
        caves: [[820,760,120,78],[1600,790,65,150],[2380,760,120,78]],
        cover: [['rock',220,100,130],['rock',680,64,75],['rock',970,58,56],['rock',2230,58,56],['rock',2520,64,75],['rock',2980,100,130]],
        positions: [['West Lookout',460],['West Terrace',820],['West Gorge',1100],['Lone Mesa',1600],['East Gorge',2100],['East Terrace',2380],['East Lookout',2740]],
        layouts: [{ name: 'Twin Peaks', spawns: [460,2740] },{ name: 'Uphill Assault', spawns: [820,2740] },{ name: 'High Ground', spawns: [460,2380] },{ name: 'Gorge Clash', spawns: [1100,2100] }],
        roughness: 8,
        palette: [247,183,93,191,104,79], backdrop: ['#ee957d','#ffe0a4','#d99b9a','#b97987','#97657c'], sky: '#ffd5e2',
    },
    {
        id: 'dunes', name: 'Rolling Dunes', subtitle: 'Sand ridges · Hidden slopes · Open skies',
        points: [[0,680],[220,490],[380,490],[510,720],[730,720],[870,520],[1090,520],[1160,680],[1320,680],[1480,455],[1720,455],[1880,680],[2040,680],[2110,520],[2330,520],[2470,720],[2690,720],[2820,490],[2980,490],[3200,680]],
        caves: [],
        cover: [['rock',410,65,36],['rock',795,60,40],['rock',2405,60,40],['rock',2790,65,36]],
        positions: [['West Lee',620],['West Dune',980],['West Hollow',1240],['Great Dune',1600],['East Hollow',1960],['East Dune',2220],['East Lee',2580]],
        layouts: [{ name: 'Lob Shots', spawns: [620,2580] },{ name: 'Dune Duel', spawns: [980,2220] },{ name: 'Over the Dunes', spawns: [1240,1960] }],
        roughness: 22,
        palette: [252,223,128,218,164,101], backdrop: ['#80d9e5','#fff0bb','#ead7a4','#d9b67e','#c99a63'], sky: '#fff1cb',
    },
    {
        id: 'forest', name: 'Pine Forest', subtitle: 'Clearings · Central hill · Treetop cover',
        points: [[0,620],[220,620],[380,640],[720,640],[800,600],[1040,600],[1140,700],[1300,700],[1440,470],[1760,470],[1900,700],[2060,700],[2160,600],[2400,600],[2480,640],[2820,640],[2980,620],[3200,620]],
        caves: [[920,805,145,70],[1600,665,130,84],[2280,805,145,70]],
        cover: [['pine',250,100,200],['pine',385,64,130],['pine',750,72,168],['pine',1080,64,128],['pine',1380,88,194],['pine',1485,82,185],['pine',1715,82,185],['pine',1820,88,194],['pine',2120,64,128],['pine',2450,72,168],['pine',2815,64,130],['pine',2950,100,200]],
        positions: [['West Edge',560],['West Clearing',920],['West Gully',1220],['Pine Hill',1600],['East Gully',1980],['East Clearing',2280],['East Edge',2640]],
        layouts: [{ name: 'Forest Snipers', spawns: [560,2640] },{ name: 'Clearing Clash', spawns: [920,2280] },{ name: 'Hill Control', spawns: [1220,1980] }],
        roughness: 14,
        palette: [85,183,117,102,133,117], backdrop: ['#7eb9ad','#d2edcc','#9cbeb1','#6d9c92','#477c74'], sky: '#d1f6ed',
    },
    {
        id: 'forts', name: 'Twin Forts', subtitle: 'Twin castles · Wall cover · Outposts',
        masonry: [[260,840,240],[2100,840,240]],
        points: [[0,920],[220,920],[260,600],[460,600],[500,460],[720,460],[780,600],[1040,600],[1100,860],[1300,860],[1370,970],[1830,970],[1900,860],[2100,860],[2160,600],[2420,600],[2480,460],[2700,460],[2740,600],[2940,600],[2980,920],[3200,920]],
        caves: [[610,690,70,94],[920,778,85,70],[2280,778,85,70],[2590,690,70,94]],
        cover: [['wall',290,60,90],['wall',760,64,110],['wall',1060,64,96],['wall',2140,64,96],['wall',2440,64,110],['wall',2910,60,90]],
        positions: [['West Yard',400],['West Keep',610],['West Outpost',920],['Central Trench',1600],['East Outpost',2280],['East Keep',2590],['East Yard',2800]],
        layouts: [{ name: 'Castle Siege', spawns: [610,2590] },{ name: 'Outpost Clash', spawns: [920,2280] },{ name: 'Courtyard Snipers', spawns: [400,2800] }],
        roughness: 0,
        palette: [164,197,137,138,149,177], backdrop: ['#a3b1df','#ece1ef','#bcc1da','#929fc4','#7684ae'], sky: '#e4e1ff',
    },
    {
        id: 'grove', name: 'Candy Spires', subtitle: 'Staggered pillars · Thin roofs · Jump between ledges',
        points: [[0,950],[180,950],[240,610],[420,610],[470,990],[520,990],[560,480],[800,480],[850,1000],[880,1000],[900,560],[1100,560],[1140,1000],[1160,1000],[1190,420],[1370,420],[1410,1000],[1450,1000],[1500,300],[1700,300],[1750,1000],[1790,1000],[1830,420],[2010,420],[2040,1000],[2060,1000],[2100,560],[2300,560],[2320,1000],[2350,1000],[2400,480],[2640,480],[2680,990],[2730,990],[2780,610],[2960,610],[3020,950],[3200,950]],
        caves: [[680,670,80,88],[1000,740,67,78],[1280,615,61,96],[1600,535,67,128],[1920,615,61,96],[2200,740,67,78],[2520,670,80,88]],
        cover: [['rock',310,108,108],['rock',520,62,104],['rock',1460,62,90],['rock',1740,62,90],['rock',2680,62,104],['rock',2890,108,108]],
        positions: [['West Outer Spire',680],['West Low Spire',1000],['West Inner Spire',1280],['Crown Spire',1600],['East Inner Spire',1920],['East Low Spire',2200],['East Outer Spire',2520]],
        layouts: [{ name: 'Outer Spires', spawns: [680,2520] },{ name: 'Low Ground', spawns: [1000,2200] },{ name: 'Crown Clash', spawns: [1280,1920] }],
        roughness: 8,
        palette: [245,175,178,181,116,164], backdrop: ['#c6a9df','#ffe2df','#dab5d5','#be95c4','#a47fb3'], sky: '#ffe0f3',
    },
] as const satisfies readonly MapDefinition[];

export type MapId = typeof MAPS[number]['id'];

export function getMap(id: MapId): MapDefinition {
    return MAPS.find(map => map.id === id) ?? MAPS[0];
}
