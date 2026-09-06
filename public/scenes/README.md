# Scene art (optional)

Drop `.webp` files here and they appear automatically as backdrops — no code change. Until a file
exists, the surface renders exactly as it does now (flat gradient + glyph watermark). See
`docs/art-assets.md` §3 for the full art-direction spec.

`src/ui/art/SceneBackdrop.tsx` loads these; `src/ui/art/scenes.ts` is the manifest.

## Expected filenames

| file | surface | aspect | scrim (keep this side open) |
|---|---|---|---|
| `room-entrance.webp` | room banner | ~4:1 wide | left third — room name sits there |
| `room-combat.webp` | room banner | ~4:1 | left |
| `room-elite.webp` | room banner | ~4:1 | left |
| `room-boss.webp` | room banner | ~4:1 | left |
| `room-rest.webp` | room banner | ~4:1 | left |
| `room-treasure.webp` | room banner | ~4:1 | left |
| `room-shop.webp` | room banner | ~4:1 | left |
| `room-event.webp` | room banner | ~4:1 | left |
| `room-puzzle.webp` | room banner | ~4:1 | left |
| `room-shrine.webp` | room banner | ~4:1 | left |
| `hero.webp` | title screen, behind the crest | ~16:9 | centre (radial vignette) |
| `shop.webp` | shop panel, behind the cards | ~16:9 | centre, very faint |
| `rest.webp` | rest panel | ~16:9 | centre, very faint |

## Style

Flat poster / woodcut, muted 2–3 colours from the house palette (see `docs/art-assets.md`). Not
painterly. No baked-in text. `SceneBackdrop` already applies a duotone filter and a scrim, so
deliver clean art at moderate contrast; it will be knocked back automatically.
