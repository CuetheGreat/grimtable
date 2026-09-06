# Art asset shopping list

Everything below is currently drawn procedurally (inline SVG or CSS) in the "midcentury gothic /
Saul Bass horror one-sheet" style — flat, two-ink, hard angles, poster gothic type. Monster art is
excluded: that's already sourced free from the D&D 5e API (`src/ui/art/monsterImage.ts`) and isn't
part of this list.

For each item: what it replaces, the file(s) to wire it into, and a buying spec. Palette reference
is at the bottom — hand it to whoever you're commissioning/buying from so new art reads as one
system with the CSS-drawn chrome that stays.

---

## 1. Class sigils — 12 images

**Replaces:** `src/ui/art/Sigil.tsx` — hand-drawn stroke icons (crossed swords, dagger, wizard
hat+star, etc.) for Barbarian, Bard, Cleric, Druid, Fighter, Monk, Paladin, Ranger, Rogue,
Sorcerer, Warlock, Wizard.

**Used:** party cards and combat tokens (26–34px), party-wizard tabs (28px) and panel header
(44–56px), the landing-page roster band (26px), the end-of-run party list (22px).

**Spec:**
- 12 icons, one per class above.
- Square canvas, **1:1**, deliver at 256×256 min (crisp down to ~22px).
- **SVG preferred** (recolors via CSS `currentColor`); PNG with transparency as a fallback.
- Flat/line icon style, 2 tones max (a stroke + optional fill) — no gradients, no photographic
  shading. A "tarot card major arcana" or "heraldic charge" icon pack in a woodcut/linocut style
  is the closest existing genre match.
- Must read correctly at ~22px (it's used that small in the wizard tabs) — avoid fine detail.

---

## 2. Room-kind glyphs — 10 images

**Replaces:** `src/ui/art/RoomGlyph.tsx` — icons for `entrance`, `combat`, `elite`, `boss`, `rest`,
`treasure`, `shop`, `event`, `puzzle`, `shrine`.

**Used:** the room banner (26–30px + a 128px oversized watermark, see §3), the descent map
(14–16px dots), the map legend (14px).

**Spec:** same as §1 — 10 icons, square 1:1, SVG preferred, 2-tone flat/line style, legible at
14px. Suggested subjects if you're briefing an artist: entrance (archway), combat (crossed
blades), elite (crossed blades + a mark), boss (skull), rest (campfire/flame), treasure (chest),
shop (coin/scales), event (a rune circle), puzzle (a mechanism/gear), shrine (an altar).

---

## 3. Room establishing scenes — up to 10 wide illustrations *(optional upgrade)*

**Replaces:** `src/ui/art/RoomBand.tsx` — currently just an oversized, faded room glyph (§2) as a
watermark over a flat gradient. A real illustrated banner per room kind would be a genuine step up
in production value; this is the highest-impact optional buy on this list.

**Used:** one wide banner at the top of the center column, every room.

**Spec:**
- Up to 10 scenes, one per room kind (see the list in §2).
- **Wide/letterbox aspect**, roughly **3:1 to 4:1** (banner is ~76–110px tall, full column width —
  design for e.g. 1600×450). Deliver as PNG or WebP; JPEG is fine if there's no transparency need.
- Flat poster/woodcut illustration, muted 2–3 color palette per scene (see palette below) — not
  painterly/photoreal. Think WPA-era poster art or a horror-film title card, not fantasy-game
  splash art.
- No text baked in — the room name renders in code over the left side of the banner.
- Composition: keep the **right two-thirds visually open** (lower detail/contrast) since a glyph
  icon + the room name sit on the left third; a strong silhouette/subject on the right reads well
  as the banner's focal point.

---

## 4. The Grimtable crest — 1 image

**Replaces:** `src/ui/art/Crest.tsx` — a rayed lozenge with a skull and crossed picks.

**Used:** oversized (168px) on the landing hero, small (30px) inline in the run/hub/wizard
topbars, large (140px) on the victory/defeat screen.

**Spec:**
- 1 mark, square 1:1, SVG preferred (must recolor via `currentColor` — it's shown in brass on
  victory, bone on defeat, oxblood in the topbars).
- Must hold up as a **tiny 30px monochrome topbar mark** *and* as a **168px hero centerpiece** — a
  single-weight emblem/crest design (think a woodcut trade mark or a skull-and-crossbones
  heraldic badge), not something reliant on fine gradient shading.

---

## 5. Favicon — 1 image

**Replaces:** `public/favicon.svg` — currently a generic purple gradient blob left over from
scaffolding, **not on-theme at all**. Cheapest, highest-visibility fix on this list.

**Spec:** a simplified single-color version of the crest (§4) or a class sigil, 48×48 SVG or PNG.

---

## 6. Party character portraits — up to 12 images *(new asset category, optional)*

**Not currently used anywhere** — PCs are represented only by their class sigil (§1), never a
face. If you want the party roster/combat tokens to feel more personal, this is where that goes;
it doesn't replace an existing asset, it adds a new one.

**Used (if added):** would slot into `PartyCard` and the combat `Token` component in
`src/ui/screens/RunScreen.tsx`, next to where `Sigil` is used today — same size class (26–44px).

**Spec (if pursued):**
- One portrait per **class** (12, matching §1) is the cheapest useful option; one per
  **class+species** combination is the fuller option (12 classes × 9 species = up to 108 — likely
  overkill, pick a subset if you go this route).
- Square-ish (portraits get letterboxed square, similar treatment to monster art), flat/woodcut
  illustration matching §1's style — a bust portrait in the same 2-tone linocut treatment, not a
  painted character-sheet portrait.

---

## 7. Background texture / paper grain *(optional upgrade)*

**Replaces:** `public/styles.css` `body::before`/`body` rules — currently pure CSS: a radial
vignette gradient plus a `repeating-linear-gradient` diagonal grain simulating paper, plus a faint
masked arch watermark (an inline SVG data-URI, not a raster asset).

**Spec:** a **seamlessly tileable** paper/canvas/aged-stock texture, subtle (near-black base,
`#0e0c0a`–`#211c17` tonal range — see palette below), low contrast so text stays legible over it.
512×512 or 1024×1024 tile, PNG or WebP. Wire in by replacing the `repeating-linear-gradient` layer
in `public/styles.css` with `background-image: url(...)` at low opacity.

---

## 8. UI chrome ornaments *(optional, lowest priority)*

**Current state:** panel frames (`.gt-frame`), corner brackets (`.gt-ticked`), rules, and the
lozenge bullet (`.gt-lozenge`) are all flat CSS borders/gradients — no raster or vector assets
involved at all. This is intentionally minimal and reads as "graphic design," not "undressed."
Only worth sourcing art for this if you want ornamental corner flourishes, a decorative rule/divider
motif, or a textured button state beyond the current flat invert-on-hover. Not recommended as a
priority buy — the sigils, room art, and crest (§1–4) will move the needle far more.

---

## Suggested priority order

1. **Favicon** (§5) — cheapest, most visible mismatch today.
2. **Crest** (§4) — one asset, appears on every screen.
3. **Class sigils** (§1) — 12 assets, used constantly throughout the run.
4. **Room glyphs** (§2) — 10 assets, same treatment as sigils.
5. **Room establishing scenes** (§3) — biggest single production-value jump, but the most assets
   (up to 10) and the most demanding brief (illustrated scenes, not icons).
6. **Party portraits** (§6) and **background texture** (§7) — nice-to-haves, not gaps.

## Palette reference

Hand this to an artist/marketplace search as the target palette — everything should read as flat
color blocks within it, no gradients beyond what's listed:

| Role | Hex | Notes |
|---|---|---|
| Ground (near-black) | `#161311` | primary background |
| Deep well | `#0e0c0a` | inset panels, wells |
| Raised panel | `#211c17` | cards |
| Paper / primary text | `#e7ddc7` | bone |
| Secondary text | `#a89c81` | bone-dim |
| Muted | `#726a58` | ash |
| **Accent — the one wound of color** | `#8f2b21` / `#bd4130` | oxblood / oxblood-lit — danger, HP, boss |
| Gilt | `#b98a3c` / `#e0b45c` | brass / brass-lit — gold, XP, treasure |
| Aged copper | `#4a6f5e` / `#6f9a85` | verd / verd-lit — rest, allies, success |
| Dusk | `#7a6384` | violet — puzzles/events |
| Rules/hairlines | `#3c3323` / `#5b4d34` | line / line-lit |

Typography (not art, but for context): display face is Barlow Condensed, body is Jost, mono is
Space Mono — all currently pulled from Google Fonts. No need to source these unless you want a
premium condensed-gothic display face to replace Barlow Condensed for more character.
