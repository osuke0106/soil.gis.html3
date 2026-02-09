/* ========= 地図のベース ========= */
// 背景地図（OpenStreetMap）の設定
const map = L.map("map", { center: [36.055, 139.07], zoom: 13 });
const osm = L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
  { maxZoom: 19, opacity: 1 }).addTo(map);

// 透明度スライダーの動作
document.getElementById("baseOpacity").addEventListener("input", e =>
  osm.setOpacity(Number(e.target.value))
);
// パネル操作時に地図が動かないようにする
L.DomEvent.disableClickPropagation(document.getElementById('panel'));


/* ========= UI要素の取得 ========= */
const prefTabs = document.getElementById('prefTabs');
const cityTabs = document.getElementById('cityTabs');
const districtList = document.getElementById('districtList');
const legendsDiv = document.getElementById('legends');


/* ========= 設定：本家サイトのURL ========= */
// ここが重要！自分のPCではなく、ネット上のデータを見に行く設定
const BASE_URL = "https://n-ha-g.github.io/soil-gis/";


/* ========= 凡例ラベルの定義 ========= */
const tileKeyToLabel = {
  twi:   "TWI（湿潤度）",
  hand:  "HAND（鉛直距離）",
  tikei: "地形・地質等から期待される雨水浸透機能",
  keikan:"自然的景観",
  suiden:"水田占有率"
};


/* ========= ユーティリティ関数 ========= */

// 相対パス(./data/...)を絶対パス(https://...)に変換する魔法の関数
function toAbsoluteUrl(path) {
  if (!path) return "";
  // 既にhttpで始まっているならそのまま
  if (path.startsWith("http")) return path;
  // "./" で始まっていたら削除して、BASE_URLと結合
  if (path.startsWith("./")) {
    return BASE_URL + path.slice(2);
  }
  return BASE_URL + path;
}

// 凡例画像のURLを作る関数
function pathToLegend(url) {
  if (!url) return "";
  // タイルURL (.../{z}/{x}/{y}.png) を 凡例URL (.../hanrei.png) に変換
  const idx = url.indexOf("{z}");
  if (idx !== -1) return url.slice(0, idx) + "hanrei.png";
  
  return url.replace(/\{z\}\/\{x\}\/\{y\}\.png.*$/, "hanrei.png")
            .replace(/\/\d+\/\d+\/\d+\.png.*$/, "/hanrei.png");
}

// 凡例表示の更新
function refreshLegends() {
  legendsDiv.innerHTML = "";
  Object.entries(layerDefs).forEach(([key, ids]) => {
    const chk = document.getElementById(ids.chk);
    if (!chk.checked) return;
    
    // 現在のレイヤーURLから凡例画像のパスを生成
    const src = pathToLegend(tileLayers[key]._url || "");
    
    const wrap = document.createElement('div');
    wrap.className = 'legend-item';
    
    const img = document.createElement('img');
    img.src = src;
    img.alt = tileKeyToLabel[key] + " 凡例";
    img.loading = "lazy";
    img.className = "legend-img";
    
    const cap = document.createElement('div');
    cap.className = "legend-cap";
    cap.textContent = tileKeyToLabel[key];
    
    wrap.append(img, cap);
    legendsDiv.append(wrap);
  });
}


/* ========= 変数定義 ========= */
let CATALOG = null;          // catalog.json の内容
let currentPref = null;      // 選択中 県キー
let currentCity = null;      // 選択中 市キー
let cityMaskGeo = null;      // 選択中 市のマスク GeoJSON


/* ========= マスク付きタイルレイヤの準備 ========= */
// masked-tile.js が正しく読み込まれている前提
const tileLayers = {
  twi:    new MaskedTileLayer(""),
  hand:   new MaskedTileLayer(""),
  tikei:  new MaskedTileLayer(""),
  keikan: new MaskedTileLayer(""),
  suiden: new MaskedTileLayer("")
};


/* ========= コントロール(スライダー等)の設定 ========= */
const layerDefs = {
  twi:    { chk:'twiToggle',    op:'twiOpacity',    h:'twiHue',    s:'twiSat',    b:'twiBri' },
  hand:   { chk:'handToggle',   op:'handOpacity',   h:'handHue',   s:'handSat',   b:'handBri' },
  tikei:  { chk:'tikeiToggle',  op:'tikeiOpacity',  h:'tikeiHue',  s:'tikeiSat',  b:'tikeiBri' },
  keikan: { chk:'keikanToggle', op:'keikanOpacity', h:'keikanHue', s:'keikanSat', b:'keikanBri' },
  suiden: { chk:'suidenToggle', op:'suidenOpacity', h:'suidenHue', s:'suidenSat', b:'suidenBri' }
};

Object.entries(layerDefs).forEach(([key, ids]) => {
  const c = id => document.getElementById(id);
  const lay = tileLayers[key];
  const chk = c(ids.chk), op = c(ids.op), h = c(ids.h), s = c(ids.s), b = c(ids.b);

  const applyAll = () => {
    lay.setOpacity(Number(op.value));
    lay.setFilter(Number(h.value), Number(s.value), Number(b.value));
    if (!map.hasLayer(lay) && chk.checked) lay.addTo(map);
  };

  chk.addEventListener('change', () => {
    if (chk.checked) { lay.addTo(map); applyAll(); }
    else map.removeLayer(lay);
    refreshLegends();
  });
  
  [op,h,s,b].forEach(el => el.addEventListener('input', () => {
    if (!map.hasLayer(lay)) return;
    lay.setOpacity(Number(op.value));
    lay.setFilter(Number(h.value), Number(s.value), Number(b.value));
  }));
});


/* ========= 地区（区境・ポイント）の管理 ========= */
let activeDistricts = {}; 

function ecColor(v) {
  return v > 0.2 ? "#800026" :
         v > 0.15 ? "#E31A1C" :
         v > 0.10 ? "#FD8D3C" : "#FED976";
}

let pointMode = "ec";
let monoColor = "#ffaa00";
let pointSize = 8;

document.querySelectorAll("input[name='ptMode']").forEach(r => {
  r.addEventListener("change", e => {
    pointMode = e.target.value;
    Object.values(activeDistricts).forEach(d => updatePointsStyle(d.pointsLayer));
  });
});

document.getElementById("pointColor").addEventListener("input", e => {
  monoColor = e.target.value;
  if (pointMode === 'mono') {
    Object.values(activeDistricts).forEach(d => updatePointsStyle(d.pointsLayer));
  }
});

document.getElementById("pointSize").addEventListener("input", e => {
  pointSize = Number(e.target.value);
  Object.values(activeDistricts).forEach(d => updatePointsStyle(d.pointsLayer, true));
});

function updatePointsStyle(layer, sizeOnly=false) {
  if (!layer) return;
  layer.eachLayer(m => {
    const ec = m.feature?.properties?.EC;
    const fill = (pointMode === "ec") ? ecColor(ec) : monoColor;
    const style = sizeOnly ? { radius: pointSize } : { radius: pointSize, fillColor: fill };
    m.setStyle && m.setStyle(style);
  });
}

function buildPointPopup(p) {
  const rows = Object.entries(p || {}).map(([k,v]) =>
    `<tr><th style="text-align:left;padding-right:8px;white-space:nowrap;">${k}</th><td>${v ?? ""}</td></tr>`
  ).join("");
  return `<table class="small">${rows}</table>`;
}

function addDistrictRow(cityKey, dist) {
  const row = document.createElement('div');
  row.className = 'dist-row';

  const label = document.createElement('div');
  label.textContent = dist.display;

  row.append(label);
  row.append(document.createElement('div'));
  row.append(document.createElement('div'));

  const controls = document.createElement('div');
  controls.style.gridColumn = '1 / -1';
  controls.style.display = 'grid';
  controls.style.gridTemplateColumns = 'auto auto 1fr';
  controls.style.alignItems = 'center';
  controls.style.gap = '8px';
  controls.style.marginTop = '2px';

  const boundaryToggle = document.createElement('input');
  boundaryToggle.type = 'checkbox'; boundaryToggle.checked = true;
  const pointsToggle = document.createElement('input');
  pointsToggle.type = 'checkbox'; pointsToggle.checked = true;

  const bWrap = document.createElement('label'); bWrap.className='small';
  bWrap.append(boundaryToggle, document.createTextNode(' 区境'));
  const pWrap = document.createElement('label'); pWrap.className='small';
  pWrap.append(pointsToggle, document.createTextNode(' ポイント'));

  const fitBtn = document.createElement('button');
  fitBtn.className = 'fit-btn';
  fitBtn.textContent = '範囲へ';

  controls.append(bWrap, pWrap, fitBtn);
  row.append(controls);
  districtList.append(row);

  const state = { boundaryLayer:null, boundaryBounds:null, pointsLayer:null };
  activeDistricts[dist.key] = state;

  // ★修正箇所：区境データのURLを絶対パスに変換して取得
  const boundaryUrl = toAbsoluteUrl(dist.boundary);
  fetch(boundaryUrl, { cache: "no-store" })
    .then(r => r.json())
    .then(js => {
      state.boundaryLayer = L.geoJSON(js, {
        style: { color:"#ff0066", weight:3, fillOpacity:0 }
      }).addTo(map);
      state.boundaryBounds = state.boundaryLayer.getBounds();
    })
    .catch(e => console.warn("boundary 読み込み失敗:", boundaryUrl, e));

  // ★修正箇所：ポイントデータのURLを絶対パスに変換して取得
  const pointsUrl = toAbsoluteUrl(dist.points);
  fetch(pointsUrl, { cache: "no-store" })
    .then(r => r.json())
    .then(js => {
      state.pointsLayer = L.geoJSON(js, {
        pointToLayer: (f, latlng) => {
          const col = (pointMode === "ec") ? ecColor(f.properties?.EC) : monoColor;
          return L.circleMarker(latlng, {
            radius: pointSize, fillColor: col, color: "#000", weight: 1, fillOpacity: 0.9
          }).bindPopup(buildPointPopup(f.properties));
        }
      }).addTo(map);
    })
    .catch(e => console.warn("points 読み込み失敗:", pointsUrl, e));

  boundaryToggle.addEventListener('change', () => {
    const lay = state.boundaryLayer; if (!lay) return;
    if (boundaryToggle.checked) lay.addTo(map); else map.removeLayer(lay);
  });
  pointsToggle.addEventListener('change', () => {
    const lay = state.pointsLayer; if (!lay) return;
    if (pointsToggle.checked) lay.addTo(map); else map.removeLayer(lay);
  });
  fitBtn.addEventListener('click', () => {
    const b = state.boundaryBounds;
    if (b && b.isValid()) map.fitBounds(b.pad(0.1));
  });
}


/* ========= タブ描画処理 ========= */
function renderPrefTabs() {
  prefTabs.innerHTML = "";
  Object.keys(CATALOG).forEach(prefKey => {
    const pref = CATALOG[prefKey];
    const btn = document.createElement('div');
    btn.className = 'tab' + (prefKey===currentPref ? ' active' : '');
    btn.textContent = pref.display;
    btn.addEventListener('click', () => selectPref(prefKey));
    prefTabs.append(btn);
  });
}

function renderCityTabs() {
  cityTabs.innerHTML = "";
  if (!currentPref) return;
  const cities = CATALOG[currentPref].cities;
  Object.keys(cities).forEach(cityKey => {
    const city = cities[cityKey];
    const btn = document.createElement('div');
    btn.className = 'tab' + (cityKey===currentCity ? ' active' : '');
    btn.textContent = city.display;
    btn.addEventListener('click', () => selectCity(cityKey));
    cityTabs.append(btn);
  });
}

/* ========= UI有効/無効の切り替え ========= */
function setTilesUIEnabled(enabled) {
  Object.values(layerDefs).forEach(({chk, op, h, s, b}) => {
    [chk, op, h, s, b].map(id => document.getElementById(id))
                      .forEach(el => el.disabled = !enabled);
  });
}


/* ========= 選択ロジック ========= */
function selectPref(prefKey) {
  currentPref = prefKey;
  renderPrefTabs();
  const firstCity = Object.keys(CATALOG[prefKey].cities)[0];
  selectCity(firstCity);
}

function selectCity(cityKey) {
  currentCity = cityKey;
  renderCityTabs();

  const city = CATALOG[currentPref].cities[cityKey];
  map.setView(city.center, city.zoom);

  // マスク準備中はタイルUIを無効化
  setTilesUIEnabled(false);

  // ★修正箇所：市域マスクのURLを絶対パスに変換
  const maskUrl = toAbsoluteUrl(city.cityMask);
  
  cityMaskGeo = null;
  fetch(maskUrl, { cache: "no-store" })
    .then(r => r.json())
    .then(geo => {
      cityMaskGeo = geo;
      Object.values(tileLayers).forEach(l => l.setMask(cityMaskGeo, map));

      // ★修正箇所：各タイル画像のURLも絶対パスに変換してセット
      tileLayers.twi.setUrl(toAbsoluteUrl(city.tiles.twi));
      tileLayers.hand.setUrl(toAbsoluteUrl(city.tiles.hand));
      tileLayers.tikei.setUrl(toAbsoluteUrl(city.tiles.tikei));
      tileLayers.keikan.setUrl(toAbsoluteUrl(city.tiles.keikan));
      tileLayers.suiden.setUrl(toAbsoluteUrl(city.tiles.suiden));

      setTilesUIEnabled(true);

      // UIの状態を地図に反映
      Object.entries(layerDefs).forEach(([key, ids]) => {
        const chk = document.getElementById(ids.chk);
        const h = document.getElementById(ids.h);
        const s = document.getElementById(ids.s);
        const b = document.getElementById(ids.b);
        const op = document.getElementById(ids.op);
        const lay = tileLayers[key];

        lay.setOpacity(Number(op.value));
        lay.setFilter(Number(h.value), Number(s.value), Number(b.value));
        if (chk.checked) lay.addTo(map); else map.removeLayer(lay);
      });
      refreshLegends();
    })
    .catch(e => {
      console.warn("cityMask 読み込み失敗:", maskUrl, e);
      setTilesUIEnabled(true);
    });

  // 地区レイヤをリセットして再構築
  Object.values(activeDistricts).forEach(d => {
    if (d.boundaryLayer) map.removeLayer(d.boundaryLayer);
    if (d.pointsLayer) map.removeLayer(d.pointsLayer);
  });
  activeDistricts = {};
  districtList.innerHTML = "";
  city.districts.forEach(d => addDistrictRow(cityKey, d));
}


/* ========= アプリ初期化 ========= */
// ★修正箇所：データのカタログファイル(catalog.json)を本家から取得
const catalogUrl = BASE_URL + "data/catalog.json";

fetch(catalogUrl, { cache: "no-store" })
  .then(r => r.json())
  .then(cfg => {
    CATALOG = cfg;
    const firstPref = Object.keys(CATALOG)[0];
    // データ読み込み成功後に初期表示
    selectPref(firstPref);
  })
  .catch(e => {
    console.error("catalog.json の読み込みに失敗:", e);
    // エラー時はアラートを出す
    alert("データの読み込みに失敗しました。\n・インターネットに接続されていますか？\n・Live Serverで開いていますか？");
  });
  // 3. ★読み込み用の関数本体をここに定義
async function loadCloudData() {
  const gasUrl = "https://script.google.com/macros/s/AKfycbzMnm_Yj0AU10S5NRKDSe7s4jOnfAmfG1tNkW7yQMQiZa9VeC44th7TKKYBcVag_NZNTQ/exec"; // 発行したURLを貼る
  try {
    const response = await fetch(gasUrl);
    const cloudData = await response.json();
    console.log("クラウドから取得したデータ:", cloudData);
    
    // ここで取得したデータを、地図上の既存のマーカーに
    // 上書きしたり追加したりする処理を今後書いていきます。
  } catch (e) {
    console.warn("クラウドデータの取得に失敗:", e);
  }
}
  
 /* =======================================================
   ▼▼▼ 改修版：全項目対応・登録フロー ▼▼▼
   ======================================================= */

// 要素の取得
const dashboardScreen = document.getElementById('dashboardScreen');
const editScreen = document.getElementById('editScreen');
const closeBtn = document.getElementById('closeDashboardBtn');
const editBtn = document.getElementById('editBtn');
const cancelEditBtn = document.getElementById('cancelEditBtn');
const saveBtn = document.getElementById('saveBtn');

// 編集中のデータを保持する変数
let currentFeature = null; 
let tempPhotoData = null;

// ヘルパー関数: 値がなければ「-」を表示
const safeVal = (v) => (v !== undefined && v !== null && v !== "") ? v : "-";

// -------------------------------------------------------
// 1. ダッシュボードを開く (View Mode)
// -------------------------------------------------------
function openDashboard(props) {
  editScreen.style.display = 'none';
  dashboardScreen.style.display = 'block';

  const set = (id, val) => {
    const el = document.getElementById(id);
    if(el) el.textContent = safeVal(val);
  };

  // 基本
  set('db_field_id', props.field_id || props.ID);
  set('db_place_name', props['場所名']);
  set('db_description', props['固定説明']);
  set('db_date', props['採取日']);

  // 化学性
  // --- (前略) ---
  set('db_date', props['採取日']);

  /* ▼▼▼ ここを書き換え（化学性をゲージで表示） ▼▼▼ */
  
  // 各項目の最大値(max)は土壌の基準に合わせて適宜調整してください
  // colorFn: 値によって色を変える関数（例: pHが低いと赤、適正なら緑）
  
  // EC (0.0 ～ 1.5)
  renderGauge('gauge_ec', props.EC, 0, 1.5, (v) => {
    if(v > 1.2) return "#e74c3c"; // 高すぎ（赤）
    if(v > 0.8) return "#f1c40f"; // 注意（黄）
    return "#2ecc71"; // 正常（緑）
  });

  // pH (3.0 ～ 9.0)
  renderGauge('gauge_ph', props.pH, 3.0, 9.0, (v) => {
    if(v < 4.5 || v > 8.0) return "#e74c3c"; // 異常（赤）
    if(v < 5.5 || v > 7.5) return "#f1c40f"; // 注意（黄）
    return "#2ecc71"; // 正常（緑）
  });

  // CEC (0 ～ 50)
  renderGauge('gauge_cec', props.CEC, 0, 50);

  // H, C, N (仮に 0 ～ 5.0 と設定。実情に合わせて変えてください)
  renderGauge('gauge_h', props.H, 0, 2.0);
  renderGauge('gauge_c', props.C, 0, 5.0);
  renderGauge('gauge_n', props.N, 0, 1.0);

  /* ▲▲▲ 書き換えここまで ▲▲▲ */



  // 物理・生物性
  set('db_hardness', props['硬度']);
  set('db_hydrophobicity', props['疎水性']);
  set('db_aggregate', props['団粒']);
  set('db_organic', props['有機物量']);
  set('db_biotrex', props['BIOTREX']);

  // 分析
  set('db_issues', props['主な課題']);
  set('db_solutions', props['改善策']);

  // 写真
  const photoContainer = document.getElementById('db_photo_container');
  const photoImg = document.getElementById('db_photo_img');
  if (props._photoData) {
    photoImg.src = props._photoData;
    photoContainer.style.display = 'block';
  } else {
    photoContainer.style.display = 'none';
    photoImg.src = "";
  }
}

// -------------------------------------------------------
// 2. 編集画面を開く (Edit Mode)
// -------------------------------------------------------
function openEditScreen(feature) {
  currentFeature = feature;
  const props = feature.properties;

  dashboardScreen.style.display = 'none';
  editScreen.style.display = 'block';

  // ID表示（編集不可）
  document.getElementById('disp_field_id').textContent = props.field_id || props.ID || "新規";

  // フォームへの値セット関数
  const setVal = (id, key) => {
    document.getElementById(id).value = props[key] !== undefined ? props[key] : "";
  };

  // 基本
  setVal('input_place_name', '場所名');
  setVal('input_description', '固定説明');
  setVal('input_date', '採取日');

  // 化学性
  setVal('input_ec', 'EC');
  setVal('input_ph', 'pH');
  setVal('input_cec', 'CEC');
  setVal('input_h', 'H');
  setVal('input_c', 'C');
  setVal('input_n', 'N');

  // 物理・生物性
  setVal('input_hardness', '硬度');
  setVal('input_hydrophobicity', '疎水性');
  setVal('input_aggregate', '団粒');
  setVal('input_organic', '有機物量');
  setVal('input_biotrex', 'BIOTREX');

  // 分析
  setVal('input_issues', '主な課題');
  setVal('input_solutions', '改善策');

  // 写真プレビュー
  const preview = document.getElementById('preview_photo');
  const fileInput = document.getElementById('input_photo');
  fileInput.value = ""; 
  tempPhotoData = props._photoData || null;

  if (tempPhotoData) {
    preview.src = tempPhotoData;
    preview.style.display = 'block';
  } else {
    preview.style.display = 'none';
  }
}

// -------------------------------------------------------
// 3. イベントハンドラ
// -------------------------------------------------------

// 閉じる（地図に戻る）
closeBtn.addEventListener('click', () => {
  dashboardScreen.style.display = 'none';
});

// 編集ボタン
editBtn.addEventListener('click', () => {
  if (currentFeature) openEditScreen(currentFeature);
});

// キャンセルボタン
cancelEditBtn.addEventListener('click', () => {
  editScreen.style.display = 'none';
  // もし登録済みデータならダッシュボードに戻すなどの工夫も可能
  // ここでは地図に戻る挙動にします
});

// 写真選択
document.getElementById('input_photo').addEventListener('change', function(e) {
  const file = e.target.files[0];
  if (file) {
    const reader = new FileReader();
    reader.onload = function(evt) {
      tempPhotoData = evt.target.result;
      const preview = document.getElementById('preview_photo');
      preview.src = tempPhotoData;
      preview.style.display = 'block';
    };
    reader.readAsDataURL(file);
  }
});

// 保存ボタン
saveBtn.addEventListener('click', async () => {
  if (!currentFeature) return;

  const p = currentFeature.properties;
  
  // 入力値の取得と保存
  const getVal = (id) => document.getElementById(id).value;
  
  p['場所名'] = getVal('input_place_name');
  p['固定説明'] = getVal('input_description');
  p['採取日'] = getVal('input_date');

  p['EC'] = getVal('input_ec');
  p['pH'] = getVal('input_ph');
  p['CEC'] = getVal('input_cec');
  p['H'] = getVal('input_h');
  p['C'] = getVal('input_c');
  p['N'] = getVal('input_n');

  p['硬度'] = getVal('input_hardness');
  p['疎水性'] = getVal('input_hydrophobicity');
  p['団粒'] = getVal('input_aggregate');
  p['有機物量'] = getVal('input_organic');
  p['BIOTREX'] = getVal('input_biotrex');

  p['主な課題'] = getVal('input_issues');
  p['改善策'] = getVal('input_solutions');

  if (tempPhotoData) {
    p._photoData = tempPhotoData;
  }
  p._isRegistered = true;

  const gasUrl = "https://script.google.com/macros/s/AKfycbzMnm_Yj0AU10S5NRKDSe7s4jOnfAmfG1tNkW7yQMQiZa9VeC44th7TKKYBcVag_NZNTQ/exec" ; // ★ここにURLを貼る
  
  // 送信用のデータオブジェクト作成
  const sendData = {
    id: p.field_id || p.ID,
    place_name: p['場所名'],
    date: p['採取日'],
    ec: p['EC'],
    ph: p['pH'],
    cec: p['CEC'],
    h: p['H'],
    c: p['C'],
    n: p['N'],
    hardness: p['硬度'],
    hydrophobicity: p['疎水性'],
    aggregate: p['団粒'],
    organic: p['有機物量'],
    biotrex: p['BIOTREX'],
    issues: p['主な課題'],
    solutions: p['改善策']
  };

  try {
    // ボタンを無効化して連打防止
    saveBtn.disabled = true;
    saveBtn.textContent = "送信中...";

    await fetch(gasUrl, {
      method: "POST",
      body: JSON.stringify(sendData)
    });
    
    console.log("スプレッドシートへの保存完了");
  } catch (e) {
    console.error("送信エラー:", e);
    alert("スプレッドシートへの保存に失敗しました。");
  } finally {
    saveBtn.disabled = false;
    saveBtn.textContent = "保存してダッシュボードへ";
  }

  // 3. ダッシュボードを表示（元の処理）

  openDashboard(p);
});

// -------------------------------------------------------
// 4. 地図クリックの上書き（変更なし）
// -------------------------------------------------------
const originalGeoJson = L.geoJSON;
L.geoJSON = function (data, options) {
  if (!options) options = {};
  const originalPointToLayer = options.pointToLayer;

  options.pointToLayer = function (feature, latlng) {
    let layer;
    if (originalPointToLayer) {
      layer = originalPointToLayer(feature, latlng);
    } else {
      layer = L.marker(latlng);
    }

    layer.off('click');
    layer.unbindPopup();

    layer.on('click', () => {
      const props = feature.properties;
      currentFeature = feature;

      // 登録済みならダッシュボード、未登録なら編集画面へ
      if (props._isRegistered) {
        openDashboard(props);
      } else {
        openEditScreen(feature);
      }
    });
    return layer;
  };
  return originalGeoJson.call(this, data, options);
};

/* ========= ゲージ描画用の関数 ========= */
function renderGauge(id, value, min, max, colorFn) {
  const path = document.getElementById(id + '_path');
  const text = document.getElementById(id + '_val');
  
  if (!path || !text) return;

  // 値がない場合はリセット
  if (value === undefined || value === null || value === "") {
    text.textContent = "-";
    path.style.strokeDasharray = `0, 999`; // 0%
    return;
  }

  // 数値を表示
  const numVal = Number(value);
  text.textContent = numVal;

  // 割合(0.0〜1.0)を計算
  let ratio = (numVal - min) / (max - min);
  if (ratio < 0) ratio = 0;
  if (ratio > 1) ratio = 1;

  // SVGの円周計算（半径40の半円）
  // 円周 = 2 * π * 40 ≈ 251.2
  // 半円なので最大長は約 126
  const maxLen = 126;
  const currentLen = maxLen * ratio;

  // stroke-dasharray でメーターの長さを指定
  path.style.strokeDasharray = `${currentLen}, 999`;

  // 色を変える（指定があれば）
  if (colorFn) {
    path.style.stroke = colorFn(numVal);
  } else {
    path.style.stroke = "#0a66c2"; // デフォルト青
  }
}

/* --- パネル開閉のボタン処理 --- */
const panelEl = document.getElementById('panel');
const toggleBtn = document.getElementById('togglePanelBtn');

if (toggleBtn && panelEl) {
  toggleBtn.addEventListener('click', () => {
    panelEl.classList.toggle('collapsed');
    
    // ボタンの矢印向きを入れ替える
    if (panelEl.classList.contains('collapsed')) {
      toggleBtn.textContent = '▶';
    } else {
      toggleBtn.textContent = '◀';
    }
  });

  // ボタンをクリックした時に地図が動かないようにする設定
  L.DomEvent.disableClickPropagation(toggleBtn);
}