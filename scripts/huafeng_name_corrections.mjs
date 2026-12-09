// Keep OSM geometry and height evidence when applying reviewed building names.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const corrections = {
  "hf-bldg-0115": ["研究生宿舍", "dorm", 1],
  "hf-bldg-0104": ["理科楼（A、B、C栋）", "teaching", 2],
  "hf-bldg-0102": ["西华师范大学教育信息技术中心", "service", 3],
  "hf-bldg-0042": ["第三学生食堂", "canteen", 4],
  "hf-bldg-0112": ["22公寓、23公寓", "dorm", 4],
  "hf-bldg-0114": ["24学舍", "dorm", 4],
  "hf-bldg-0103": ["灯光球场", "landmark", 4],
  "hf-bldg-0099": ["地理科学学院", "teaching", 5],
  "hf-bldg-0100": ["西华师范大学档案馆", "service", 5],
  "hf-bldg-0101": ["西华师范大学档案馆（附属楼块）", "service", 5],
};

const mapReviewDate = "2026-12-09";
const westRiverPlan = {
  title: "西华师范大学华凤校区西河片区平面图",
  url: "https://yjsy.cwnu.edu.cn/__local/7/9A/B9/FBD6E65B27830C8C7888BEDB864_551DAA17_2D060.jpg",
};
const westMountainPlan = {
  title: "西华师范大学华凤校区西山片区平面图",
  url: "https://yjsy.cwnu.edu.cn/__local/1/8A/52/81006E434D91097AE1868C21FAA_26B72901_404FE.jpg",
};
const amapChaoyangGate = { title: "高德地图 · 朝阳门周边", url: "https://www.amap.com/place/B03310PWIV" };
const tencentChaoyangGate = { title: "腾讯地图 · 朝阳门周边", url: "https://map.qq.com/?center=106.0694%2C30.8187&l=18" };
const tencentChaoyangBuilding = { title: "腾讯地图 · 朝阳楼周边", url: "https://map.qq.com/?center=106.0683%2C30.8210&l=18" };
const officeEvidence = [amapChaoyangGate, tencentChaoyangGate, westRiverPlan];
const chaoyangEvidence = [tencentChaoyangBuilding, westRiverPlan];
const partNote = "括号内为楼块位置说明。";

// Use OSM references so a changed build order cannot move a name to another footprint.
const publicMapNames = {
  "way/1350180890": ["桃园餐厅", "canteen", [
    { title: "腾讯地图 · 桃园餐厅与游泳池", url: "https://map.qq.com/?center=106.0724%2C30.8241&l=18" },
    { title: "西华师范大学 2024 年考点须知", url: "https://www.chinakaoyan.com/info/article/id/526477.shtml" },
  ], "对应西河片区校园东北端、游泳池西北侧楼块。"],
  "way/1412385686": ["朝阳楼（北侧楼块）", "teaching", chaoyangEvidence, partNote],
  "relation/18526503": ["朝阳楼（东翼）", "teaching", chaoyangEvidence, partNote],
  "relation/18526502": ["朝阳楼（西翼）", "teaching", chaoyangEvidence, partNote],
  "way/1349747270": ["办公大楼（东北侧楼块）", "landmark", officeEvidence, partNote],
  "way/1349747271": ["办公大楼（主体楼块）", "landmark", officeEvidence, partNote],
  "way/1349747268": ["办公大楼（西南侧楼块）", "landmark", officeEvidence, partNote],
  "way/1354345691": ["音乐厅", "landmark", [amapChaoyangGate, tencentChaoyangGate], "对应朝阳门西北、音乐楼南侧的低层楼块。"],
  "way/1350180902": ["致远楼", "teaching", [
    { title: "腾讯地图 · 西山片区致远楼周边", url: "https://map.qq.com/?center=106.0679%2C30.8145&l=18" },
    westMountainPlan,
  ], "即原田家炳教学楼 A 栋，位于宁静楼西北侧。"],
};

export function applyNameCorrections(outDir) {
  const manifestPath = path.join(outDir, "manifest.json");
  const reviewPath = path.join(outDir, "buildings-review.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const review = JSON.parse(fs.readFileSync(reviewPath, "utf8"));
  let reviewedAt = "2026-11-24";
  for (const feature of manifest.features) {
    const userCorrection = corrections[feature.id];
    const mapCorrection = publicMapNames[feature.osmRef];
    let note;
    let references;
    if (userCorrection) {
      const [name, category, image] = userCorrection;
      Object.assign(feature, { name, category, nameSource: { type: "user-annotation", date: "2026-11-24", image } });
      note = "名称依据用户于 2026-11-24 提供的校园截图标注；几何轮廓与高度仍沿用 OSM 模型。";
    } else if (mapCorrection && (feature.verification === "candidate" || feature.nameSource?.type === "public-map")) {
      const [name, category, sources, locationNote] = mapCorrection;
      Object.assign(feature, { name, category, nameSource: { type: "public-map", date: mapReviewDate } });
      references = sources;
      note = `名称依据公开地图或校园平面图核对。${locationNote}建筑轮廓与高度沿用 OSM 模型。`;
      reviewedAt = mapReviewDate;
    } else {
      continue;
    }
    feature.verification = "named";
    const evidence = review.features.find(entry => entry.id === feature.id);
    evidence.modelName = feature.name;
    evidence.nameSource = feature.nameSource;
    if (references) evidence.references = references;
    evidence.issues = evidence.issues.filter(issue => !issue.includes("未填写楼名"));
    if (!evidence.issues.includes(note)) evidence.issues.unshift(note);
  }
  // The footprint is one connected mesh. These are label/focus regions, not surveyed partitions.
  manifest.features.find(f => f.id === "hf-bldg-0104").parts = [
    { suffix: "a", name: "理科楼A栋", centerLocalEN: [453, -253], boundsLocalEN: [433, -292, 475.4, -219.5] },
    { suffix: "b", name: "理科楼B栋", centerLocalEN: [443, -315], boundsLocalEN: [412, -332.5, 475.4, -292] },
    { suffix: "c", name: "理科楼C栋", centerLocalEN: [380, -256], boundsLocalEN: [356.6, -311.6, 433, -222.8] },
  ];
  review.reviewedAt = reviewedAt;
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
  fs.writeFileSync(reviewPath, JSON.stringify(review, null, 2) + "\n");

  const landmarksPath = path.join(outDir, "landmarks.json");
  const landmarks = JSON.parse(fs.readFileSync(landmarksPath, "utf8"));
  const gateCorrections = [
    { id: "gate-phase2-east", name: "南门", image: 1 },
    { id: "gate-phase1-south", name: "朝阳门", image: 2 },
    { id: "gate-dongliang", name: "栋梁门", image: 1, positionLocal: [568.1, 0, 310.2] },
    { id: "gate-zhida", name: "智达门", image: 2, positionLocal: [687.3, 0, -297.5] },
  ];
  for (const correction of gateCorrections) {
    let gate = landmarks.landmarks.find(entry => entry.id === correction.id);
    if (!gate) {
      gate = { id: correction.id };
      landmarks.landmarks.push(gate);
    }
    gate.name = correction.name;
    if (correction.positionLocal) gate.positionLocal = correction.positionLocal;
    gate.status = "approximate";
    gate.nameSource = { type: "user-annotation", date: "2026-11-24", batch: "campus-gates", image: correction.image };
    gate.note = correction.positionLocal
      ? "名称与位置依据用户于 2026-11-24 提供的校门截图，在现有模型对应道路交汇处示意标注；点位未经实测，请以现场出入口为准。"
      : "名称依据用户于 2026-11-24 提供的校门截图校正；位置保留原 OpenStreetMap 道路/门禁节点示意坐标，请以现场出入口为准。";
  }
  fs.writeFileSync(landmarksPath, JSON.stringify(landmarks, null, 2) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  applyNameCorrections(path.resolve("app/static/maps/huafeng-campus"));
}
