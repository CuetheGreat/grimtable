/**
 * The inventory: the adventurer as a 3D miniature with a slot for each part of the body, and
 * their pack beside it. Gear moves by dragging (mouse, or the item's icon on touch) onto a slot,
 * onto the figure, back to the pack, or onto another party member. Everything a drag can do, the
 * selected item's buttons do too, for keyboards, screen readers and small thumbs.
 *
 * All rules live in game/loot/equipment; this only shows them and dispatches GameActions.
 *
 * @module ui/inventory/InventoryPanel
 */

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { Character, InventoryItem } from '../../engine/character';
import { isEnchantment, SLOT_CAPS } from '../../engine/character';
import { TUNING } from '../../game/config/tuning';
import {
  equipBlocker,
  equipChanges,
  gearSlot,
  partyAttunedCount,
  wornIn,
  type GearSlot,
} from '../../game/loot/equipment';
import { MAGIC_ITEMS } from '../../game/loot/magicItems';
import { resolveWeapons, weaponStatsFor } from '../../game/combat/weapons';
import { normaliseKitItem } from '../../engine/characterBuilder';
import { GEAR_PHASES, type GameAction } from '../../game/state/actions';
import { Sigil } from '../art/Sigil';
import { sfxCoin } from '../audio/sfx';
import { useGame } from '../context/GameContext';
import { useKeybind } from '../keybinds/KeybindProvider';
import { OverlayPanel } from '../keybinds/OverlayPanel';
import type { FigureHandle, FigureSpec, Project } from './figure';
import { GearGlyph } from './GearGlyph';

export const GEAR_OVERLAY_ID = 'gear';

const SLOT_LABEL: Record<GearSlot, string> = {
  weapon: 'Weapon',
  ranged: 'Ranged',
  shield: 'Shield',
  armor: 'Armor',
  cloak: 'Cloak',
  gloves: 'Hands',
  boots: 'Feet',
  ring: 'Rings',
  accessory: 'Trinkets',
};
/** Slots on each side of the figure, roughly level with the body part they belong to. */
const LEFT: GearSlot[] = ['armor', 'gloves', 'weapon', 'ring'];
const RIGHT: GearSlot[] = ['cloak', 'ranged', 'accessory', 'shield', 'boots'];
/** Slots that take a mundane piece plus an enchantment over it. */
const LAYERED = new Set<GearSlot>(['weapon', 'armor', 'shield']);

interface Drag {
  item: InventoryItem;
  x: number;
  y: number;
}

const catalog = (name: string) => MAGIC_ITEMS.find((m) => m.name === name);

function describe(item: InventoryItem): string {
  return [plain(item), ...(item.forged ?? [])].join(' ');
}
function plain(item: InventoryItem): string {
  const magic = catalog(item.name);
  if (magic) return magic.note;
  const w = weaponStatsFor(item.name);
  if (w) {
    return [
      `${w.dice} ${w.type}${w.versatile ? `, ${w.versatile} in both hands` : ''}.`,
      w.twoHanded && 'Needs both hands.',
      w.finesse && 'Finesse.',
      w.reach && 'Reach 10 ft.',
      w.ranged && w.range && `Range ${w.range[0]}/${w.range[1]} ft.`,
    ]
      .filter(Boolean)
      .join(' ');
  }
  if (item.slot === 'armor') return 'Body armor.';
  if (item.slot === 'shield') return '+2 AC. Needs a free hand.';
  return 'Carried, not worn.';
}

export function figureSpec(pc: Character): FigureSpec {
  const base = (slot: GearSlot) => wornIn(pc, slot).find((i) => !isEnchantment(i.name))?.name;
  const armor = base('armor');
  return {
    species: pc.race ?? '',
    complexion: pc.complexion,
    cls: pc.characterClass ?? '',
    weapon: weaponStatsFor(base('weapon') ?? '')?.name.toLowerCase(),
    ranged: weaponStatsFor(base('ranged') ?? '')?.name.toLowerCase(),
    armor: armor && normaliseKitItem(armor),
    shield: wornIn(pc, 'shield').length > 0,
    magic: [...LAYERED].filter((s) => wornIn(pc, s).some((i) => isEnchantment(i.name))),
    cloak: base('cloak'),
    gloves: base('gloves'),
    boots: base('boots'),
    rings: wornIn(pc, 'ring').length,
    accessories: wornIn(pc, 'accessory').map((i) => i.name),
  };
}

/** The canvas, and the lines from each slot to its place on the body. */
function Figure({ pc, side }: { pc: Character; side: 'front' | 'back' }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const linesRef = useRef<SVGSVGElement>(null);
  const [figure, setFigure] = useState<FigureHandle | null>(null);
  const [failed, setFailed] = useState(false);
  const spec = figureSpec(pc);
  const specKey = JSON.stringify(spec);

  useEffect(() => {
    let handle: FigureHandle | null = null;
    let gone = false;
    const canvas = canvasRef.current!;
    const drawLines = (project: Project, frontShowing: boolean) => {
      const svg = linesRef.current;
      const stage = svg?.parentElement;
      if (!svg || !stage) return;
      // From behind, left and right swap and the lines would cross.
      svg.style.opacity = frontShowing ? '1' : '0';
      const origin = svg.getBoundingClientRect();
      const c = canvas.getBoundingClientRect();
      for (const path of svg.querySelectorAll<SVGPathElement>('path')) {
        const slot = path.dataset.line as GearSlot;
        const box = stage.querySelector(`[data-drop="slot:${slot}"]`)?.getBoundingClientRect();
        if (!box) continue;
        const p = project(slot);
        const x = LEFT.includes(slot) ? box.right : box.left;
        path.setAttribute(
          'd',
          `M${x - origin.left} ${box.top + 16 - origin.top}L${c.left + p.x - origin.left} ${c.top + p.y - origin.top}`,
        );
      }
    };
    const people = import('../board3d/sculpts').then((m) => m.loadPeople());
    Promise.all([import('./figure'), people.catch(() => {})]) // without them, the plain figure
      .then(([m]) => {
        if (gone) return;
        handle = m.mountFigure(canvas, drawLines);
        setFigure(handle);
      })
      .catch(() => !gone && setFailed(true)); // no WebGL, or the chunk did not load
    const observer =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => handle?.resize());
    observer?.observe(canvas);
    return () => {
      gone = true;
      observer?.disconnect();
      handle?.dispose();
    };
  }, []);

  useEffect(() => {
    figure?.dress(JSON.parse(specKey) as FigureSpec);
  }, [figure, specKey]);
  useEffect(() => figure?.face(side), [figure, side]);

  return (
    <>
      <div className="gt-figure" data-drop="figure">
        <canvas
          ref={canvasRef}
          role="img"
          aria-label={`${pc.name}, ${pc.race} ${pc.characterClass}, wearing what is equipped`}
          hidden={failed}
          onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
          onPointerMove={(e) => e.buttons > 0 && figure?.turnBy(e.movementX * 0.012)}
        />
        {failed && (
          <div className="gt-figure__flat">
            <Sigil cls={pc.characterClass ?? ''} size={120} />
            <p>The 3D figure needs WebGL. Everything else here still works.</p>
          </div>
        )}
      </div>
      {!failed && (
        <svg ref={linesRef} className="gt-figure__lines" aria-hidden>
          {[...LEFT, ...RIGHT].map((slot) => (
            <path key={slot} data-line={slot} markerEnd="url(#gt-pin)" />
          ))}
          <defs>
            <marker id="gt-pin" viewBox="-4 -4 8 8" markerWidth="7" markerHeight="7">
              <circle r="2.6" />
            </marker>
          </defs>
        </svg>
      )}
    </>
  );
}

export function InventoryPanel({
  who,
  onWho,
}: {
  /** Name of the member whose gear is open; null when closed. */
  who: string | null;
  onWho: (name: string | null) => void;
}) {
  const { party } = useGame();
  const first = party?.members[0]?.name ?? null;
  useKeybind({ key: 'i', label: 'Gear', action: () => onWho(who ? null : first) });
  const pc = party?.member(who ?? '');
  return (
    <OverlayPanel open={!!pc} onClose={() => onWho(null)} id={GEAR_OVERLAY_ID} title="Gear" wide>
      {pc && <Inventory pc={pc} onWho={onWho} />}
    </OverlayPanel>
  );
}

function Inventory({ pc, onWho }: { pc: Character; onWho: (name: string) => void }) {
  const { party, snapshot, notes, execute, actionsNow } = useGame();
  const [selected, setSelected] = useState<InventoryItem | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [acted, setActed] = useState(false);
  const [side, setSide] = useState<'front' | 'back'>('front');
  const press = useRef<Drag | null>(null);
  const dragged = useRef(false);
  const top = useRef<HTMLDivElement>(null);

  if (!party || !snapshot) return null;
  const open = GEAR_PHASES.includes(snapshot.phase);
  // An item given away or drunk is gone from this pack: drop the selection with it.
  const picked = selected && pc.inventory.includes(selected) ? selected : null;
  const others = party.members.filter((m) => m !== pc);
  const attuned = partyAttunedCount(party);

  const act = (action: GameAction) => {
    setMessage(null);
    setActed(true);
    sfxCoin();
    void execute(action);
  };
  const say = (text: string) => {
    setActed(false);
    setMessage(text);
  };
  const itemAction = (type: 'equipItem' | 'unequipItem', item: InventoryItem) => {
    const slot = gearSlot(item);
    if (type === 'equipItem') setSide(slot === 'cloak' || slot === 'ranged' ? 'back' : 'front');
    act({ type, pcName: pc.name, itemName: item.name });
  };
  const give = (item: InventoryItem, toName: string) =>
    act({ type: 'giveItem', pcName: pc.name, itemName: item.name, toName });
  const select = (item: InventoryItem) => {
    if (dragged.current) return; // the click that ends a drag
    setMessage(null);
    setActed(false);
    setSelected(item);
  };

  const drop = (item: InventoryItem, target: string | undefined) => {
    const slot = gearSlot(item);
    const [kind, name] = (target ?? 'off').split(/:(.*)/); // anywhere off the body takes it off
    if (kind === 'member') {
      if (name !== pc.name) give(item, name);
    } else if (kind === 'off') {
      if (item.equipped) itemAction('unequipItem', item);
    } else if (item.equipped) {
      return; // already on; dropped back on the body
    } else if (!slot) {
      say(`${item.name} is carried, not worn.`);
    } else if (kind === 'slot' && name !== slot) {
      say(`That slot is not for ${item.name}. Try ${SLOT_LABEL[slot]}.`);
    } else {
      itemAction('equipItem', item);
    }
  };

  /** Pointer handlers that make an element the handle for dragging `item`. */
  const draggable = (item: InventoryItem) => ({
    onPointerDown: (e: ReactPointerEvent) => {
      dragged.current = false;
      // On touch only the icon starts a drag, so a swipe over the list still scrolls it.
      const grip = (e.target as Element).closest('[data-grip]');
      if (!open || e.button !== 0 || (e.pointerType === 'touch' && !grip)) return;
      press.current = { item, x: e.clientX, y: e.clientY };
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    onPointerMove: (e: ReactPointerEvent) => {
      const from = press.current;
      if (!from) return;
      if (!dragged.current && Math.hypot(e.clientX - from.x, e.clientY - from.y) < 6) return;
      if (!dragged.current) {
        dragged.current = true;
        setSelected(item);
        // On a small screen the pack is below the figure: bring the party and the slots back into reach.
        top.current?.scrollIntoView();
      }
      setDrag({ item, x: e.clientX, y: e.clientY });
    },
    onPointerUp: (e: ReactPointerEvent) => {
      press.current = null;
      if (!dragged.current) return;
      setTimeout(() => (dragged.current = false)); // after the click that ends this drag
      setDrag(null);
      const under = document.elementFromPoint(e.clientX, e.clientY);
      drop(item, under?.closest<HTMLElement>('[data-drop]')?.dataset.drop);
    },
    onPointerCancel: () => {
      press.current = null;
      setDrag(null);
    },
    onClick: () => select(item),
  });

  const target = drag && !drag.item.equipped ? gearSlot(drag.item) : null;
  const status = message ?? (acted ? (notes[0] ?? null) : null);

  const slotBox = (slot: GearSlot) => {
    const worn = wornIn(pc, slot);
    const room = LAYERED.has(slot) || slot === 'ranged' ? 1 : SLOT_CAPS[slot];
    const empty = Math.max(0, room - worn.length);
    return (
      <div
        key={slot}
        className="gt-slot"
        data-drop={`slot:${slot}`}
        data-state={drag ? (target === slot ? 'open' : 'shut') : undefined}
      >
        <span className="gt-slot__label">
          <GearGlyph slot={slot} size={18} /> {SLOT_LABEL[slot]}
        </span>
        {worn.map((item, i) => (
          <button
            key={i}
            className="gt-slot__item"
            data-grip
            aria-pressed={picked === item}
            {...draggable(item)}
          >
            {item.name}
          </button>
        ))}
        {Array.from({ length: empty }, (_, i) => (
          <span key={i} className="gt-slot__empty">
            Empty
          </span>
        ))}
      </div>
    );
  };

  const pack = pc.inventory.filter((i) => !i.equipped);
  // Identical items share a row; the first copy stands for them.
  const rows = [...new Map(pack.map((i) => [i.name, i])).keys()].map((name) => ({
    item: pack.find((i) => i.name === name)!,
    count: pack.filter((i) => i.name === name).length,
  }));
  const rank = (i: InventoryItem) => (gearSlot(i) ? 0 : catalog(i.name) ? 1 : 2);
  rows.sort((a, b) => rank(a.item) - rank(b.item));
  const { melee } = resolveWeapons(pc);

  return (
    <div className="gt-gear" ref={top}>
      <div className="gt-gear__party">
        {party.members.map((m) => (
          <button
            key={m.name}
            className="gt-tab"
            aria-current={m === pc}
            data-drop={`member:${m.name}`}
            data-state={drag && m !== pc ? (m.isDead() ? 'shut' : 'open') : undefined}
            onClick={() => {
              setSelected(null);
              setMessage(null);
              setActed(false);
              setSide('front');
              onWho(m.name);
            }}
          >
            <span className="gt-counter" data-active={m === pc} style={{ width: 32, height: 32 }}>
              <Sigil cls={m.characterClass ?? ''} size={22} />
            </span>
            {m.name}
          </button>
        ))}
      </div>

      <section className="gt-gear__stage" aria-label={`Worn by ${pc.name}`}>
        <div className="gt-gear__slots">{LEFT.map(slotBox)}</div>
        <Figure pc={pc} side={side} />
        <div className="gt-gear__slots">{RIGHT.map(slotBox)}</div>
        <p className="gt-gear__sheet">
          <span>
            <b>{pc.effectiveAC()}</b> AC
          </span>
          <span>
            <b>{melee.dice}</b> {melee.stats.name}
          </span>
          <span>
            <b>
              {attuned}/{TUNING.ATTUNEMENT_CAP}
            </b>{' '}
            attuned, party
          </span>
          <button
            className="gt-tool"
            onClick={() => setSide((s) => (s === 'front' ? 'back' : 'front'))}
          >
            Turn around
          </button>
        </p>
      </section>

      <div className="gt-gear__side">
        <section className="gt-gear__detail" aria-label="Selected item">
          {picked ? (
            <Detail
              item={picked}
              pc={pc}
              open={open}
              others={others}
              canUse={actionsNow().some(
                (a) => a.type === 'useConsumable' && a.itemName === picked.name,
              )}
              onAct={itemAction}
              onUse={() => act({ type: 'useConsumable', itemName: picked.name, pcName: pc.name })}
              onGive={give}
            />
          ) : (
            <p>
              {open
                ? `Drag gear onto ${pc.name}, or pick an item to see what it does.`
                : 'Gear can only be changed between rooms or at rest. You can still look.'}
            </p>
          )}
          <p className="gt-gear__status" role="status">
            {status}
          </p>
        </section>

        <section
          className="gt-gear__pack"
          aria-label={`Carried by ${pc.name}`}
          data-state={drag?.item.equipped ? 'open' : undefined}
        >
          <h3 className="gt-eyebrow">Pack</h3>
          {rows.length === 0 && <p className="gt-slot__empty">Nothing carried.</p>}
          {rows.map(({ item, count }) => (
            <button
              key={item.name}
              className="gt-gear__row"
              aria-pressed={picked?.name === item.name && !picked.equipped}
              {...draggable(item)}
            >
              <span className="gt-gear__grip" data-grip>
                <GearGlyph slot={gearSlot(item) ?? 'pack'} size={22} />
              </span>
              <span>
                {item.name}
                {count > 1 && ` (${count})`}
              </span>
              <small>{gearSlot(item) && equipChanges(pc, item.name).changes.join(', ')}</small>
            </button>
          ))}
        </section>
      </div>

      {drag && (
        <div className="gt-gear__ghost" style={{ left: drag.x, top: drag.y }} aria-hidden>
          <GearGlyph slot={gearSlot(drag.item) ?? 'pack'} size={26} />
          {drag.item.name}
        </div>
      )}
    </div>
  );
}

function Detail({
  item,
  pc,
  open,
  others,
  canUse,
  onAct,
  onUse,
  onGive,
}: {
  item: InventoryItem;
  pc: Character;
  open: boolean;
  others: Character[];
  canUse: boolean;
  onAct: (type: 'equipItem' | 'unequipItem', item: InventoryItem) => void;
  onUse: () => void;
  onGive: (item: InventoryItem, toName: string) => void;
}) {
  const { party } = useGame();
  const slot = gearSlot(item);
  const blocked = item.equipped || !slot ? null : equipBlocker(party!, pc, item);
  const { changes, off } =
    slot && !item.equipped ? equipChanges(pc, item.name) : { changes: [], off: [] };
  return (
    <>
      <h3>{item.name}</h3>
      <p>
        {describe(item)}
        {item.attunement && ' Needs attunement.'}
      </p>
      {!blocked && (changes.length > 0 || off.length > 0) && (
        <p className="gt-gear__changes">
          {changes.join(', ')}
          {off.length > 0 && `${changes.length ? '. ' : ''}Takes off ${off.join(' and ')}.`}
        </p>
      )}
      {blocked && <p className="gt-gear__blocked">{blocked}</p>}
      {open && (
        <div className="gt-gear__actions">
          {slot && (
            <button
              className="gt-btn"
              disabled={!!blocked}
              onClick={() => onAct(item.equipped ? 'unequipItem' : 'equipItem', item)}
            >
              {item.equipped ? 'Take off' : 'Equip'}
            </button>
          )}
          {canUse && (
            <button className="gt-btn gt-btn--item" onClick={onUse}>
              Use
            </button>
          )}
          {others
            .filter((m) => !m.isDead())
            .map((m) => (
              <button key={m.name} className="gt-chip" onClick={() => onGive(item, m.name)}>
                Give to {m.name}
              </button>
            ))}
        </div>
      )}
    </>
  );
}
