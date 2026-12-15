---
name: plant-catalog-curator
description: >-
  Curate, validate, and publish new plant botanical profiles directly into the Plants Tracker
  DynamoDB plants-catalog table, or promote user-requested plants from the plants-staging table.
  Use this skill whenever the user asks to add a new plant to the master database, curate plant
  care data, or promote pending plants from staging.
---

# Plant Catalog Curator (`plants-catalog`)

Use this skill whenever adding new plants to the Plants Tracker master catalog (`plants-catalog` DynamoDB table) or promoting user-requested plants from the `plants-staging` DynamoDB table.

---

## 1. Core Workflow (Advisor First)

1. **Gather Input / Check Existing Catalog & Staging:**
   - Query the live `plants-catalog` DynamoDB table to check existing `plantId`s and `normalizedName`s so there are no duplicates:
     ```powershell
     aws dynamodb scan --table-name plants-catalog --projection-expression "plantId, #n, #g, scientificName" --expression-attribute-names '{"#n":"name","#g":"group"}' --region us-east-1 --profile admin
     ```
   - If the user asks to review requested/staged plants, scan `plants-staging` first:
     ```powershell
     aws dynamodb scan --table-name plants-staging --region us-east-1 --profile admin
     ```
   - Otherwise, start from the plant name(s) specified by the user.
2. **Evaluate All 3 Environments & Suitability:**
   - **MANDATORY:** Every plant species is stored as **one** catalog item with complete care data for **all 3 growing environments** inside `variants`:
     1. `'indoor'` *(Indoor)*
     2. `'outdoor-potted'` *(Outdoor Potted / Patio Container)*
     3. `'outdoor-garden'` *(Garden Bed / Raised Bed)*
   - **Environment Suitability Check:** Explicitly evaluate whether each environment is actually good for the plant (tailored to **USDA Hardiness Zone 8b/9a — Austin, TX** for outdoor variants, and standard home conditions for indoor):
     - `'ideal'` — The plant naturally thrives here with standard care.
     - `'possible'` — Can be grown here with extra care/equipment (include a `warning` noting the caveat, e.g., grow lights, hand pollination, winter frost cloth, or large container).
     - `'not-recommended'` — Botanically unsuitable for this environment. **MUST** include a clear `warning` (at least 15 chars) explaining *why* so the UI calls it out prominently if a user selects it.
   - **Canonical Examples:**
     - **Luffa (`Luffa aegyptiaca`):** `outdoor-garden: 'ideal'`, `outdoor-potted: 'possible'` (needs 15–20 gal container + heavy trellis), `indoor: 'not-recommended'` (*"Vigorous vining cucurbit needing full outdoor sun, heavy trellising, and pollination—not viable indoors"*).
     - **Delicate Indoor Tropicals (e.g., Fittonia, Calathea, Ficus):** `indoor: 'ideal'`, `outdoor-potted: 'possible'` (shaded patio in warm months only; bring in below 55°F), `outdoor-garden: 'not-recommended'` (*"Scorches in Texas outdoor sun and dies in winter freezes—keep potted or indoors"*).
     - **Tomato (`Solanum lycopersicum`):** `outdoor-garden: 'ideal'`, `outdoor-potted: 'ideal'`, `indoor: 'possible'` (*"Requires dwarf/determinate variety, strong full-spectrum grow lights, and hand pollination indoors"*).
3. **Draft Complete `PlantDef` Entries:**
   - Construct the complete botanical profile matching every schema rule in **Section 2** below.
   - Present the proposed `PlantDef` entry (highlighting each environment's `suitability` and any `not-recommended` warnings) to the user for review and wait for explicit approval before writing to DynamoDB.
4. **Validate & Publish Directly to DynamoDB (`plants-catalog`):**
   - Do **not** add new plants to static TypeScript files (`plants.ts` or `catalog-seed.ts`); `plants-catalog` in DynamoDB is the single source of truth at runtime.
   - Write the approved `PlantDef` array (or single object) to a temporary JSON file (e.g., `<scratchDir>/new-plants.json`) and run the bundled zero-dependency curator script [`scripts/upsert-catalog.cjs`](scripts/upsert-catalog.cjs):
     ```powershell
     # 1. Dry-run (validates all 3 variants, suitability warnings, canonical fertilizers, and checks live DynamoDB for collisions)
     node .agents/skills/plant-catalog-curator/scripts/upsert-catalog.cjs "<scratchDir>/new-plants.json" --dry-run

     # 2. Live upsert into DynamoDB plants-catalog (add --promote-staging to also mark plants-staging rows promoted & upgrade Coming Soon cards)
     node .agents/skills/plant-catalog-curator/scripts/upsert-catalog.cjs "<scratchDir>/new-plants.json" --promote-staging --profile admin
     ```
     *(Pass `--allow-overwrite` if intentionally updating an existing plant in `plants-catalog`. Note: `upsert-catalog.cjs` automatically mirrors the default `group` variant's care fields onto top-level attributes for backwards compatibility.)*
5. **Pair with Botanical Image Generation:**
   - Activate the `plant-image-generator` skill ([`../plant-image-generator/SKILL.md`](../plant-image-generator/SKILL.md)) to generate and upload `/plants/<id>.jpg` if the photograph does not exist yet.

---

## 2. Master Plant Schema & Field Rules (`PlantDef`)

Every plant in `plants-catalog` (matching [`PlantDef` in `apps/plants/src/data/plants.ts`](../../../apps/plants/src/data/plants.ts)) must conform to the following structure and domain constraints (tailored for **USDA Hardiness Zone 8b/9a — Austin, TX** for outdoor variants):

### A. Shared Species Identity & Lifecycle (Top-Level)
| Field | Type | Required | Rules & Examples |
| :--- | :--- | :--- | :--- |
| `id` / `plantId` | `string` | **Yes** | Lowercase kebab-case slug (`'monstera-deliciosa'`, `'ficus-burgundy'`). Stored as `plantId` PK in `plants-catalog`. |
| `name` | `string` | **Yes** | **Clean real common name ONLY** (`'Monstera'`, `'Orange'`, `'Curry Leaf'`, `'Frankie Fittonia'`). **Never** include parenthetical ages (`Moringa (2yr)` ❌), pot sizes (`Orange (9in)` ❌), or colloquial brackets. |
| `scientificName` | `string` | **Yes** | Accurate Latin binomial with cultivar in single quotes if applicable (`'Monstera deliciosa'`, `"Ficus elastica 'Burgundy'"`, `"Pilea spruceana 'Silver Tree'"`). |
| `emoji` | `string` | **Yes** | Single representative botanical emoji (`'🌿'`, `'🪴'`, `'🌺'`, `'🍅'`, `'🍋'`). |
| `imageUrl` | `string` | **Yes** | Always `'/plants/<id>.jpg'` (matching `plantId`). |
| `group` | `PlantGroup` | **Yes** | Default/primary recommended group (`'indoor'`, `'outdoor-potted'`, or `'outdoor-garden'`). Must NOT have `suitability: 'not-recommended'`. |
| `bestTimeToPlantSeed` | `string` | When applicable | Austin/Zone 8b–9a sowing window (`'Feb-Apr, Aug-Sep'`, `'Mar-May'`, `'Spring'`). |
| `bestTimeToTransplant` | `string` | Recommended | Best repotting/transplanting window (`'Mar-May'` for indoor houseplants; `'Mar-Apr, Sep-Oct'` for outdoor crops). |
| `seedToFruitTime` | `string` | Crops/Fruits | Days or years to harvest (`'60-80 days'`, `'90-110 days'`). |
| `bloomingSeason` | `string` | Flowering/Crops | e.g., `'Spring-Summer'`, `'Year-round (warm months)'`, `'Rare (indoors)'`. |
| `fruitingSeason` | `string` | Crops/Fruits | e.g., `'Summer-Fall'`, `'Late Fall-Winter'`. |

### B. Required Environment Variants (`variants.indoor`, `variants['outdoor-potted']`, `variants['outdoor-garden']`)
Every single plant must define all 3 keys under `variants`, and **at least one** variant must have `suitability: 'ideal'`.

| Field | Type | Applicability | Rules & Examples |
| :--- | :--- | :--- | :--- |
| `suitability` | `'ideal' \| 'possible' \| 'not-recommended'` | **All 3 variants** | Botanical viability in that environment (Zone 8b/9a for outdoor). |
| `warning` | `string` | **REQUIRED** when `'not-recommended'`; recommended for `'possible'` caveats | Short alert shown in Add Plant modal and on card front (do not prefix with `⚠️`). Explain *why* the environment is unsuitable or what extra care is required. |
| `lightRequirements` | `string` | **All 3 variants (identical)** | Species biological light level + Lux range (must be **identical across all 3 variants**; put environment-specific placement tips like south window/grow light or Austin afternoon shade in `notes` or `warning`). |
| `waterFreqDays` | `[number, number]` | **All 3 variants** | `[min, max]` days between standard top waterings. Outdoor pots dry fastest (`indoor >= outdoor-potted` and `outdoor-garden >= outdoor-potted`). |
| `selfWatering` | `'ideal' \| 'caution' \| 'never'` | **Required** for `indoor` & `outdoor-potted` (**must match** between both). **Omit** for `outdoor-garden`. | • `'ideal'`: Moisture-loving tropicals/herbs (Prayer Plant, Peace Lily, Pothos, Mint).<br>• `'caution'`: Plants needing airy bark/perlite mix and brief dry reservoir intervals (Ficus, Monstera, Begonia).<br>• `'never'`: Succulents, cacti, bulbs, taproots, or rot-prone species (Snake Plant, ZZ, Citrus, Peperomia, Dracaena). |
| `selfWaterFreqDays` | `[number, number]` | **Required** for `indoor` & `outdoor-potted` if `selfWatering` is `'ideal'` or `'caution'`. **Omit** if `'never'` or `outdoor-garden`. | `[min, max]` days between reservoir refills (typically `~2x` the standard watering interval for that environment). |
| `selfWateringNote` | `string` | **Required** for `indoor` & `outdoor-potted`. **Omit** for `outdoor-garden`. | 1–2 sentences explaining self-watering guidance for that environment. |
| `fertFreqDays` | `[number, number]` | **All 3 variants** | Primary fertilizer interval in days (e.g., `[14, 28]` or `[28, 30]`). |
| `fertRecommendation` | `string` | **All 3 variants** | Must be one of the 7 canonical fertilizer names below. |
| `fertFreqDays2` | `[number, number]` | Optional | Secondary supplement interval (e.g., `[28, 30]` for `'Epsom salt'` or `'Bone meal'`). Keep consistent across variants when biologically needed. |
| `fertRecommendation2` | `string` | Optional | Secondary canonical fertilizer name (paired with `fertFreqDays2`). |
| `altFertilizers` | `string[]` | Recommended | Array of 1–2 alternative canonical fertilizers. |
| `soilType` | `string` | **All 3 variants** | Specific soil recipe preserving specialty chemistry/media (e.g., acidic pH 4.5–5.2 for blueberries, chunky orchid bark for epiphytes, gritty mix for succulents). Keep `indoor` and `outdoor-potted` consistent unless justified. |
| `pebbleRule` | `string` | **Required** for `indoor` & `outdoor-potted`. Optional for `outdoor-garden`. | Full descriptive guidance sentence on surface pebbles/top dressing (never 1-word stubs like `"avoid"`). |
| `notes` | `string[]` | **All 3 variants** (2–4 items) | Concise, high-signal care bullets tailored to that environment (including Austin heat/cold threshold and pet toxicity). **Do not** repeat `warning` verbatim in `notes`. |

### C. Canonical Fertilizer Names
All fertilizer recommendations across all 3 variants **must** use the exact canonical names from the app's fertilizer inventory:

1. `'Schultz (10-15-10)'` *(liquid all-purpose indoor/patio drops)*
2. `'Espoma Indoor! Liquid Plant Food'` *(gentle organic indoor liquid)*
3. `'AgroThrive General'` *(organic liquid general purpose)*
4. `'Espoma Garden-tone'` *(granular organic vegetable & herb food)*
5. `'Bone meal'` *(phosphorus/calcium for bulbs, root crops, fruiting/blooming)*
6. `'Blood meal'` *(high-nitrogen for leafy greens, curry leaf, heavy vegetative feeders)*
7. `'Epsom salt'` *(magnesium sulfate supplement for tomatoes, peppers, roses, hibiscus)*

---

## 3. Complete 3-Variant Reference Example

```json
{
  "id": "tomato",
  "name": "Tomato",
  "scientificName": "Solanum lycopersicum",
  "emoji": "🍅",
  "imageUrl": "/plants/tomato.jpg",
  "group": "outdoor-garden",
  "bestTimeToPlantSeed": "Jan-Feb, Jun-Jul",
  "bestTimeToTransplant": "Mar-Apr, Aug-Sep",
  "seedToFruitTime": "60-85 days",
  "bloomingSeason": "Spring, Early Fall",
  "fruitingSeason": "Late Spring-Early Summer, Fall",
  "variants": {
    "outdoor-garden": {
      "suitability": "ideal",
      "lightRequirements": "Full Sun (30,000–100,000+ Lux)",
      "waterFreqDays": [2, 3],
      "fertFreqDays": [14, 21],
      "fertRecommendation": "Espoma Garden-tone",
      "fertFreqDays2": [28, 30],
      "fertRecommendation2": "Epsom salt",
      "altFertilizers": ["Bone meal", "AgroThrive General"],
      "soilType": "Deep, compost-rich raised bed loam (pH 6.2–6.8) with generous organic matter",
      "notes": [
        "Water deeply at the soil line to prevent fungal leaf blight and blossom-end rot",
        "Fruit set pauses above 92°F in Austin summers—provide afternoon shade cloth",
        "Leaves and stems are toxic to cats and dogs 🐾 (ripe fruit is safe)"
      ]
    },
    "outdoor-potted": {
      "suitability": "ideal",
      "lightRequirements": "Full Sun (30,000–100,000+ Lux)",
      "waterFreqDays": [1, 2],
      "fertFreqDays": [14, 14],
      "fertRecommendation": "AgroThrive General",
      "fertFreqDays2": [28, 30],
      "fertRecommendation2": "Epsom salt",
      "altFertilizers": ["Espoma Garden-tone", "Bone meal"],
      "selfWatering": "ideal",
      "selfWaterFreqDays": [4, 7],
      "selfWateringNote": "Consistent reservoir moisture in a large 10–15 gal self-watering container prevents blossom-end rot and summer wilt.",
      "soilType": "Rich container potting mix (70% potting soil, 20% compost, 10% perlite)",
      "pebbleRule": "Use 2 inches of straw or bark mulch instead of rocks to keep container roots cool.",
      "notes": [
        "Use a minimum 10–15 gallon container with a sturdy cage or stake",
        "Check soil daily in Austin heat; potted tomatoes dry out fast",
        "Leaves and stems are toxic to cats and dogs 🐾"
      ]
    },
    "indoor": {
      "suitability": "possible",
      "warning": "Needs a compact/dwarf variety, strong full-spectrum grow lights (14–16 hrs/day), and gentle hand pollination",
      "lightRequirements": "Full Sun (30,000–100,000+ Lux)",
      "waterFreqDays": [3, 5],
      "fertFreqDays": [14, 21],
      "fertRecommendation": "Schultz (10-15-10)",
      "altFertilizers": ["Espoma Indoor! Liquid Plant Food", "AgroThrive General"],
      "selfWatering": "ideal",
      "selfWaterFreqDays": [7, 10],
      "selfWateringNote": "Self-watering planters work very well indoors for dwarf/micro tomato cultivars.",
      "soilType": "Lightweight sterile indoor potting mix with 25% perlite for root aeration",
      "pebbleRule": "Bare soil is best indoors to monitor moisture and deter fungus gnats.",
      "notes": [
        "Choose micro-dwarf or patio bush varieties (e.g. Tiny Tim, Red Robin) for indoor growing",
        "Gently tap or vibrate open flowers every few days to pollinate without wind or bees",
        "Leaves and stems are toxic to cats and dogs 🐾"
      ]
    }
  }
}
```
