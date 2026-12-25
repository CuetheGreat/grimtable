/**
 * The player-action discriminated union and the phase enum for the run state machine.
 *
 * @module game/state/actions
 */

import type { PlateAct } from '../rooms/pressureFloor';

export type GamePhase =
  | 'exploration'
  | 'combat'
  | 'rest'
  | 'shop'
  | 'event'
  | 'god'
  | 'shrine'
  | 'forge'
  | 'puzzle'
  | 'gate'
  | 'toll'
  | 'bloodAltar'
  | 'quietRoom'
  | 'stash'
  | 'reliquary'
  | 'spoils'
  | 'boundAlly'
  | 'mercCamp'
  | 'gauntlet'
  | 'trapped'
  | 'arena'
  | 'collapsing'
  | 'cartographer'
  | 'game_over'
  | 'victory';

import type { CombatChoice } from '../combat/CombatSession';

/** Phases with time to change gear, swap items around and drink potions between rooms. */
export const GEAR_PHASES: GamePhase[] = ['exploration', 'rest'];

export type GameAction =
  | { type: 'move'; roomId: string }
  | { type: 'combatChoice'; choice: CombatChoice } // one per-turn combat decision
  | { type: 'resolveCombat' } // auto-play the rest of the current fight
  | { type: 'longRest' }
  | { type: 'shortRest'; pcNames?: string[] }
  | { type: 'leaveRest' }
  | { type: 'buy'; index: number }
  | { type: 'leaveShop' }
  | { type: 'eventChoose'; index: number } // resolve an event-room option
  | { type: 'leaveEvent' }
  | { type: 'godAssign'; pcName: string } // divine trial: send a PC at the current obstacle
  | { type: 'godResolveTrial' } // divine trial: auto-resolve the remaining obstacles
  | { type: 'godChoose'; index: number } // take an offered Blessing
  | { type: 'godTakeFavor' } // take the trial's Favor instead of a Blessing
  | { type: 'godPetition' } // spend Favor for a random lesser Blessing
  | { type: 'leaveGod' }
  | { type: 'shrineChoose'; choice: 'mend' | 'offering'; pay?: 'hp' | 'gold' }
  | { type: 'leaveShrine' }
  | { type: 'forgeChoose'; op: 'enhance' | 'reforge' | 'temper'; pcName?: string; itemName?: string }
  | { type: 'leaveForge' }
  | { type: 'puzzleAnswer'; index: number } // riddle stage: pick an answer
  | { type: 'puzzleTry'; pcName: string; act: PlateAct; square: number } // floor stage: try a plate
  | { type: 'puzzleForce' } // floor stage: skip the board for plain checks and a lesser reward
  | { type: 'puzzleAssign'; pcName: string } // challenge stage: send a PC at the current obstacle
  | { type: 'puzzleClaim'; index?: number } // reward stage: take the reward (index for a Vault choice)
  | { type: 'puzzleBypass'; itemName: string } // challenge stage: spend a consumable to skip the obstacle
  | { type: 'leavePuzzle' }
  | { type: 'equipItem'; pcName: string; itemName: string } // exploration / rest
  | { type: 'unequipItem'; pcName: string; itemName: string }
  | { type: 'giveItem'; pcName: string; itemName: string; toName: string } // to a party member
  | { type: 'useConsumable'; itemName: string; pcName?: string } // drink/apply a consumable in exploration
  | { type: 'gateUnlock'; method: 'force' | 'pick' | 'key' } // try a locked door
  | { type: 'gateLeave' } // walk away from a locked door
  | { type: 'guardedMove'; roomId: string } // elite toll: fight the guard, then enter
  | { type: 'tollLeave' } // back off from an elite-guarded edge
  | { type: 'shortcutDrop'; roomId: string } // one-way shortcut: drop into this next-floor room
  | { type: 'altarPull' } // Blood Altar: pay HP for a loot pull
  | { type: 'leaveAltar' } // step away from the Blood Altar
  | { type: 'quietRest' } // Quiet Room: restore slots + class resources, not HP
  | { type: 'leaveQuiet' }
  | { type: 'stashDeposit'; amount: number } // Stash: bank gold for a boss-time payout
  | { type: 'leaveStash' }
  | { type: 'reliquaryChoose'; index: number } // Reliquary: take one of three Relics
  | { type: 'leaveReliquary' }
  | { type: 'spoilsChoose'; index: number } // after an elite: take one of three
  | { type: 'fateReroll' } // Fate Token: reroll the spoils or shop on offer
  | { type: 'allyFree'; method: 'force' | 'pick' } // Bound Ally: free the captive
  | { type: 'leaveBoundAlly' }
  | { type: 'mercHire'; tier: 'guard' | 'veteran' } // Mercenary Camp: hire for gold
  | { type: 'mercRecruit' } // recruit a replacement when a PC is dead
  | { type: 'leaveMerc' }
  | { type: 'gauntletFight' } // Gauntlet: start / continue to the next wave
  | { type: 'leaveGauntlet' }
  | { type: 'trappedProbe' } // Trapped Corridor: check for the ambush before it triggers
  | { type: 'trappedRush' } // barrel in and let the enemies get the drop
  | { type: 'arenaChoose'; pcName: string } // Arena of Echoes: fight a shade of this PC
  | { type: 'leaveArena' }
  | { type: 'collapseAssign'; pcName: string } // Collapsing Cavern: one PC braces/clears this round
  | { type: 'mapBuy'; scope: 'branch' | 'survey' } // Cartographer: reveal rooms further out
  | { type: 'leaveCartographer' };

export interface ActionResult {
  ok: boolean;
  error?: string;
  /** Free-text notes about what happened, for the log / UI. */
  notes?: string[];
}
