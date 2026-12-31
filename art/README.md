# Sculpted art

`src/ui/board3d/dragon.glb`, `beasts.glb`, `heroes.glb` and `fire.webp` are made here, ahead of time, with
[Bloodshot](https://github.com/anomalyco/bloodshot) (MIT) at commit `ae59219`. The game never needs
it: only run this to change the art. Needs an Apple Silicon Mac, ffmpeg and cwebp.

In a Bloodshot checkout, after `./scripts/bloodshot setup --no-oidn`, copy `*.blood` from here into
`src/examples/flagship/`. Then, with `GAME` set to this repo:

```sh
./scripts/bloodshot build dragonsculpt && ./target/dragonsculpt dragon.glb beasts.glb heroes.glb
cat dragon.glb > "$GAME/src/ui/board3d/dragon.glb"
cat beasts.glb > "$GAME/src/ui/board3d/beasts.glb"
cat heroes.glb > "$GAME/src/ui/board3d/heroes.glb"

./scripts/bloodshot build firesheet
at=$(seq -s, -f 'f%g' 1 2 71 | sed 's/,$//')
for pass in 0 1; do
  ./target/firesheet --stills "fire$pass" --at "$at" --set smoke=$pass
  for i in $(seq 0 35); do mv "fire$pass/f$((1 + 2 * i)).png" "fire$pass/n$i.png"; done
done
ffmpeg -i fire0/n%d.png -vf scale=192:192,format=gray,tile=6x6 flame.png
ffmpeg -i fire1/n%d.png -vf scale=192:192,format=gray,negate,tile=6x6 soot.png
ffmpeg -i flame.png -i soot.png -filter_complex hstack sheet.png
cwebp -q 82 sheet.png -o "$GAME/src/ui/board3d/fire.webp"
```
