// Shared finish catalogue. Palette button order is north, east, south, west.
const BASE_THEMES = {
  classic: { top: "#dedcd6", bottom: "#b9b6ae", rim: "#ffffffb3", dish: "#a8a3b6", recess: "#c6c3bd", dpad: "#26262b", buttons: ["#3f6fd9", "#d93a3f", "#f2b51d", "#2f9b55"], labels: ["#ffffff", "#ffffff", "#4a3605", "#ffffff"], rubber: "#6c6976", print: "#625e76", bumper: "#cfccc6", stick: "#2a2a30", bezel: "#4a4856", lcd: "#a9b88d", ink: "#1f3020", accent: "#c8323a" },
  neon: { fx: "neon", top: "#1d1c26", bottom: "#0d0c12", rim: "#7df9ff59", dish: "#15141c", recess: "#16151d", dpad: "#0b0b10", buttons: ["#1fd4ff", "#ff3ea5", "#ffb020", "#5cff7a"], labels: ["#ffffff", "#ffffff", "#2a1800", "#062a10"], rubber: "#24222e", print: "#8c88a8", bumper: "#22212c", stick: "#121118", bezel: "#08080c", lcd: "#03070a", ink: "#5ff3ff", accent: "#22d3ee" },
  indigo: { top: "#3a3c9a", bottom: "#22236a", rim: "#c7c9ff99", dish: "#2a2b78", recess: "#30318a", dpad: "#14143a", buttons: ["#e7e6ff", "#b9b6ff", "#e7e6ff", "#b9b6ff"], labels: Array(4).fill("#2a2b78"), rubber: "#1d1e55", print: "#b9bbf5", bumper: "#4a4cb0", stick: "#14143a", bezel: "#141540", lcd: "#0c0d2a", ink: "#c9cbff", accent: "#8b8dff" },
  crystal: { top: "#9fb4c88c", bottom: "#3c4a5ab3", rim: "#ffffffd9", dish: "#2c384699", recess: "#56677a80", dpad: "#1d2530", buttons: ["#6ea8ff", "#ff6b81", "#ffd166", "#5ee0a0"], labels: ["#ffffff", "#ffffff", "#4a3605", "#06311e"], rubber: "#33404e", print: "#c4d3e2", bumper: "#8ea3b8b3", stick: "#1d2530", bezel: "#1a222c", lcd: "#0d1a24", ink: "#bfe8ff", accent: "#bfe8ff" },
  afterglow: { top: "#43246b", bottom: "#e2603a", rim: "#ffd2a8b3", dish: "#2a1640", recess: "#5a2e6e", dpad: "#1c1024", buttons: ["#8ec5ff", "#ff5c7a", "#ffc857", "#7ee8a2"], labels: ["#0f2440", "#ffffff", "#4a3000", "#0a3018"], rubber: "#2a1736", print: "#ffd9c0", bumper: "#5b2d78", stick: "#1c1024", bezel: "#1a0d22", lcd: "#1a0b14", ink: "#ffb38a", accent: "#ff8a4c" },
};
export function shade(color, n) {
  const values = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16));
  // Native UIColor.shade scales HSV brightness, keeping hue/saturation intact.
  const factor = Math.min(1 + n, 255 / Math.max(...values, 1));
  return "#" + values.map(v => Math.round(Math.max(0, v * factor)).toString(16).padStart(2, "0")).join("") + color.slice(7);
}
export const FINISH_PALETTES = {
  "graphite": {
    "fx": "none",
    "pro": false,
    "body": [
      "#4b4c55",
      "#2a2b31"
    ],
    "buttons": [
      "#f2c12e",
      "#e0473f",
      "#3fb35f",
      "#3a78d8"
    ],
    "dpad": "#18181c",
    "print": "#a9a9b6",
    "bezel": "#202026"
  },
  "snow": {
    "fx": "none",
    "pro": false,
    "body": [
      "#f7f7f5",
      "#dadad6"
    ],
    "buttons": [
      "#2d2d33",
      "#2d2d33",
      "#2d2d33",
      "#2d2d33"
    ],
    "labels": [
      "#f2c12e",
      "#ff5a52",
      "#4cd47a",
      "#58a6ff"
    ],
    "dpad": "#2d2d33",
    "print": "#8b8b96"
  },
  "brick": {
    "fx": "none",
    "pro": false,
    "body": [
      "#cbc7c1",
      "#aaa6a0"
    ],
    "buttons": [
      "#9e2a5e",
      "#9e2a5e",
      "#9e2a5e",
      "#9e2a5e"
    ],
    "dpad": "#2b2b2e",
    "print": "#2f2c6e",
    "bezel": "#5c5a66",
    "lcd": [
      "#8bac0f",
      "#0f380f"
    ]
  },
  "super-purple": {
    "fx": "sheen",
    "body": [
      "#d6d3cd",
      "#b5b1ab"
    ],
    "buttons": [
      "#c4bdea",
      "#5b4fa6",
      "#5b4fa6",
      "#c4bdea"
    ],
    "labels": [
      "#3c3375",
      "#ffffff",
      "#ffffff",
      "#3c3375"
    ],
    "dpad": "#2b2a30",
    "dish": "#a9a3c8",
    "print": "#5b4fa6"
  },
  "eight-bit": {
    "fx": "sheen",
    "body": [
      "#dcd9d3",
      "#bdb9b3"
    ],
    "buttons": [
      "#c8202f",
      "#c8202f",
      "#c8202f",
      "#c8202f"
    ],
    "dpad": "#151517",
    "dish": "#1f1f22",
    "recess": "#2a2a2e",
    "print": "#c8202f"
  },
  "cube": {
    "fx": "sheen",
    "body": [
      "#5c50bb",
      "#372d84"
    ],
    "buttons": [
      "#cbc8dc",
      "#e5393b",
      "#2fbf5b",
      "#cbc8dc"
    ],
    "labels": [
      "#372d84",
      "#ffffff",
      "#ffffff",
      "#372d84"
    ],
    "dpad": "#241f5c",
    "print": "#d9d5ff",
    "bezel": "#1f1a4f",
    "rim": "#d9d5ff"
  },
  "spice": {
    "fx": "sheen",
    "body": [
      "#f6932d",
      "#c85e0e"
    ],
    "buttons": [
      "#f3dcc2",
      "#e5393b",
      "#2fbf5b",
      "#f3dcc2"
    ],
    "labels": [
      "#8a3f05",
      "#ffffff",
      "#ffffff",
      "#8a3f05"
    ],
    "dpad": "#5a2c05",
    "print": "#fff1df",
    "bezel": "#4a2405",
    "rim": "#ffe2c2"
  },
  "robot-white": {
    "fx": "sheen",
    "body": [
      "#f3f4f6",
      "#d2d5db"
    ],
    "buttons": [
      "#1b1c20",
      "#1b1c20",
      "#1b1c20",
      "#1b1c20"
    ],
    "labels": [
      "#f2c12e",
      "#ff5a52",
      "#4cd47a",
      "#58a6ff"
    ],
    "dpad": "#1b1c20",
    "dish": "#c9ccd3",
    "print": "#7c808b",
    "accent": [
      "#4fc3f7"
    ]
  },
  "midnight-six": {
    "fx": "sheen",
    "body": [
      "#2c2c31",
      "#121214"
    ],
    "buttons": [
      "#3b3b42",
      "#3b3b42",
      "#3b3b42",
      "#3b3b42"
    ],
    "labels": [
      "#ff5252",
      "#ff5252",
      "#ff5252",
      "#ff5252"
    ],
    "dpad": "#0e0e10",
    "print": "#d8d8de",
    "bezel": "#0b0b0d",
    "rim": "#9a9aa6",
    "rimAlpha": 0.35,
    "accent": [
      "#ff5252"
    ]
  },
  "swirl": {
    "fx": "sheen",
    "body": [
      "#f3f1ec",
      "#d4d1c9"
    ],
    "buttons": [
      "#f2c12e",
      "#e0473f",
      "#3a78d8",
      "#3fb35f"
    ],
    "dpad": "#3a3a40",
    "print": "#e8721c",
    "lcd": [
      "#16161b",
      "#ff8a2a"
    ],
    "lcdGlow": true,
    "accent": [
      "#ff8a2a"
    ]
  },
  "red-visor": {
    "fx": "neon",
    "body": [
      "#1c0a0d",
      "#0a0304"
    ],
    "buttons": [
      "#c1121f",
      "#c1121f",
      "#c1121f",
      "#c1121f"
    ],
    "labels": [
      "#ffd6d9",
      "#ffd6d9",
      "#ffd6d9",
      "#ffd6d9"
    ],
    "dpad": "#2a0b0e",
    "print": "#ff6b6b",
    "bumper": "#2a0e12",
    "bezel": "#120304",
    "lcd": [
      "#120000",
      "#ff2b2b"
    ],
    "lcdGlow": true,
    "rim": "#ff2b2b",
    "rimAlpha": 0.35,
    "accent": [
      "#ff2b2b",
      "#ff6a6a",
      "#b3001b",
      "#ff2b2b"
    ]
  },
  "arcade": {
    "fx": "sheen",
    "body": [
      "#1e1e25",
      "#0d0d11"
    ],
    "buttons": [
      "#ffd400",
      "#ff2e3d",
      "#00c853",
      "#1e88e5"
    ],
    "dpad": "#e8e8ec",
    "print": "#ffffff",
    "bezel": "#0a0a0d",
    "lcd": [
      "#050508",
      "#39ff8e"
    ],
    "lcdGlow": true,
    "rim": "#ff2e3d",
    "rimAlpha": 0.3,
    "accent": [
      "#ff2e3d",
      "#ffd400"
    ]
  },
  "mint": {
    "fx": "sheen",
    "body": [
      "#c4f2de",
      "#94d8bc"
    ],
    "buttons": [
      "#ff9ec7",
      "#ffd6a5",
      "#a0c4ff",
      "#cdb4db"
    ],
    "labels": [
      "#5a2b45",
      "#5a3a12",
      "#1f3b6b",
      "#3e2a4f"
    ],
    "dpad": "#4f6b62",
    "print": "#3f6b5c"
  },
  "bubblegum": {
    "fx": "sheen",
    "body": [
      "#ffc6df",
      "#f59ac2"
    ],
    "buttons": [
      "#ffffff",
      "#7ee0e0",
      "#ffffff",
      "#7ee0e0"
    ],
    "labels": [
      "#c2457e",
      "#1e6b6b",
      "#c2457e",
      "#1e6b6b"
    ],
    "dpad": "#b8417a",
    "print": "#a8346a"
  },
  "lavender": {
    "fx": "sheen",
    "body": [
      "#dccbf7",
      "#b9a1e8"
    ],
    "buttons": [
      "#fff3b0",
      "#ffb3c6",
      "#bde0fe",
      "#caffbf"
    ],
    "labels": [
      "#5b4b8a",
      "#5b4b8a",
      "#5b4b8a",
      "#5b4b8a"
    ],
    "dpad": "#5b4b8a",
    "print": "#5b4b8a"
  },
  "peach": {
    "fx": "sheen",
    "body": [
      "#ffdcbd",
      "#f4b087"
    ],
    "buttons": [
      "#118ab2",
      "#ff8fab",
      "#ffd166",
      "#06d6a0"
    ],
    "dpad": "#8a4b3a",
    "print": "#8a4b3a"
  },
  "gold": {
    "fx": "sheen",
    "body": [
      "#f9dc85",
      "#c08b2e"
    ],
    "buttons": [
      "#1b1b1e",
      "#1b1b1e",
      "#1b1b1e",
      "#1b1b1e"
    ],
    "labels": [
      "#f3cf6d",
      "#f3cf6d",
      "#f3cf6d",
      "#f3cf6d"
    ],
    "dpad": "#1b1b1e",
    "recess": "#d6a84a",
    "dish": "#c99a3a",
    "print": "#4c3406",
    "bumper": "#f0cd6a",
    "stick": "#1b1b1e",
    "bezel": "#231a08",
    "rim": "#fff6d6",
    "rimAlpha": 0.95,
    "accent": [
      "#1b1b1e"
    ],
    "texture": "metal",
    "pattern": [
      "#fff8dc",
      "#6b4408"
    ]
  },
  "chrome": {
    "fx": "sheen",
    "body": [
      "#f2f4f7",
      "#8f96a1"
    ],
    "buttons": [
      "#2b2f36",
      "#2b2f36",
      "#2b2f36",
      "#2b2f36"
    ],
    "labels": [
      "#f2c12e",
      "#ff5a52",
      "#4cd47a",
      "#58a6ff"
    ],
    "dpad": "#2b2f36",
    "recess": "#c3c8d0",
    "dish": "#b1b6be",
    "print": "#3b4049",
    "rim": "#ffffff",
    "rimAlpha": 0.95,
    "accent": [
      "#e5393b"
    ],
    "texture": "metal",
    "pattern": [
      "#ffffff",
      "#1d2128"
    ]
  },
  "split-neon": {
    "fx": "sheen",
    "body": [
      "#22c6f0",
      "#0a96bd"
    ],
    "buttons": [
      "#2b2b30",
      "#2b2b30",
      "#2b2b30",
      "#2b2b30"
    ],
    "labels": [
      "#ffffff",
      "#ffffff",
      "#ffffff",
      "#ffffff"
    ],
    "dpad": "#2b2b30",
    "print": "#ffffff",
    "bezel": "#18181c",
    "split": [
      "#0ab9e6",
      "#ff3c28"
    ]
  },
  "woodgrain": {
    "fx": "sheen",
    "body": [
      "#28252a",
      "#121013"
    ],
    "buttons": [
      "#3a3539",
      "#f08a24",
      "#f08a24",
      "#3a3539"
    ],
    "dpad": "#151314",
    "dish": "#1d1a1c",
    "print": "#e9d8b8",
    "bezel": "#0c0b0c",
    "texture": "wood"
  },
  "carbon": {
    "fx": "sheen",
    "body": [
      "#2d2f34",
      "#16171a"
    ],
    "buttons": [
      "#e6e6ea",
      "#ff4d4d",
      "#4dd0ff",
      "#ffd24d"
    ],
    "dpad": "#0f1012",
    "print": "#c8cad2",
    "bezel": "#0a0a0c",
    "rim": "#c8cad2",
    "rimAlpha": 0.4,
    "accent": [
      "#ff4d4d"
    ],
    "texture": "carbon"
  },
  "camo": {
    "fx": "sheen",
    "body": [
      "#6c7b50",
      "#4a5536"
    ],
    "buttons": [
      "#c2b280",
      "#8b5a2b",
      "#c2b280",
      "#8b5a2b"
    ],
    "dpad": "#2e3324",
    "print": "#e6dcc0",
    "bezel": "#262a1e",
    "texture": "camo"
  },
  "galaxy": {
    "fx": "galaxy",
    "body": [
      "#1c1344",
      "#070513"
    ],
    "buttons": [
      "#b388ff",
      "#ff80ab",
      "#80d8ff",
      "#ccff90"
    ],
    "dpad": "#0d0a24",
    "print": "#c9bfff",
    "bezel": "#05030e",
    "lcd": [
      "#05030f",
      "#d1c4ff"
    ],
    "lcdGlow": true,
    "rim": "#b388ff",
    "rimAlpha": 0.4,
    "accent": [
      "#b388ff",
      "#80d8ff",
      "#ff80ab"
    ]
  },
  "lava": {
    "fx": "lava",
    "body": [
      "#3c0e0c",
      "#170403"
    ],
    "buttons": [
      "#ffb300",
      "#ff3d00",
      "#ffd180",
      "#ff6e40"
    ],
    "dpad": "#200605",
    "print": "#ffb08a",
    "bezel": "#120302",
    "lcd": [
      "#1a0500",
      "#ff9e40"
    ],
    "lcdGlow": true,
    "rim": "#ff6e40",
    "rimAlpha": 0.45,
    "accent": [
      "#ff6e40",
      "#ffb300",
      "#ff3d00"
    ]
  },
  "synthwave": {
    "fx": "synthwave",
    "body": [
      "#2d0b45",
      "#6b0f5a"
    ],
    "buttons": [
      "#00e5ff",
      "#ff2e88",
      "#ffe259",
      "#7c4dff"
    ],
    "dpad": "#180626",
    "print": "#ff9be6",
    "bezel": "#0f0318",
    "lcd": [
      "#12001f",
      "#ff8ae2"
    ],
    "lcdGlow": true,
    "rim": "#ff2e88",
    "rimAlpha": 0.5,
    "accent": [
      "#ff2e88",
      "#00e5ff",
      "#ffe259"
    ]
  },
  "aurora": {
    "fx": "aurora",
    "body": [
      "#0d2d3c",
      "#05111a"
    ],
    "buttons": [
      "#69f0ae",
      "#40c4ff",
      "#b388ff",
      "#ffff8d"
    ],
    "dpad": "#06161f",
    "print": "#a7ffeb",
    "bezel": "#03090d",
    "lcd": [
      "#021018",
      "#9fffe0"
    ],
    "lcdGlow": true,
    "rim": "#69f0ae",
    "rimAlpha": 0.4,
    "accent": [
      "#69f0ae",
      "#40c4ff",
      "#b388ff"
    ]
  },
  "rainbow": {
    "fx": "rainbow",
    "body": [
      "#1d1d25",
      "#0c0c11"
    ],
    "buttons": [
      "#ff5252",
      "#ffd740",
      "#69f0ae",
      "#40c4ff"
    ],
    "dpad": "#101015",
    "print": "#e0e0ea",
    "bezel": "#08080b",
    "lcd": [
      "#07070a",
      "#ffffff"
    ],
    "lcdGlow": true,
    "accent": [
      "#ff5252",
      "#ffd740",
      "#69f0ae",
      "#40c4ff",
      "#b388ff",
      "#ff5252"
    ]
  },
  "atomic": {
    "fx": "crystal",
    "body": [
      "#7d4bb3",
      "#3e2066"
    ],
    "alpha": [
      0.55,
      0.72
    ],
    "buttons": [
      "#f2c12e",
      "#e5393b",
      "#3a78d8",
      "#2fbf5b"
    ],
    "dpad": "#1d2530",
    "print": "#eadcff",
    "stick": "#1d2530",
    "bezel": "#14141a",
    "lcd": [
      "#0d0d14",
      "#e0c8ff"
    ],
    "lcdGlow": true,
    "rimAlpha": 0.85,
    "accent": [
      "#ffffff",
      "#e0c8ff"
    ]
  },
  "jungle": {
    "fx": "crystal",
    "body": [
      "#43a851",
      "#1d5a26"
    ],
    "alpha": [
      0.55,
      0.72
    ],
    "buttons": [
      "#f2c12e",
      "#e5393b",
      "#3a78d8",
      "#2fbf5b"
    ],
    "dpad": "#1d2530",
    "print": "#e2ffe6",
    "stick": "#1d2530",
    "bezel": "#14141a",
    "lcd": [
      "#0d0d14",
      "#c8ffcf"
    ],
    "lcdGlow": true,
    "rimAlpha": 0.85,
    "accent": [
      "#ffffff",
      "#c8ffcf"
    ]
  },
  "ice": {
    "fx": "crystal",
    "body": [
      "#8fd3ff",
      "#2c6c9c"
    ],
    "alpha": [
      0.55,
      0.72
    ],
    "buttons": [
      "#f2c12e",
      "#e5393b",
      "#3a78d8",
      "#2fbf5b"
    ],
    "dpad": "#1d2530",
    "print": "#eaf8ff",
    "stick": "#1d2530",
    "bezel": "#14141a",
    "lcd": [
      "#0d0d14",
      "#d6f1ff"
    ],
    "lcdGlow": true,
    "rimAlpha": 0.85,
    "accent": [
      "#ffffff",
      "#d6f1ff"
    ]
  },
  "fire": {
    "fx": "crystal",
    "body": [
      "#ff6d3f",
      "#a3201b"
    ],
    "alpha": [
      0.55,
      0.72
    ],
    "buttons": [
      "#f2c12e",
      "#e5393b",
      "#3a78d8",
      "#2fbf5b"
    ],
    "dpad": "#1d2530",
    "print": "#fff0e8",
    "stick": "#1d2530",
    "bezel": "#14141a",
    "lcd": [
      "#0d0d14",
      "#ffd2bf"
    ],
    "lcdGlow": true,
    "rimAlpha": 0.85,
    "accent": [
      "#ffffff",
      "#ffd2bf"
    ]
  },
  "smoke": {
    "fx": "crystal",
    "body": [
      "#6d6d78",
      "#1d1d23"
    ],
    "alpha": [
      0.55,
      0.72
    ],
    "buttons": [
      "#f2c12e",
      "#e5393b",
      "#3a78d8",
      "#2fbf5b"
    ],
    "dpad": "#1d2530",
    "print": "#f2f2f7",
    "stick": "#1d2530",
    "bezel": "#14141a",
    "lcd": [
      "#0d0d14",
      "#e6e6f0"
    ],
    "lcdGlow": true,
    "rimAlpha": 0.85,
    "accent": [
      "#ffffff",
      "#e6e6f0"
    ]
  }
};
Object.assign(FINISH_PALETTES, {
  "sand": {
    "fx": "none",
    "pro": false,
    "body": [
      "#ddd3bd",
      "#bbb097"
    ],
    "buttons": [
      "#7a6248",
      "#7a6248",
      "#7a6248",
      "#7a6248"
    ],
    "labels": [
      "#f4ead6",
      "#f4ead6",
      "#f4ead6",
      "#f4ead6"
    ],
    "dpad": "#3b3229",
    "print": "#7a6248"
  },
  "slate": {
    "fx": "none",
    "pro": false,
    "body": [
      "#8a94a3",
      "#5f6979"
    ],
    "buttons": [
      "#e3e8ee",
      "#e3e8ee",
      "#e3e8ee",
      "#e3e8ee"
    ],
    "labels": [
      "#3a4350",
      "#3a4350",
      "#3a4350",
      "#3a4350"
    ],
    "dpad": "#262c35",
    "print": "#e3e8ee"
  },
  "olive": {
    "fx": "none",
    "pro": false,
    "body": [
      "#989c78",
      "#6c7052"
    ],
    "buttons": [
      "#2c301f",
      "#2c301f",
      "#2c301f",
      "#2c301f"
    ],
    "labels": [
      "#d9ddbd",
      "#d9ddbd",
      "#d9ddbd",
      "#d9ddbd"
    ],
    "dpad": "#23261a",
    "print": "#2c301f",
    "lcd": [
      "#9aa86a",
      "#1f2a10"
    ]
  },
  "cherry": {
    "fx": "sheen",
    "pro": true,
    "body": [
      "#e5484d",
      "#b3262d"
    ],
    "buttons": [
      "#fff1e6",
      "#fff1e6",
      "#fff1e6",
      "#fff1e6"
    ],
    "labels": [
      "#b3262d",
      "#b3262d",
      "#b3262d",
      "#b3262d"
    ],
    "dpad": "#4a0d12",
    "print": "#ffe3d6"
  },
  "tangerine": {
    "fx": "sheen",
    "pro": true,
    "body": [
      "#ff9330",
      "#e0650f"
    ],
    "buttons": [
      "#2a2320",
      "#2a2320",
      "#2a2320",
      "#2a2320"
    ],
    "labels": [
      "#ffb86b",
      "#ffb86b",
      "#ffb86b",
      "#ffb86b"
    ],
    "dpad": "#2a2320",
    "print": "#5a2a05"
  },
  "sunflower": {
    "fx": "sheen",
    "pro": true,
    "body": [
      "#ffd23f",
      "#e6a700"
    ],
    "buttons": [
      "#3b2f8f",
      "#3b2f8f",
      "#3b2f8f",
      "#3b2f8f"
    ],
    "labels": [
      "#ffffff",
      "#ffffff",
      "#ffffff",
      "#ffffff"
    ],
    "dpad": "#2b2360",
    "print": "#3b2f8f"
  },
  "lagoon": {
    "fx": "sheen",
    "pro": true,
    "body": [
      "#19c3c9",
      "#0a8f9c"
    ],
    "buttons": [
      "#ffe45c",
      "#ffe45c",
      "#ffe45c",
      "#ffe45c"
    ],
    "labels": [
      "#0a5560",
      "#0a5560",
      "#0a5560",
      "#0a5560"
    ],
    "dpad": "#063f47",
    "print": "#e9feff"
  },
  "cobalt": {
    "fx": "sheen",
    "pro": true,
    "body": [
      "#3d6bff",
      "#1f3fcf"
    ],
    "buttons": [
      "#ffd23f",
      "#ff5a5f",
      "#ffd23f",
      "#ff5a5f"
    ],
    "labels": [
      "#26222e",
      "#26222e",
      "#26222e",
      "#26222e"
    ],
    "dpad": "#101f6b",
    "print": "#dfe7ff"
  },
  "grape-soda": {
    "fx": "sheen",
    "pro": true,
    "body": [
      "#9b5cff",
      "#6a2fd6"
    ],
    "buttons": [
      "#7dffb2",
      "#7dffb2",
      "#7dffb2",
      "#7dffb2"
    ],
    "labels": [
      "#2a1466",
      "#2a1466",
      "#2a1466",
      "#2a1466"
    ],
    "dpad": "#2a1466",
    "print": "#efe4ff"
  },
  "flamingo": {
    "fx": "sheen",
    "pro": true,
    "body": [
      "#ff7ab8",
      "#e0468f"
    ],
    "buttons": [
      "#ffffff",
      "#ffffff",
      "#ffffff",
      "#ffffff"
    ],
    "labels": [
      "#e0468f",
      "#e0468f",
      "#e0468f",
      "#e0468f"
    ],
    "dpad": "#7a1648",
    "print": "#fff0f7"
  },
  "lime-soda": {
    "fx": "sheen",
    "pro": true,
    "body": [
      "#b6f23a",
      "#7fc414"
    ],
    "buttons": [
      "#1f2a12",
      "#1f2a12",
      "#1f2a12",
      "#1f2a12"
    ],
    "labels": [
      "#b6f23a",
      "#b6f23a",
      "#b6f23a",
      "#b6f23a"
    ],
    "dpad": "#1f2a12",
    "print": "#2c4208"
  }
});
// The v2 looks (20 Dec 2026): eight camos, four metals, five mixes of Cube, camo and gold, and four
// colourways. `pattern` colours camo patches (camo, digital) or a metal's light and shadow (metal);
// `keyMetal` marks gold buttons and D-pad that glint with the phone's tilt.
Object.assign(FINISH_PALETTES, {
  "blue-camo": {
    "fx": "sheen",
    "pro": true,
    "body": [
      "#5b7ea6",
      "#3a5777"
    ],
    "buttons": [
      "#dbe6f2",
      "#2b4566",
      "#dbe6f2",
      "#2b4566"
    ],
    "labels": [
      "#2b4566",
      "#dbe6f2",
      "#2b4566",
      "#dbe6f2"
    ],
    "dpad": "#1c2c42",
    "print": "#e8f0f8",
    "bezel": "#18263a",
    "accent": [
      "#ff8a3d"
    ],
    "texture": "camo",
    "pattern": [
      "#2a4363d9",
      "#9db8d6d9",
      "#1d2f47d9",
      "#6f8fb5d9"
    ]
  },
  "desert-camo": {
    "fx": "sheen",
    "pro": true,
    "body": [
      "#c8b086",
      "#9f855c"
    ],
    "buttons": [
      "#5a4530",
      "#efe3c8",
      "#5a4530",
      "#efe3c8"
    ],
    "labels": [
      "#efe3c8",
      "#5a4530",
      "#efe3c8",
      "#5a4530"
    ],
    "dpad": "#4a3926",
    "print": "#3b2c1c",
    "bezel": "#3a2c1e",
    "texture": "camo",
    "pattern": [
      "#e2d1aad9",
      "#86683fd9",
      "#b5986ad9",
      "#6b5233d9"
    ]
  },
  "snow-camo": {
    "fx": "sheen",
    "pro": true,
    "body": [
      "#eef1f4",
      "#c5ccd5"
    ],
    "buttons": [
      "#2f3742",
      "#dce3ea",
      "#2f3742",
      "#dce3ea"
    ],
    "labels": [
      "#dce3ea",
      "#2f3742",
      "#dce3ea",
      "#2f3742"
    ],
    "dpad": "#2f3742",
    "print": "#3a4552",
    "bezel": "#283039",
    "accent": [
      "#2f7de1"
    ],
    "texture": "camo",
    "pattern": [
      "#ffffffd9",
      "#9aa6b3d9",
      "#d3dae2d9",
      "#6d7a89d9"
    ]
  },
  "urban-camo": {
    "fx": "sheen",
    "pro": true,
    "body": [
      "#8d9198",
      "#5f636a"
    ],
    "buttons": [
      "#f28c28",
      "#2a2c30",
      "#f28c28",
      "#2a2c30"
    ],
    "labels": [
      "#2a2c30",
      "#f28c28",
      "#2a2c30",
      "#f28c28"
    ],
    "dpad": "#2a2c30",
    "print": "#f4f4f4",
    "bezel": "#222428",
    "accent": [
      "#f28c28"
    ],
    "texture": "camo",
    "pattern": [
      "#c9ccd1d9",
      "#3e4147d9",
      "#a5a9afd9",
      "#25272bd9"
    ]
  },
  "pixel-camo": {
    "fx": "sheen",
    "pro": true,
    "body": [
      "#6d7d52",
      "#4b5638"
    ],
    "buttons": [
      "#c2b280",
      "#8b5a2b",
      "#c2b280",
      "#8b5a2b"
    ],
    "dpad": "#2e3324",
    "print": "#e6dcc0",
    "bezel": "#262a1e",
    "texture": "digital",
    "pattern": [
      "#3a4428",
      "#8c7d52",
      "#2a2a1d",
      "#5b6740"
    ]
  },
  "pixel-blue": {
    "fx": "sheen",
    "pro": true,
    "body": [
      "#4f74a0",
      "#344f72"
    ],
    "buttons": [
      "#dbe6f2",
      "#2b4566",
      "#dbe6f2",
      "#2b4566"
    ],
    "labels": [
      "#2b4566",
      "#dbe6f2",
      "#2b4566",
      "#dbe6f2"
    ],
    "dpad": "#1c2c42",
    "print": "#e8f0f8",
    "bezel": "#18263a",
    "accent": [
      "#ff8a3d"
    ],
    "texture": "digital",
    "pattern": [
      "#22395a",
      "#8fb0d4",
      "#1a2b44",
      "#5f84b0"
    ]
  },
  "night-camo": {
    "fx": "sheen",
    "pro": true,
    "body": [
      "#3d4046",
      "#202226"
    ],
    "buttons": [
      "#1b1c1f",
      "#1b1c1f",
      "#1b1c1f",
      "#1b1c1f"
    ],
    "labels": [
      "#e5393b",
      "#e5393b",
      "#e5393b",
      "#e5393b"
    ],
    "dpad": "#141518",
    "print": "#c9ccd2",
    "stick": "#141518",
    "bezel": "#0e0f11",
    "accent": [
      "#e5393b"
    ],
    "texture": "camo",
    "pattern": [
      "#141518d9",
      "#5a5f68d9",
      "#2a2d33d9",
      "#474b53d9"
    ]
  },
  "pink-camo": {
    "fx": "sheen",
    "pro": true,
    "body": [
      "#f2a9c6",
      "#d87ea3"
    ],
    "buttons": [
      "#fff3f8",
      "#9e3f69",
      "#fff3f8",
      "#9e3f69"
    ],
    "labels": [
      "#9e3f69",
      "#fff3f8",
      "#9e3f69",
      "#fff3f8"
    ],
    "dpad": "#7e2f53",
    "print": "#5a1f3a",
    "bezel": "#4a1a30",
    "accent": [
      "#ffffff"
    ],
    "texture": "camo",
    "pattern": [
      "#fbd3e3d9",
      "#bf5482d9",
      "#f6bcd3d9",
      "#9e3f69d9"
    ]
  },
  "solid-gold": {
    "fx": "sheen",
    "pro": true,
    "body": [
      "#f9dc85",
      "#c08b2e"
    ],
    "buttons": [
      "#f1cd6a",
      "#f1cd6a",
      "#f1cd6a",
      "#f1cd6a"
    ],
    "labels": [
      "#5a3d08",
      "#5a3d08",
      "#5a3d08",
      "#5a3d08"
    ],
    "dpad": "#d2a440",
    "recess": "#d6a84a",
    "dish": "#c99a3a",
    "print": "#4c3406",
    "bumper": "#f0cd6a",
    "stick": "#a8792a",
    "bezel": "#231a08",
    "rim": "#fff6d6",
    "rimAlpha": 0.95,
    "accent": [
      "#5a3d08"
    ],
    "texture": "metal",
    "pattern": [
      "#fff8dc",
      "#6b4408"
    ],
    "keyMetal": "#fff8dc"
  },
  "rose-gold": {
    "fx": "sheen",
    "pro": true,
    "body": [
      "#f5cfc1",
      "#c38c7a"
    ],
    "buttons": [
      "#fdf1ec",
      "#fdf1ec",
      "#fdf1ec",
      "#fdf1ec"
    ],
    "labels": [
      "#b06f5d",
      "#b06f5d",
      "#b06f5d",
      "#b06f5d"
    ],
    "dpad": "#8c584a",
    "recess": "#e2ad9c",
    "dish": "#d49c8a",
    "print": "#6e3f33",
    "bumper": "#f1c4b4",
    "stick": "#8c584a",
    "bezel": "#4a2c24",
    "rim": "#fff3ee",
    "rimAlpha": 0.95,
    "accent": [
      "#8c584a"
    ],
    "texture": "metal",
    "pattern": [
      "#fff6f2",
      "#6e3a2e"
    ]
  },
  "black-gold": {
    "fx": "sheen",
    "pro": true,
    "body": [
      "#323238",
      "#0f0f12"
    ],
    "buttons": [
      "#e8be55",
      "#e8be55",
      "#e8be55",
      "#e8be55"
    ],
    "labels": [
      "#2a1d05",
      "#2a1d05",
      "#2a1d05",
      "#2a1d05"
    ],
    "dpad": "#d9ad45",
    "recess": "#1d1d21",
    "dish": "#1d1d21",
    "print": "#e8be55",
    "bumper": "#38383e",
    "stick": "#1a1a1d",
    "bezel": "#0c0c0e",
    "rim": "#e8be55",
    "rimAlpha": 0.55,
    "accent": [
      "#e8be55"
    ],
    "texture": "metal",
    "pattern": [
      "#ffffff",
      "#000000"
    ],
    "keyMetal": "#fff6d6"
  },
  "gunmetal": {
    "fx": "sheen",
    "pro": true,
    "body": [
      "#7a808a",
      "#3a3d44"
    ],
    "buttons": [
      "#26282d",
      "#26282d",
      "#26282d",
      "#26282d"
    ],
    "labels": [
      "#ff8a2a",
      "#ff8a2a",
      "#ff8a2a",
      "#ff8a2a"
    ],
    "dpad": "#26282d",
    "recess": "#5d626b",
    "dish": "#55595f",
    "print": "#16171a",
    "bumper": "#80868f",
    "stick": "#26282d",
    "bezel": "#16171a",
    "rim": "#f2f5fa",
    "rimAlpha": 0.9,
    "accent": [
      "#ff8a2a"
    ],
    "texture": "metal",
    "pattern": [
      "#eef3fa",
      "#0b0c0e"
    ]
  },
  "cube-camo": {
    "fx": "sheen",
    "pro": true,
    "body": [
      "#5c50bb",
      "#372d84"
    ],
    "buttons": [
      "#cbc8dc",
      "#e5393b",
      "#2fbf5b",
      "#cbc8dc"
    ],
    "labels": [
      "#372d84",
      "#ffffff",
      "#ffffff",
      "#372d84"
    ],
    "dpad": "#241f5c",
    "print": "#d9d5ff",
    "bezel": "#1f1a4f",
    "texture": "camo",
    "pattern": [
      "#2c2470d9",
      "#7d72d6d9",
      "#211a5cd9",
      "#4a3fa6d9"
    ]
  },
  "gold-camo": {
    "fx": "sheen",
    "pro": true,
    "body": [
      "#6c7b50",
      "#4a5536"
    ],
    "buttons": [
      "#e3b84f",
      "#e3b84f",
      "#e3b84f",
      "#e3b84f"
    ],
    "labels": [
      "#3a2a08",
      "#3a2a08",
      "#3a2a08",
      "#3a2a08"
    ],
    "dpad": "#d1a443",
    "print": "#e3c470",
    "stick": "#2e3324",
    "bezel": "#262a1e",
    "accent": [
      "#e3b84f"
    ],
    "texture": "camo",
    "keyMetal": "#fff6d6"
  },
  "pixel-cube": {
    "fx": "sheen",
    "pro": true,
    "body": [
      "#5c50bb",
      "#372d84"
    ],
    "buttons": [
      "#cbc8dc",
      "#e5393b",
      "#2fbf5b",
      "#cbc8dc"
    ],
    "labels": [
      "#372d84",
      "#ffffff",
      "#ffffff",
      "#372d84"
    ],
    "dpad": "#241f5c",
    "print": "#d9d5ff",
    "bezel": "#1f1a4f",
    "texture": "digital",
    "pattern": [
      "#2c2470",
      "#8a80de",
      "#211a5c",
      "#4a3fa6"
    ]
  },
  "royal": {
    "fx": "sheen",
    "pro": true,
    "body": [
      "#5c50bb",
      "#372d84"
    ],
    "buttons": [
      "#ecc25a",
      "#ecc25a",
      "#ecc25a",
      "#ecc25a"
    ],
    "labels": [
      "#2a2266",
      "#2a2266",
      "#2a2266",
      "#2a2266"
    ],
    "dpad": "#dcae47",
    "print": "#f1d48a",
    "stick": "#241f5c",
    "bezel": "#1f1a4f",
    "rim": "#f1d48a",
    "rimAlpha": 0.7,
    "accent": [
      "#ecc25a"
    ],
    "keyMetal": "#fff6d6"
  },
  "pop-camo": {
    "fx": "sheen",
    "pro": true,
    "body": [
      "#f6f4ef",
      "#d8d3c9"
    ],
    "buttons": [
      "#22202a",
      "#22202a",
      "#22202a",
      "#22202a"
    ],
    "labels": [
      "#ffffff",
      "#ffffff",
      "#ffffff",
      "#ffffff"
    ],
    "dpad": "#22202a",
    "print": "#22202a",
    "stick": "#22202a",
    "bezel": "#22202a",
    "accent": [
      "#e5393b"
    ],
    "texture": "camo",
    "pattern": [
      "#5c50bbff",
      "#e5393bff",
      "#2fbf5bff",
      "#f2c14eff"
    ]
  },
  "teal-pop": {
    "fx": "sheen",
    "pro": true,
    "body": [
      "#2aa39e",
      "#1a6f6c"
    ],
    "buttons": [
      "#f4ead6",
      "#f2843a",
      "#f6c445",
      "#f4ead6"
    ],
    "labels": [
      "#1a6f6c",
      "#ffffff",
      "#5a3d08",
      "#1a6f6c"
    ],
    "dpad": "#124a48",
    "print": "#e6fffb",
    "bezel": "#0f3d3b",
    "accent": [
      "#f2843a"
    ]
  },
  "plum-mustard": {
    "fx": "sheen",
    "pro": true,
    "body": [
      "#7a3268",
      "#4a1b40"
    ],
    "buttons": [
      "#f2c14e",
      "#f4e7d0",
      "#f2c14e",
      "#f4e7d0"
    ],
    "labels": [
      "#4a1b40",
      "#4a1b40",
      "#4a1b40",
      "#4a1b40"
    ],
    "dpad": "#2e0f28",
    "print": "#f4e7d0",
    "bezel": "#24091f",
    "accent": [
      "#f2c14e"
    ]
  },
  "forest": {
    "fx": "sheen",
    "pro": true,
    "body": [
      "#2f6b45",
      "#1c4a2d"
    ],
    "buttons": [
      "#efe7d2",
      "#d9342b",
      "#e8b23a",
      "#efe7d2"
    ],
    "labels": [
      "#1c4a2d",
      "#ffffff",
      "#4a3206",
      "#1c4a2d"
    ],
    "dpad": "#123620",
    "print": "#efe7d2",
    "bezel": "#0f2d1a",
    "rim": "#e6f2e8",
    "accent": [
      "#e8b23a"
    ]
  },
  "coral": {
    "fx": "sheen",
    "pro": true,
    "body": [
      "#ff8270",
      "#e2574b"
    ],
    "buttons": [
      "#fff6ef",
      "#17a99c",
      "#fff6ef",
      "#17a99c"
    ],
    "labels": [
      "#c8443a",
      "#ffffff",
      "#c8443a",
      "#ffffff"
    ],
    "dpad": "#a8352d",
    "print": "#fff3ea",
    "stick": "#3a1a17",
    "bezel": "#5c1c17",
    "rim": "#ffe3dc",
    "accent": [
      "#17a99c"
    ]
  }
});
const rgb = color => [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16));
const hex = values => "#" + values.map(v => Math.round(v).toString(16).padStart(2, "0")).join("");
export const mix = (a, b, t) => hex(rgb(a).map((v, i) => v * (1 - t) + rgb(b)[i] * t));
const alpha = (color, a = 1) => a === 1 ? color : color.slice(0, 7) + Math.round(a * 255).toString(16).padStart(2, "0");
const ink = (color, dark = "#26222e") => rgb(color).reduce((n, v, i) => n + v * [.299, .587, .114][i], 0) / 255 > .62 ? dark : "#ffffff";
export function finishTheme(skin, colour = null, lcdColour = null) {
  const f = FINISH_PALETTES[skin];
  let theme = { ...(BASE_THEMES[skin] || BASE_THEMES.classic), fx: { classic: "none", neon: "neon", crystal: "crystal", afterglow: "afterglow", indigo: "indigo" }[skin] || "sheen", lcdGlow: skin !== "classic" };
  if (f) {
    const [top, bottom] = f.body, [a, b] = f.alpha || [1, 1], mid = mix(top, bottom, .5);
    theme = { top: alpha(top, a), bottom: alpha(bottom, b), rim: alpha(f.rim || "#ffffff", f.rimAlpha ?? .6),
      dish: f.dish || alpha(shade(mid, -.16), b), recess: f.recess || alpha(shade(top, -.07), a),
      dpad: f.dpad || "#26262b", buttons: f.buttons, labels: f.labels || f.buttons.map(c => ink(c)),
      rubber: mix(bottom, "#000000", .45), print: f.print || ink(mid, shade(mid, -.55)),
      bumper: f.bumper || alpha(shade(top, .05), a), stick: f.stick || "#25252b", bezel: f.bezel || "#3f3d49",
      lcd: (f.lcd || ["#a9b88d"])[0], ink: (f.lcd || [null, "#1f3020"])[1], accent: f.accent?.[0] || "#c8323a",
      accents: f.accent || [], split: f.split, texture: f.texture, pattern: f.pattern, keyMetal: f.keyMetal, fx: f.fx, lcdGlow: !!f.lcdGlow };
  }
  if (colour) Object.assign(theme, { top: colour, bottom: shade(colour, -.25), bumper: colour });
  if (lcdColour) Object.assign(theme, { lcd: lcdColour, ink: ink(lcdColour) === "#ffffff" ? "#f4f6ef" : "#1f3020" });
  return theme;
}

export const FINISH_SHELVES = [
  {
    "id": "free",
    "name": "Free",
    "pro": false,
    "finishes": [
      "classic",
      "brick",
      "graphite",
      "snow",
      "sand",
      "slate",
      "olive"
    ]
  },
  {
    "id": "camo",
    "name": "Camo",
    "pro": true,
    "finishes": [
      "camo",
      "blue-camo",
      "desert-camo",
      "snow-camo",
      "urban-camo",
      "pixel-camo",
      "pixel-blue",
      "night-camo",
      "pink-camo"
    ]
  },
  {
    "id": "metal",
    "name": "Metal",
    "pro": true,
    "finishes": [
      "gold",
      "chrome",
      "solid-gold",
      "rose-gold",
      "black-gold",
      "gunmetal"
    ]
  },
  {
    "id": "mixes",
    "name": "Mixes",
    "pro": true,
    "finishes": [
      "cube-camo",
      "gold-camo",
      "pixel-cube",
      "royal",
      "pop-camo"
    ]
  },
  {
    "id": "throwback",
    "name": "Throwback",
    "pro": true,
    "finishes": [
      "super-purple",
      "eight-bit",
      "cube",
      "spice",
      "robot-white",
      "midnight-six",
      "red-visor",
      "arcade",
      "swirl",
      "indigo"
    ]
  },
  {
    "id": "pop",
    "name": "Pop",
    "pro": true,
    "finishes": [
      "cherry",
      "tangerine",
      "sunflower",
      "lagoon",
      "cobalt",
      "grape-soda",
      "flamingo",
      "lime-soda",
      "teal-pop",
      "plum-mustard",
      "forest",
      "coral"
    ]
  },
  {
    "id": "pastel",
    "name": "Pastel",
    "pro": true,
    "finishes": [
      "mint",
      "bubblegum",
      "lavender",
      "peach"
    ]
  },
  {
    "id": "materials",
    "name": "Materials",
    "pro": true,
    "finishes": [
      "woodgrain",
      "carbon"
    ]
  },
  {
    "id": "see-through",
    "name": "See-through",
    "pro": true,
    "finishes": [
      "crystal",
      "atomic",
      "ice",
      "smoke"
    ]
  },
  {
    "id": "alive",
    "name": "Alive",
    "pro": true,
    "finishes": [
      "neon",
      "afterglow",
      "galaxy",
      "lava",
      "synthwave",
      "aurora",
      "rainbow",
      "split-neon",
      "fire",
      "jungle"
    ]
  }
];
export const FINISHES = FINISH_SHELVES.flatMap(shelf => shelf.finishes);
// classic_dual is a retained free layout alias, not another colour.
export const FREE_FINISHES = new Set([...FINISH_SHELVES[0].finishes, "classic_dual"]);
// Names that are not the id in title case. Finish names stay English in every language.
const FINISH_NAMES = { "classic_dual": "Classic, two sticks", "eight-bit": "Eight-Bit", "black-gold": "Black & Gold", "plum-mustard": "Plum" };
export const finishName = id => FINISH_NAMES[id] || id.split("-").map(w => w[0]?.toUpperCase() + w.slice(1)).join(" ");
export const PAD_THEMES = Object.fromEntries(FINISHES.map(id => [id, finishTheme(id)]));
export const padTheme = id => PAD_THEMES[id === "classic_dual" ? "classic" : id] || PAD_THEMES.classic;
